import logging
import os
import re
import secrets
from datetime import timedelta
from urllib.parse import urlparse

from dotenv import load_dotenv
from flask import Flask, jsonify, redirect, render_template, request, session

# Carregue o .env antes dos módulos que leem variáveis na importação.
load_dotenv()

from services.auth import (
    auth_is_configured,
    clear_failed_logins,
    csrf_token,
    is_admin_authenticated,
    login_retry_after,
    logout_session,
    record_failed_login,
    require_admin,
    require_csrf,
    rotate_authenticated_session,
    verify_admin_credentials,
)
from services.db import get_conn
from services.imdb_fallback import buscar_info_imdb_fallback
from services.jdownloader_client import (
    JDownloaderConfigurationError,
    JDownloaderError,
    add_download,
)
from services.ok_client import buscar_videos, extrair_link_download, listar_resolucoes
from services.ok_session import (
    MAX_COOKIE_BYTES, OkRuError, disconnect, new_session, parse_cookies,
    read_cookies, save_cookies, validate_session,
)
from services.ok_login import local_login_available, login_status, start_login
from services.ok_oauth import (
    account_status as okru_account_status, disconnect_account as disconnect_okru_account,
    finish_authorization, local_tools_enabled, start_authorization,
)
from services.tmdb_client import buscar_info_tmdb
from services.video_repository import buscar_videos_bd
from utils.media import normalize_image_url
from services.tv_routes import tv

app = Flask(__name__)
app.register_blueprint(tv)
logging.basicConfig(level=logging.INFO)


def _positive_int_env(name: str, default: int) -> int:
    try:
        return max(1, int((os.environ.get(name) or str(default)).strip()))
    except ValueError:
        logging.warning("%s inválida; usando %s.", name, default)
        return default


secret_key = (os.environ.get("FLASK_SECRET_KEY") or "").strip()
if not secret_key:
    secret_key = secrets.token_hex(32)
    logging.warning("FLASK_SECRET_KEY não configurada; sessões serão perdidas ao reiniciar ou trocar de instância.")

app.config.update(
    SECRET_KEY=secret_key,
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=bool(os.environ.get("VERCEL")) or
    (os.environ.get("SESSION_COOKIE_SECURE") or "").strip().lower() in {"1", "true", "yes"},
    PERMANENT_SESSION_LIFETIME=timedelta(hours=_positive_int_env("ADMIN_SESSION_HOURS", 12)),
)

VIDEO_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


def get_cloudflare_beacon_token() -> str | None:
    """Returns Cloudflare Web Analytics beacon token if configured."""
    token = (os.environ.get("CLOUDFLARE_BEACON_TOKEN") or "").strip()
    return token or None


def use_vercel_analytics() -> bool:
    """
    Allows enabling Vercel Web Analytics via env flag.
    This works only when the app runs on Vercel (script served at /_vercel/insights/script.js).
    """
    return (os.environ.get("ENABLE_VERCEL_ANALYTICS") or "").strip().lower() in {"1", "true", "yes"}


def get_jdownloader_web_url() -> str | None:
    """Return the optional public Web UI URL when it uses HTTP(S)."""
    url = (os.environ.get("JDOWNLOADER_WEB_URL") or "").strip()
    if not url:
        return None
    parsed = urlparse(url)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        logging.warning("JDOWNLOADER_WEB_URL inválida; o link da Web UI ficará oculto.")
        return None
    return url


@app.route("/")
def index():
    return render_template(
        "index.html",
        cf_beacon_token=get_cloudflare_beacon_token(),
        vercel_analytics=use_vercel_analytics(),
        jdownloader_web_url=get_jdownloader_web_url(),
    )


@app.route("/healthz", methods=["GET"])
def healthz():
    return jsonify({"status": "ok"})


@app.route("/auth/status", methods=["GET"])
def auth_status():
    authenticated = is_admin_authenticated()
    return jsonify(
        {
            "authenticated": authenticated,
            "configured": auth_is_configured(),
            "username": session.get("admin_username") if authenticated else None,
            "csrf_token": csrf_token(),
        }
    )


@app.route("/auth/login", methods=["POST"])
@require_csrf
def auth_login():
    if not auth_is_configured():
        return jsonify({"error": "Login administrativo não configurado.", "code": "auth_not_configured"}), 503
    retry_after = login_retry_after()
    if retry_after:
        response = jsonify(
            {
                "error": "Muitas tentativas. Aguarde alguns minutos.",
                "code": "too_many_attempts",
                "retry_after": retry_after,
            }
        )
        response.status_code = 429
        response.headers["Retry-After"] = str(retry_after)
        return response

    payload = request.get_json(silent=True) or {}
    username = str(payload.get("username") or "").strip()
    password = str(payload.get("password") or "")
    if not verify_admin_credentials(username, password):
        record_failed_login()
        return jsonify({"error": "Usuário ou senha inválidos.", "code": "invalid_credentials"}), 401

    clear_failed_logins()
    new_token = rotate_authenticated_session()
    return jsonify({"authenticated": True, "username": username, "csrf_token": new_token})


@app.route("/auth/logout", methods=["POST"])
@require_admin
@require_csrf
def auth_logout():
    return jsonify({"authenticated": False, "csrf_token": logout_session()})


@app.route("/auth/okru/status", methods=["GET"])
def okru_oauth_status():
    return jsonify(okru_account_status())


@app.route("/auth/okru/start", methods=["POST"])
@require_csrf
def okru_oauth_start():
    return jsonify({"authorization_url": start_authorization()})


@app.route("/auth/okru/callback", methods=["GET"])
def okru_oauth_callback():
    if not request.args:
        # OAuth OK documents authorization denial as #error=...&state=... .
        response = app.make_response(render_template("oauth_callback.html"))
    else:
        try:
            finish_authorization(request.args)
            outcome = "success"
        except OkRuError as exc:
            outcome = {"okru_oauth_denied": "cancelled", "okru_oauth_state_invalid": "expired"}.get(exc.code, "error")
            logging.info("OAuth OK não concluído: %s", exc.code)
        response = redirect("/?okru_login=" + outcome, code=303)
    response.headers["Referrer-Policy"] = "no-referrer"
    return response


@app.route("/auth/okru/disconnect", methods=["POST"])
@require_csrf
def okru_oauth_disconnect():
    disconnect_okru_account()
    return jsonify({"connected": False})


@app.route("/buscar", methods=["POST"])
def buscar():
    query = request.form.get("query", "").strip()
    try:
        offset = int(request.form.get("offset", 0))
    except ValueError:
        return jsonify({"error": "Paginação inválida.", "code": "invalid_offset"}), 400
    if offset < 0:
        return jsonify({"error": "Paginação inválida.", "code": "invalid_offset"}), 400
    if not query or len(query) > 500:
        return jsonify({"error": "Informe uma busca de até 500 caracteres.", "code": "invalid_query"}), 400
    duration = request.form.get("duration", "")
    hd_quality = request.form.get("hd", "")
    fonte = request.form.get("fonte", "API")
    faixa = request.form.get("duration_bd", "")
    ordem = request.form.get("order_bd", "")

    if fonte not in {"API", "BD"}:
        return jsonify({"error": "Fonte de busca inválida.", "code": "invalid_source"}), 400
    if fonte == "API":
        if duration not in {"", "ANY", "SHORT", "LONG"}:
            return jsonify({"error": "Duração inválida.", "code": "invalid_duration"}), 400
        authenticated = request.form.get("okru_authenticated") == "1"
        if authenticated and not local_tools_enabled():
            account = okru_account_status()
            if not account["connected"]:
                return jsonify({"error": "Entre com sua conta do OK.ru.", "code": "okru_oauth_login_required"}), 401
            return jsonify({"error": "O login oficial foi confirmado, mas ainda não há integração de busca autenticada para este endpoint.",
                            "code": "okru_oauth_search_unavailable"}), 501
        if authenticated and not is_admin_authenticated():
            return jsonify({"error": "Entre no portal para pesquisar com sua conta do OK.ru.",
                            "code": "authentication_required"}), 401
        resultado = buscar_videos(query, offset, duration, hd_quality, authenticated=authenticated)
    else:
        resultado = buscar_videos_bd(query, offset, faixa=faixa, ordem=ordem)
    videos = resultado["videos"]

    unicos = {}
    for video in videos:
        if video["id"] not in unicos:
            unicos[video["id"]] = video

    videos_unicos = list(unicos.values())

    next_offset = resultado.get("nextOffset", offset + len(videos))
    return jsonify({"videos": videos_unicos, "totalCount": resultado["totalCount"],
                    "nextOffset": next_offset,
                    "hasMore": resultado.get("hasMore", bool(videos) and next_offset < resultado["totalCount"])})


@app.errorhandler(OkRuError)
def okru_error(error):
    return jsonify({"error": str(error), "code": error.code}), error.status


@app.after_request
def private_responses(response):
    if request.path == "/buscar" or request.path.startswith(("/auth/", "/admin/okru/")):
        response.headers["Cache-Control"] = "private, no-store"
    return response


@app.route("/admin/okru/session", methods=["GET", "POST", "DELETE"])
@require_admin
def okru_session():
    if not local_tools_enabled():
        return jsonify({"error": "A conexão por cookies locais não faz parte do fluxo web.",
                        "code": "okru_local_tools_disabled"}), 404
    if request.method == "GET":
        try:
            cookies = read_cookies()
            with new_session(cookies) as client:
                validate_session(client, cookies, force=True)
        except OkRuError as exc:
            if exc.code in {"okru_not_connected", "okru_session_expired"}:
                return jsonify({"connected": False, "code": exc.code})
            raise
        return jsonify({"connected": True})
    return _update_okru_session()


@require_csrf
def _update_okru_session():
    if login_status()["state"] == "running":
        return jsonify({"error": "Aguarde a conexão do Chrome terminar.", "code": "okru_login_in_progress"}), 409
    if request.method == "DELETE":
        disconnect()
        return jsonify({"connected": False})
    if request.content_length and request.content_length > MAX_COOKIE_BYTES + 16 * 1024:
        return jsonify({"error": "O arquivo de sessão é muito grande.", "code": "okru_invalid_cookies"}), 413
    upload = request.files.get("cookies")
    if upload is None:
        return jsonify({"error": "Selecione o arquivo de sessão do OK.ru.", "code": "okru_invalid_cookies"}), 400
    cookies = parse_cookies(upload.stream.read(MAX_COOKIE_BYTES + 1))
    with new_session(cookies) as client:
        validate_session(client, cookies, force=True)
    save_cookies(cookies)
    return jsonify({"connected": True})


@app.route("/admin/okru/login", methods=["GET", "POST"])
@require_admin
def okru_local_login():
    available = local_tools_enabled() and local_login_available(request.remote_addr)
    if request.method == "GET":
        return jsonify({"available": available, **(login_status() if available else {"state": "idle"})})
    return _start_okru_local_login(available)


@require_csrf
def _start_okru_local_login(available):
    if not available:
        return jsonify({"error": "O login pelo Chrome só está disponível no Windows, acessando pelo localhost.",
                        "code": "okru_local_login_unavailable"}), 400
    payload = request.get_json(silent=True) or {}
    return jsonify(start_login(payload.get("source", "login"))), 202


@app.route("/download/<video_id>", methods=["GET"])
def download(video_id):
    try:
        prefer = request.args.get("h")
        prefer_height = int(prefer) if prefer and prefer.isdigit() else None
        data = extrair_link_download(video_id, prefer_height)
        if data.get("streaming"):
            return jsonify({"error": "Download direto nao disponivel (apenas streaming HLS/DASH)."}), 404
        return jsonify(data)
    except Exception as exc:  # pylint: disable=broad-except
        logging.exception("Erro ao preparar download para %s", video_id)
        return jsonify({"error": str(exc)}), 500


@app.route("/admin/formats/<video_id>", methods=["GET"])
@require_admin
def admin_formats(video_id):
    if not VIDEO_ID_RE.fullmatch(video_id):
        return jsonify({"error": "Identificador de vídeo inválido.", "code": "invalid_video_id"}), 400
    try:
        data = listar_resolucoes(video_id)
        return jsonify(data)
    except Exception as exc:  # pylint: disable=broad-except
        logging.exception("Erro ao listar resoluções de %s", video_id)
        return jsonify({"error": str(exc), "code": "format_lookup_failed"}), 502


@app.route("/admin/jdownloader", methods=["POST"])
@require_admin
@require_csrf
def admin_jdownloader():
    payload = request.get_json(silent=True) or {}
    video_id = str(payload.get("video_id") or "").strip()
    format_id = str(payload.get("format_id") or "").strip()
    title = str(payload.get("title") or "").strip()

    if not VIDEO_ID_RE.fullmatch(video_id):
        return jsonify({"error": "Identificador de vídeo inválido.", "code": "invalid_video_id"}), 400
    if not format_id or len(format_id) > 128:
        return jsonify({"error": "Selecione uma resolução disponível.", "code": "invalid_format"}), 400

    try:
        media = extrair_link_download(video_id, format_id=format_id, include_http_headers=True)
        if media.get("streaming") or not media.get("url"):
            return jsonify({"error": "Esta resolução não possui link direto.", "code": "streaming_only"}), 422

        package_name = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', " ", title or media.get("title") or f"video-{video_id}")
        package_name = " ".join(package_name.split()).strip()[:180] or f"video-{video_id}"
        source_url = f"https://ok.ru/video/{video_id}"
        extension = str(media.get("ext") or "mp4").lower()
        filename = package_name if package_name.lower().endswith(f".{extension}") else f"{package_name}.{extension}"
        add_download(
            media["url"],
            package_name,
            source_url=source_url,
            http_headers=media.get("http_headers") or {},
            filename=filename,
        )
        return jsonify(
            {
                "queued": True,
                "title": package_name,
                "height": media.get("height"),
            }
        )
    except JDownloaderConfigurationError as exc:
        logging.warning("MyJDownloader não configurado: %s", exc)
        return jsonify({"error": str(exc), "code": "myjd_not_configured"}), 503
    except JDownloaderError as exc:
        logging.exception("Erro enviando %s ao MyJDownloader", video_id)
        return jsonify({"error": str(exc), "code": "myjd_failed"}), 502
    except Exception as exc:  # pylint: disable=broad-except
        logging.exception("Erro preparando %s para o MyJDownloader", video_id)
        return jsonify({"error": str(exc), "code": "download_prepare_failed"}), 502


@app.route("/info/<video_id>", methods=["GET"])
def info(video_id):
    """
    Busca dados no TMDB (movie/tv) e salva/retorna infofilmes.
    Respeita idioma via param lang (pt-BR/es-ES/en-US).
    """
    if not video_id:
        return jsonify({"error": "video_id obrigatorio"}), 400

    titulo_raw = request.args.get("title", "")
    thumb_raw = request.args.get("thumb", "")
    thumb_url = normalize_image_url(thumb_raw)
    lang = (request.args.get("lang") or "").strip() or None

    logging.info("[info] req id=%s title='%s' lang='%s'", video_id, titulo_raw, lang)

    info_db = None
    try:
        conn = get_conn()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT id_imdb, titulo, sinopse, imagem, generos, nota, language
            FROM infofilmes
            WHERE id = %s
            """,
            (video_id,),
        )
        row = cur.fetchone()
        cur.close()
        conn.close()
        if row:
            logging.info("[info] found cache for %s", video_id)
            info_db = {
                "id_imdb": row[0],
                "titulo": row[1],
                "sinopse": row[2],
                "imagem": normalize_image_url(row[3]),
                "generos": row[4],
                "nota": row[5],
                "language": row[6],
            }
    except Exception as exc:  # pylint: disable=broad-except
        logging.warning("[info] cache lookup error: %s", exc)
        info_db = None

    if info_db and (not lang or not info_db.get("language") or info_db.get("language") == lang):
        info_db["cached"] = True
        return jsonify(info_db)

    if not titulo_raw.strip() or "carregando" in titulo_raw.lower():
        try:
            conn = get_conn()
            cur = conn.cursor()
            cur.execute("SELECT nome FROM filmes WHERE id = %s LIMIT 1", (video_id,))
            row = cur.fetchone()
            cur.close()
            conn.close()
            if row and row[0]:
                titulo_raw = row[0]
                logging.info("[info] title fetched from filmes: '%s'", titulo_raw)
        except Exception as exc:  # pylint: disable=broad-except
            logging.warning("[info] title fetch error: %s", exc)

    info_api = None
    if titulo_raw.strip():
        info_api = buscar_info_tmdb(titulo_raw, lang or "")
        if not info_api:
            info_api = buscar_info_imdb_fallback(titulo_raw)
        logging.info("[info] api result keys=%s", list(info_api.keys()) if info_api else None)
    else:
        logging.info("[info] skipped api call (empty title)")

    data = info_api or info_db
    if not data:
        data = {
            "id_imdb": None,
            "titulo": titulo_raw or "",
            "sinopse": "",
            "imagem": thumb_url,
            "generos": "",
            "nota": "",
            "language": lang,
            "empty": True,
        }

    best_image = data.get("imagem") or thumb_url
    data["imagem"] = best_image
    data["language"] = lang or data.get("language")
    data["cached"] = info_api is None and info_db is not None

    should_persist = bool(info_api) and not data.get("empty")
    if should_persist:
        try:
            conn = get_conn()
            cur = conn.cursor()
            cur.execute(
                """
                INSERT INTO infofilmes (id, id_imdb, titulo, sinopse, imagem, generos, nota, language)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (id) DO UPDATE SET
                    id_imdb = EXCLUDED.id_imdb,
                    titulo = EXCLUDED.titulo,
                    sinopse = EXCLUDED.sinopse,
                    imagem = EXCLUDED.imagem,
                    generos = EXCLUDED.generos,
                    nota = EXCLUDED.nota,
                    language = EXCLUDED.language
            """,
                (
                    video_id,
                    data.get("id_imdb"),
                    data.get("titulo"),
                    data.get("sinopse"),
                    best_image,
                    data.get("generos"),
                    data.get("nota"),
                    lang or data.get("language"),
                ),
            )
            conn.commit()
            cur.close()
            conn.close()
            logging.info("[info] persisted %s", video_id)
        except Exception as exc:  # pylint: disable=broad-except
            logging.warning("[info] persist error %s", exc)
    else:
        logging.info("[info] nothing to persist (empty or no api/db)")

    return jsonify(data)


if __name__ == "__main__":
    app.run(debug=True)
