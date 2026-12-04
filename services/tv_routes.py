"""TV-only API: public video search and public playback, without database or account cookies."""
import re
import logging
from pathlib import Path

from flask import Blueprint, current_app, jsonify, request, send_from_directory

from services.ok_client import buscar_videos
from services.tv_media import resolve_playback
from services.tmdb_client import buscar_info_tmdb
from services.imdb_fallback import buscar_info_imdb_fallback
from utils.media import normalize_image_url

tv = Blueprint("tv", __name__)


@tv.get("/tv")
@tv.get("/tv/")
def tv_index():
    folder = Path(current_app.static_folder) / "tv"
    if not (folder / "index.html").is_file():
        return "A versão para TV está indisponível neste momento.", 503
    response = send_from_directory(folder, "index.html", conditional=False, etag=False)
    response.headers["Cache-Control"] = "no-store"
    return response


@tv.post("/api/tv/search")
def tv_search():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify(error="Informe uma pesquisa válida."), 400
    query = data.get("query")
    offset, duration = data.get("offset", 0), data.get("duration", "")
    if not isinstance(query, str) or not 0 < len(query.strip()) <= 500:
        return jsonify(error="Informe uma pesquisa de até 500 caracteres."), 400
    if isinstance(offset, bool) or not isinstance(offset, int) or not 0 <= offset <= 100000:
        return jsonify(error="A próxima página é inválida."), 400
    if duration not in ("", "LONG", "SHORT"):
        return jsonify(error="Escolha uma duração válida."), 400
    # Caller-supplied fonte/account/cookie fields cannot enable the database or authenticated search.
    result = buscar_videos(query.strip(), offset, duration, "", authenticated=False)
    return jsonify(result)


@tv.get("/api/tv/playback/<video_id>")
def tv_playback(video_id):
    if not re.fullmatch(r"[0-9]{1,20}", video_id):
        return jsonify(error="O identificador do vídeo é inválido."), 400
    return jsonify(resolve_playback(video_id, user_agent=request.headers.get("User-Agent", "")))


@tv.post("/api/tv/details")
def tv_details():
    data = request.get_json(silent=True)
    title = data.get("title") if isinstance(data, dict) else None
    if not isinstance(title, str) or not 0 < len(title.strip()) <= 500:
        return jsonify(error="Informe um título de até 500 caracteres."), 400
    # Reuse the portal's providers, without its PostgreSQL cache or persistence.
    info, provider = None, ""
    for name, lookup in (("TMDB", lambda: buscar_info_tmdb(title.strip(), "pt-BR")),
                         ("IMDb", lambda: buscar_info_imdb_fallback(title.strip()))):
        try:
            info = lookup()
        except Exception:
            logging.warning("[tv] Consulta de detalhes indisponível: %s", name)
        if isinstance(info, dict) and info:
            provider = name
            break
    if not isinstance(info, dict) or not info:
        return jsonify(empty=True, titulo=title.strip(), provider="")
    result = {key: info.get(key) or "" for key in
              ("titulo", "sinopse", "imagem", "generos", "nota", "id_imdb")}
    image = normalize_image_url(result["imagem"])
    result["imagem"] = image if image.startswith(("https://", "http://")) else ""
    return jsonify(**result, provider=provider, empty=False)


@tv.after_request
def tv_private_response(response):
    if request.path.startswith("/api/tv/"):
        response.headers["Cache-Control"] = "private, no-store"
    return response
