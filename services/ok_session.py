"""Account cookies shared by the search client and the local login helper."""

import hashlib
import json
import os
import re
import tempfile
import time
from html.parser import HTMLParser
from pathlib import Path
from threading import Lock

import requests

BASE_DIR = Path(__file__).resolve().parent.parent
MAX_COOKIE_BYTES = 256 * 1024
TIMEOUT = (5, 25)
_validation_cache = {}
_cache_lock = Lock()


class OkRuError(Exception):
    def __init__(self, code, message, status=502):
        super().__init__(message)
        self.code = code
        self.status = status


def cookies_path():
    configured = (os.environ.get("OKRU_COOKIES_FILE") or "").strip()
    return Path(configured) if configured else BASE_DIR / "scraping" / "okru_cookies.json"


def is_ok_domain(domain):
    domain = str(domain).lower().lstrip(".")
    return domain == "ok.ru" or domain.endswith(".ok.ru")


def parse_cookies(content):
    """Accept Selenium/extension JSON or a Netscape cookies.txt export, only for OK.ru."""
    if len(content) > MAX_COOKIE_BYTES:
        raise OkRuError("okru_invalid_cookies", "O arquivo de sessão é muito grande.", 400)
    try:
        text = content.decode("utf-8-sig")
        if text.lstrip().startswith(("[", "{")):
            entries = json.loads(text)
            if isinstance(entries, dict):
                entries = entries.get("cookies")
        else:
            entries = []
            for line in text.splitlines():
                if line.startswith("#HttpOnly_"):
                    line = line[len("#HttpOnly_"):]
                elif not line.strip() or line.startswith("#"):
                    continue
                domain, _, path, secure, expiry, name, value = line.split("\t", 6)
                entries.append(dict(domain=domain, path=path, secure=secure == "TRUE",
                                    expiry=int(expiry) or None, name=name, value=value))
        if not isinstance(entries, list):
            raise ValueError()
        cookies = []
        for entry in entries:
            if not isinstance(entry, dict):
                raise ValueError()
            domain = entry.get("domain", "")
            if not is_ok_domain(domain):
                continue
            name, value = entry.get("name"), entry.get("value")
            path = entry.get("path") or "/"
            if not isinstance(name, str) or not name or not isinstance(value, str):
                raise ValueError()
            if not isinstance(path, str) or not path.startswith("/"):
                raise ValueError()
            if any(char in name + value + str(domain) + path for char in "\r\n\t\x00"):
                raise ValueError()
            expiry = entry.get("expiry", entry.get("expirationDate", entry.get("expires")))
            expiry = int(float(expiry)) if expiry is not None else None
            if expiry is not None and expiry > 0 and expiry <= time.time():
                continue
            cookies.append(dict(name=name, value=value, domain=domain, path=path,
                                secure=bool(entry.get("secure", True)),
                                expiry=expiry if expiry and expiry > 0 else None))
        if not any(c["name"] == "AUTHCODE" and c["value"] for c in cookies):
            raise OkRuError("okru_session_expired", "A sessão do OK.ru está ausente ou expirou. Conecte novamente.", 401)
        return cookies
    except (ValueError, TypeError, UnicodeError, OverflowError) as exc:
        raise OkRuError("okru_invalid_cookies", "Arquivo de sessão inválido. Use JSON ou cookies.txt do OK.ru.", 400) from exc


def read_cookies():
    try:
        with cookies_path().open("rb") as stream:
            return parse_cookies(stream.read(MAX_COOKIE_BYTES + 1))
    except FileNotFoundError as exc:
        raise OkRuError("okru_not_connected", "Conecte sua conta do OK.ru para usar a busca autenticada.", 401) from exc
    except OSError as exc:
        raise OkRuError("okru_session_unavailable", "Não foi possível ler a sessão do OK.ru.", 503) from exc


def new_session(cookies=()):
    session = requests.Session()
    session.headers.update({"User-Agent": "Mozilla/5.0", "Accept": "application/json, text/plain, */*",
                            "Origin": "https://ok.ru", "Referer": "https://ok.ru/video/search"})
    for cookie in cookies:
        session.cookies.set(cookie["name"], cookie["value"], domain=cookie["domain"],
                            path=cookie["path"], secure=cookie["secure"], expires=cookie["expiry"])
    return session


class _AuthStateParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.states = []

    def handle_starttag(self, tag, attrs):
        props = dict(attrs).get("data-props")
        if props:
            try:
                value = json.loads(props).get("isAuth")
                if isinstance(value, bool):
                    self.states.append(value)
            except (ValueError, AttributeError):
                pass


def auth_state(html):
    # The current-user configuration is authoritative; some independent widgets
    # can still carry anonymous defaults while the account is signed in.
    flags = re.findall(r'\\?"(?:isLoginIn|isLoggedIn)\\?"\s*:\s*(true|false)', html, re.I)
    if flags:
        return any(flag.lower() == "true" for flag in flags)
    parser = _AuthStateParser()
    parser.feed(html)
    if parser.states:
        return any(parser.states)
    return None


def validate_session(session, cookies, *, force=False):
    fingerprint = hashlib.sha256(json.dumps(cookies, sort_keys=True).encode()).hexdigest()
    with _cache_lock:
        valid_until = _validation_cache.get(fingerprint, 0)
    if not force and valid_until > time.monotonic():
        return
    try:
        response = session.get("https://ok.ru/video/search/nature", timeout=TIMEOUT)
    except requests.Timeout as exc:
        raise OkRuError("okru_timeout", "O OK.ru demorou para responder. Tente novamente.", 504) from exc
    except requests.RequestException as exc:
        raise OkRuError("okru_network_error", "Não foi possível conectar ao OK.ru.") from exc
    if response.status_code in (401, 403):
        raise OkRuError("okru_session_expired", "A sessão do OK.ru expirou ou teve o acesso recusado.", 401)
    if response.status_code == 429:
        raise OkRuError("okru_rate_limited", "O OK.ru limitou as consultas. Aguarde antes de tentar novamente.", 429)
    if response.status_code != 200:
        raise OkRuError("okru_upstream_error", "O OK.ru está indisponível no momento.")
    state = auth_state(response.text)
    if state is False:
        raise OkRuError("okru_session_expired", "A sessão do OK.ru expirou. Conecte novamente.", 401)
    if state is None:
        raise OkRuError("okru_session_unverified", "O OK.ru não permitiu confirmar o login. Tente novamente.")
    with _cache_lock:
        _validation_cache.clear()  # one configured account; never retain unbounded fingerprints
        _validation_cache[fingerprint] = time.monotonic() + 60


def save_cookies(cookies):
    destination = cookies_path()
    temporary = None
    try:
        destination.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=destination.parent,
                                         delete=False) as stream:
            temporary = Path(stream.name)
            json.dump(cookies, stream)
        temporary.chmod(0o600)
        os.replace(temporary, destination)
        clear_validation_cache()
    except OSError as exc:
        raise OkRuError("okru_session_unavailable", "Não foi possível salvar a sessão no servidor.", 503) from exc
    finally:
        if temporary and temporary.exists():
            temporary.unlink()


def clear_validation_cache():
    with _cache_lock:
        _validation_cache.clear()


def disconnect():
    try:
        cookies_path().unlink(missing_ok=True)
        clear_validation_cache()
    except OSError as exc:
        raise OkRuError("okru_session_unavailable", "Não foi possível desconectar a conta.", 503) from exc
