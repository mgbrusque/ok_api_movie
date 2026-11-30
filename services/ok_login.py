"""Launch the interactive login helper only on the local Windows installation."""

import os
import subprocess
import sys
import time
from pathlib import Path
from threading import Lock

from services.ok_session import OkRuError

_process = None
_started_at = 0
_lock = Lock()

# A small, fixed protocol: the helper never returns browser logs or cookie values.
HELPER_EXIT_CODES = {
    "okru_chrome_locked": 10,
    "okru_chrome_encryption": 11,
    "okru_chrome_profile_missing": 12,
    "okru_chrome_not_logged_in": 13,
    "okru_login_timeout": 20,
    "okru_session_expired": 21,
    "okru_session_unverified": 22,
    "okru_network_error": 23,
    "okru_timeout": 24,
    "okru_session_unavailable": 25,
    "okru_rate_limited": 26,
    "okru_invalid_cookies": 27,
}


def local_login_available(remote_addr):
    return sys.platform == "win32" and remote_addr in {"127.0.0.1", "::1"}


def login_status():
    global _process
    with _lock:
        if _process is None:
            return {"state": "idle"}
        result = _process.poll()
        if result is None and time.monotonic() - _started_at > 240:
            _process.terminate()
            return {"state": "failed", "code": "okru_login_timeout"}
        if result is None:
            return {"state": "running"}
        if result == 0:
            return {"state": "complete"}
        code = next((code for code, exit_code in HELPER_EXIT_CODES.items() if exit_code == result),
                    "okru_local_login_failed")
        return {"state": "failed", "code": code}


def start_login(source):
    global _process, _started_at
    if source not in {"login", "chrome"}:
        raise OkRuError("okru_invalid_login_source", "Opção de conexão inválida.", 400)
    with _lock:
        if _process is not None and _process.poll() is None:
            return {"state": "running"}
        command = [sys.executable, str(Path(__file__).resolve().parent.parent / "scripts" / "okru_login.py")]
        if source == "chrome":
            command.append("--from-browser")
        try:
            _process = subprocess.Popen(command, stdin=subprocess.DEVNULL,
                                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                                        env=os.environ.copy())
        except OSError as exc:
            raise OkRuError("okru_local_login_failed", "Não foi possível abrir o login do OK.ru.", 503) from exc
        _started_at = time.monotonic()
        return {"state": "running"}
