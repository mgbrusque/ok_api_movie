"""Official OAuth OK login for web deployments; never converts tokens to web cookies.

Protocol: https://id.vk.ru/about/business/go/docs/ru/vkid/latest/oauth/oauth-ok/server
REST signing: https://apiok.ru/en/dev/methods/
"""

import base64
import hashlib
import json
import os
import secrets
import time
from dataclasses import dataclass
from urllib.parse import urlencode, urlsplit

import requests
from cryptography.fernet import Fernet, InvalidToken
from flask import current_app, request, session

from services.ok_session import OkRuError

AUTHORIZE_URL = "https://connect.ok.ru/oauth/authorize"
TOKEN_URL = "https://api.ok.ru/oauth/token.do"
REST_URL = "https://api.ok.ru/fb.do"
ACCOUNT_KEY = "okru_oauth_account"
FLOW_KEY = "okru_oauth_flow"
STATE_TTL = 600
TIMEOUT = (5, 15)


@dataclass(frozen=True)
class OAuthConfig:
    client_id: str
    client_secret: str
    application_key: str
    redirect_uri: str
    scope: str


def configuration():
    values = {name: (os.environ.get("OKRU_OAUTH_" + name) or "").strip()
              for name in ("CLIENT_ID", "CLIENT_SECRET", "APPLICATION_KEY", "REDIRECT_URI")}
    # A random per-instance Flask secret cannot keep OAuth state across Vercel invocations.
    if not all(values.values()) or not (os.environ.get("FLASK_SECRET_KEY") or "").strip():
        raise OkRuError("okru_oauth_not_configured", "O login com OK.ru ainda não foi configurado.", 503)
    try:
        parsed = urlsplit(values["REDIRECT_URI"])
        parsed.port
    except ValueError as exc:
        raise OkRuError("okru_oauth_invalid_config", "A URL de retorno do login é inválida.", 503) from exc
    local = parsed.hostname in {"localhost", "127.0.0.1"} and not os.environ.get("VERCEL")
    if (not values["CLIENT_ID"].isdigit() or not parsed.hostname or parsed.username or parsed.password
            or parsed.query or parsed.fragment or parsed.path != "/auth/okru/callback"
            or (parsed.scheme != "https" and not (local and parsed.scheme == "http"))):
        raise OkRuError("okru_oauth_invalid_config", "A configuração do login com OK.ru está incompleta.", 503)
    return OAuthConfig(values["CLIENT_ID"], values["CLIENT_SECRET"], values["APPLICATION_KEY"],
                       values["REDIRECT_URI"], "VALUABLE_ACCESS")


def _same_origin(config):
    callback = urlsplit(config.redirect_uri)
    scheme = request.scheme
    if os.environ.get("VERCEL") and request.headers.get("X-Forwarded-Proto") in {"https", "http"}:
        # Vercel supplies this when HTTPS terminates before the Python function.
        scheme = request.headers["X-Forwarded-Proto"]
    return f"{scheme}://{request.host}" == f"{callback.scheme}://{callback.netloc}"


def _cipher():
    # Domain-separated key derived from the stable, secret Flask signing key.
    secret = current_app.secret_key
    if isinstance(secret, str):
        secret = secret.encode()
    key = hashlib.sha256(b"cooframe-okru-oauth-v1\x00" + secret).digest()
    return Fernet(base64.urlsafe_b64encode(key))


def _fingerprint(config):
    return hashlib.sha256((config.client_id + "\0" + config.application_key + "\0" + config.client_secret).encode()).hexdigest()


def _post_json(url, parameters):
    try:
        response = requests.post(url, data=parameters, timeout=TIMEOUT, allow_redirects=False)
    except requests.Timeout as exc:
        raise OkRuError("okru_oauth_timeout", "O OK.ru demorou para confirmar o login.", 504) from exc
    except requests.RequestException as exc:
        raise OkRuError("okru_oauth_unavailable", "Não foi possível conectar ao login do OK.ru.") from exc
    try:
        data = response.json()
    except ValueError as exc:
        raise OkRuError("okru_oauth_invalid_response", "O OK.ru retornou uma confirmação inválida.") from exc
    if not isinstance(data, dict):
        raise OkRuError("okru_oauth_invalid_response", "O OK.ru retornou uma confirmação inválida.")
    if data.get("error") or data.get("error_code"):
        # Provider descriptions may contain request details; do not echo or log them.
        raise OkRuError("okru_oauth_rejected", "O OK.ru não autorizou esta conexão. Tente novamente.", 401)
    if response.status_code != 200:
        raise OkRuError("okru_oauth_unavailable", "O login do OK.ru está indisponível no momento.")
    return data


def _tokens(data, previous=None):
    access_token = data.get("access_token")
    refresh_token = data.get("refresh_token", (previous or {}).get("refresh_token"))
    try:
        lifetime = int(data["expires_in"])
    except (KeyError, TypeError, ValueError, OverflowError) as exc:
        raise OkRuError("okru_oauth_invalid_response", "O OK.ru não informou uma sessão válida.") from exc
    if (not isinstance(access_token, str) or not access_token or lifetime <= 0
            or (refresh_token is not None and not isinstance(refresh_token, str))):
        raise OkRuError("okru_oauth_invalid_response", "O OK.ru não informou uma sessão válida.")
    return {"access_token": access_token, "refresh_token": refresh_token,
            "expires_at": int(time.time()) + min(lifetime, 30 * 86400)}


def _current_user(config, access_token):
    parameters = {"application_key": config.application_key, "method": "users.getCurrentUser", "format": "json"}
    secret = hashlib.md5((access_token + config.client_secret).encode()).hexdigest()
    joined = "".join(f"{key}={parameters[key]}" for key in sorted(parameters))
    parameters["sig"] = hashlib.md5((joined + secret).encode()).hexdigest()
    parameters["access_token"] = access_token
    user = _post_json(REST_URL, parameters)
    uid = str(user.get("uid") or "")
    if not uid.isdigit() or len(uid) > 32:
        raise OkRuError("okru_oauth_invalid_response", "O OK.ru não confirmou a identidade da conta.")
    name = user.get("name")
    return {"id": uid, "name": name[:120] if isinstance(name, str) and name else "OK.ru"}


def _store_account(config, account):
    envelope = {**account, "application": _fingerprint(config)}
    encrypted = _cipher().encrypt(json.dumps(envelope, separators=(",", ":")).encode()).decode()
    candidate = dict(session)
    candidate[ACCOUNT_KEY] = encrypted
    candidate.pop(FLOW_KEY, None)
    serializer = current_app.session_interface.get_signing_serializer(current_app)
    if len(serializer.dumps(candidate)) > 3500:
        raise OkRuError("okru_oauth_session_too_large", "A sessão recebida não pode ser salva com segurança.")
    # Only encrypted provider credentials go into the HttpOnly Flask session cookie.
    session[ACCOUNT_KEY] = encrypted
    session.permanent = True


def start_authorization():
    config = configuration()
    if not _same_origin(config):
        raise OkRuError("okru_oauth_wrong_origin", "Abra o site publicado para entrar com OK.ru.", 400)
    state = secrets.token_urlsafe(32)
    session[FLOW_KEY] = {"state": state, "created_at": int(time.time()), "application": _fingerprint(config)}
    return AUTHORIZE_URL + "?" + urlencode({"client_id": config.client_id, "scope": config.scope,
        "response_type": "code", "redirect_uri": config.redirect_uri, "layout": "w", "state": state})


def finish_authorization(arguments):
    config = configuration()
    flow = session.get(FLOW_KEY)
    state = arguments.get("state", "")
    if (not _same_origin(config) or not isinstance(flow, dict) or not isinstance(state, str)
            or not state or not isinstance(flow.get("state"), str)
            or not secrets.compare_digest(state.encode(), flow["state"].encode())
            or flow.get("application") != _fingerprint(config)
            or not isinstance(flow.get("created_at"), (int, float))
            or not 0 <= time.time() - flow.get("created_at", 0) <= STATE_TTL):
        raise OkRuError("okru_oauth_state_invalid", "A tentativa de login expirou. Inicie novamente.", 400)
    session.pop(FLOW_KEY, None)
    if arguments.get("error"):
        raise OkRuError("okru_oauth_denied", "O login no OK.ru foi cancelado.", 400)
    code = arguments.get("code")
    if not isinstance(code, str) or not code or len(code) > 2048:
        raise OkRuError("okru_oauth_invalid_response", "O OK.ru não enviou o código de confirmação.", 400)
    tokens = _tokens(_post_json(TOKEN_URL, {"code": code, "client_id": config.client_id,
        "client_secret": config.client_secret, "redirect_uri": config.redirect_uri, "grant_type": "authorization_code"}))
    tokens["user"] = _current_user(config, tokens["access_token"])
    _store_account(config, tokens)


def account_status():
    capability = {"authenticatedSearch": False}
    try:
        config = configuration()
    except OkRuError as exc:
        return {"configured": False, "connected": False, "code": exc.code, "capabilities": capability}
    if not _same_origin(config):
        return {"configured": False, "connected": False, "code": "okru_oauth_wrong_origin", "capabilities": capability}
    encrypted = session.get(ACCOUNT_KEY)
    account = None
    if encrypted:
        try:
            account = json.loads(_cipher().decrypt(encrypted.encode(), ttl=30 * 86400))
            if not isinstance(account, dict) or account.get("application") != _fingerprint(config):
                account = None
        except (InvalidToken, ValueError, AttributeError, TypeError):
            account = None
        if account is None:
            session.pop(ACCOUNT_KEY, None)
    if account and account.get("expires_at", 0) <= time.time():
        if account.get("refresh_token"):
            try:
                renewed = _tokens(_post_json(TOKEN_URL, {"refresh_token": account["refresh_token"],
                    "client_id": config.client_id, "client_secret": config.client_secret,
                    "grant_type": "refresh_token"}), account)
                account.update(renewed)
                _store_account(config, account)
            except OkRuError as exc:
                if exc.code == "okru_oauth_rejected":
                    session.pop(ACCOUNT_KEY, None)
                raise
        else:
            session.pop(ACCOUNT_KEY, None)
            account = None
    return {"configured": True, "connected": bool(account),
            "user": account["user"] if account else None, "capabilities": capability}


def disconnect_account():
    session.pop(ACCOUNT_KEY, None)
    session.pop(FLOW_KEY, None)


def local_tools_enabled():
    """Legacy local files and subprocesses are never available in the public flow."""
    return not os.environ.get("VERCEL") and os.environ.get("OKRU_ENABLE_LOCAL_TOOLS") == "1"
