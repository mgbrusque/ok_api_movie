"""Connect OK.ru locally without asking the portal to handle the account password."""

import argparse
import os
import sys
import time
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BASE_DIR))

from dotenv import load_dotenv

load_dotenv(BASE_DIR / ".env")

from services.ok_session import (
    OkRuError, auth_state, cookies_path, new_session, parse_cookies,
    save_cookies, validate_session,
)
import json
from services.ok_login import HELPER_EXIT_CODES


class BrowserCookieDiagnostics:
    """Classify upstream diagnostics in memory; never retain or print raw messages."""
    def __init__(self):
        self.code = None

    def record(self, message, *args, **kwargs):
        text = str(message).lower()
        if "could not copy" in text or "permission denied" in text:
            self.code = "okru_chrome_locked"
        elif "dpapi" in text or "decrypt" in text or "app-bound" in text:
            self.code = "okru_chrome_encryption"

    debug = info = warning = error = record


def browser_cookies():
    from yt_dlp.cookies import extract_cookies_from_browser

    diagnostics = BrowserCookieDiagnostics()
    try:
        jar = extract_cookies_from_browser("chrome", profile=(os.environ.get("OKRU_CHROME_PROFILE") or None),
                                           logger=diagnostics)
    except FileNotFoundError as exc:
        raise OkRuError("okru_chrome_profile_missing", "Perfil do Chrome não encontrado.") from exc
    except Exception as exc:
        code = diagnostics.code or ("okru_chrome_locked" if isinstance(exc, PermissionError) else "okru_local_login_failed")
        raise OkRuError(code, "Não foi possível importar a sessão do Chrome.") from exc
    cookies = [dict(name=c.name, value=c.value, domain=c.domain, path=c.path,
                 secure=c.secure, expiry=c.expires) for c in jar
            if c.domain.lstrip(".") == "ok.ru" or c.domain.endswith(".ok.ru")]
    if not any(c["name"] == "AUTHCODE" and c["value"] for c in cookies):
        raise OkRuError(diagnostics.code or "okru_chrome_not_logged_in",
                        "O perfil não forneceu uma sessão válida do OK.ru.")
    return cookies


def fill_login_from_env(driver):
    """Make one normal login attempt; leave challenges and corrections to the user."""
    email = (os.environ.get("OKRU_EMAIL") or "").strip()
    password = os.environ.get("OKRU_PASSWORD") or ""
    if not email or not password:
        return False
    from selenium.common.exceptions import TimeoutException
    from selenium.webdriver.common.by import By
    from selenium.webdriver.common.keys import Keys
    from selenium.webdriver.support.ui import WebDriverWait

    def visible(selector):
        return next((element for element in driver.find_elements(By.CSS_SELECTOR, selector)
                     if element.is_displayed() and element.is_enabled()), None)

    try:
        username = WebDriverWait(driver, 12).until(lambda _: visible(
            "#field_email, input[name='st.email'], input[autocomplete='username'], input[type='email'], input[type='tel']"))
        username.clear()
        username.send_keys(email)
        password_selector = "#field_password, input[name='st.password'], input[type='password']"
        field = visible(password_selector)
        if not field:
            username.send_keys(Keys.ENTER)
            field = WebDriverWait(driver, 12).until(lambda _: visible(password_selector))
        field.clear()
        field.send_keys(password)
        field.send_keys(Keys.ENTER)
        return True
    except TimeoutException:
        # A changed login form or a challenge must not trigger repeated submissions.
        return False


def login_cookies():
    from selenium import webdriver
    from selenium.webdriver.chrome.options import Options
    from selenium.webdriver.chrome.service import Service

    options = Options()
    # Keep the user's regular Chrome profile untouched and unlocked.
    profile = cookies_path().parent / "okru-browser-profile"
    profile.mkdir(parents=True, exist_ok=True)
    options.add_argument(f"--user-data-dir={profile.resolve()}")
    options.add_argument("--window-size=1100,800")
    options.add_experimental_option("prefs", {"credentials_enable_service": False,
                                               "profile.password_manager_enabled": False})
    binary = (os.environ.get("OKRU_CHROME_BINARY") or "").strip()
    if binary:
        options.binary_location = binary
    driver_path = (os.environ.get("OKRU_CHROMEDRIVER") or "").strip()
    driver = webdriver.Chrome(service=Service(driver_path) if driver_path else Service(), options=options)
    driver.set_page_load_timeout(30)
    try:
        driver.get("https://ok.ru/video/search/nature")
        if auth_state(driver.page_source) is not True:
            driver.get("https://ok.ru/dk?st.cmd=anonymMain")
            fill_login_from_env(driver)
        deadline = time.monotonic() + 180
        while time.monotonic() < deadline:
            if auth_state(driver.page_source) is True:
                return driver.get_cookies()
            time.sleep(1)
        raise OkRuError("okru_login_timeout", "O tempo para entrar no OK.ru terminou.")
    finally:
        driver.quit()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--from-browser", action="store_true", help="Importar a sessão do Chrome deste Windows")
    args = parser.parse_args()
    try:
        entries = browser_cookies() if args.from_browser else login_cookies()
        cookies = parse_cookies(json.dumps(entries).encode())
        with new_session(cookies) as client:
            validate_session(client, cookies, force=True)
        save_cookies(cookies)
    except OkRuError as exc:
        print(exc.code)
        return HELPER_EXIT_CODES.get(exc.code, 1)
    except Exception:
        # Never print decrypted cookies, credentials, or browser diagnostics to portal logs.
        print("Não foi possível conectar. Tente o login em uma nova janela ou importe um arquivo de sessão.")
        return 1
    print("Conta do OK.ru conectada.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
