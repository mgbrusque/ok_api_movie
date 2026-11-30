import io
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

import requests
from werkzeug.security import generate_password_hash

import app as app_module
from services import auth, ok_client, ok_session, ok_login
from services.ok_session import OkRuError


def movie(video_id="123", **values):
    return {"movie": {"id": video_id, "title": "Vídeo", "duration": 60000,
                      "height": 720, "width": 1280, "totalViews": 52, "likesCount": 4, **values}}


def reply(rows=None, total=8, has_more=True):
    return {"success": True, "result": {"videos": {
        "list": rows if rows is not None else [movie()], "totalCount": total, "hasMore": has_more}}}


COOKIE = {"domain": ".ok.ru", "name": "AUTHCODE", "value": "test-only-session", "path": "/", "secure": True}


class SearchClientTest(unittest.TestCase):
    def setUp(self):
        self.factory = patch.object(ok_client, "new_session").start()
        self.addCleanup(patch.stopall)
        self.client = self.factory.return_value.__enter__.return_value
        self.response = self.client.post.return_value
        self.response.status_code = 200
        self.response.json.return_value = reply()

    def test_video_only_payload_and_metadata(self):
        result = ok_client.buscar_videos("nature", 20)
        params = self.client.post.call_args.kwargs["json"]["parameters"]
        self.assertEqual(params["displayMode"], "Movie")
        self.assertEqual(params["videosOffset"], 20)
        self.assertIn("timeout", self.client.post.call_args.kwargs)
        item = result["videos"][0]
        self.assertEqual((item["height"], item["width"], item["totalViews"], item["likesCount"]), (720, 1280, 52, 4))
        self.assertEqual(item["durationMs"], 60000)
        self.assertEqual(item["duration"], "00:01:00")
        self.assertEqual(result["nextOffset"], 21)

    def test_guest_never_reads_account_file(self):
        with patch.object(ok_client, "read_cookies") as read:
            ok_client.buscar_videos("nature", 0)
        read.assert_not_called()
        self.factory.assert_called_once_with([])

    def test_account_search_loads_and_validates_session(self):
        cookies = [COOKIE]
        with patch.object(ok_client, "read_cookies", return_value=cookies), patch.object(ok_client, "validate_session") as validate:
            ok_client.buscar_videos("nature", 0, authenticated=True)
        self.factory.assert_called_once_with(cookies)
        validate.assert_called_once_with(self.client, cookies)

    def test_expired_session_does_not_fall_back_to_guest(self):
        with patch.object(ok_client, "read_cookies", side_effect=OkRuError("okru_session_expired", "Expired", 401)):
            with self.assertRaises(OkRuError):
                ok_client.buscar_videos("nature", 0, authenticated=True)
        self.client.post.assert_not_called()

    def test_offset_counts_duplicates_and_unusable_rows(self):
        self.response.json.return_value = reply([movie(), movie(), {"movie": {}}, None])
        result = ok_client.buscar_videos("nature", 20)
        self.assertEqual(len(result["videos"]), 2)
        self.assertEqual(result["nextOffset"], 24)

    def test_empty_and_final_pages_stop_even_when_total_is_larger(self):
        for rows, has_more in [([], True), ([movie()], False)]:
            with self.subTest(rows=rows):
                self.response.json.return_value = reply(rows, total=999, has_more=has_more)
                self.assertFalse(ok_client.buscar_videos("nature", 0)["hasMore"])

    def test_channels_are_not_returned_as_videos(self):
        self.response.json.return_value = {"success": True, "result": {"channels": {"list": [{"album": {"id": "channel"}}]}}}
        result = ok_client.buscar_videos("nature", 0)
        self.assertEqual(result["videos"], [])
        self.assertEqual(result["totalCount"], 0)
        self.assertFalse(result["hasMore"])

    def test_missing_dimensions_are_not_invented(self):
        self.response.json.return_value = reply([{"movie": {"id": "9"}}])
        self.assertIsNone(ok_client.buscar_videos("nature", 0)["videos"][0]["height"])

    def test_network_errors_are_distinct_from_empty_results(self):
        for failure, expected in [(requests.Timeout(), "okru_timeout"), (requests.ConnectionError(), "okru_network_error")]:
            with self.subTest(expected=expected):
                self.client.post.side_effect = failure
                with self.assertRaises(OkRuError) as caught:
                    ok_client.buscar_videos("nature", 0)
                self.assertEqual(caught.exception.code, expected)

    def test_http_and_json_errors(self):
        for status, expected in [(401, "okru_access_denied"), (403, "okru_access_denied"), (429, "okru_rate_limited"), (500, "okru_upstream_error")]:
            with self.subTest(status=status):
                self.response.status_code = status
                with self.assertRaises(OkRuError) as caught:
                    ok_client.buscar_videos("nature", 0)
                self.assertEqual(caught.exception.code, expected)
        self.response.status_code = 200
        for data in [[], {}, {"success": True, "result": {}}, reply(total="8")]:
            self.response.json.return_value = data
            with self.assertRaises(OkRuError):
                ok_client.buscar_videos("nature", 0)
        self.response.json.side_effect = ValueError("HTML instead of JSON")
        with self.assertRaises(OkRuError) as caught:
            ok_client.buscar_videos("nature", 0)
        self.assertEqual(caught.exception.code, "okru_invalid_response")

    def test_http_200_access_denied_is_still_an_error(self):
        self.response.json.return_value = {"success": False, "error": {"type": 102, "errorCode": "access.denied"}}
        with self.assertRaises(OkRuError) as caught:
            ok_client.buscar_videos("nature", 0)
        self.assertEqual(caught.exception.code, "okru_access_denied")


class SessionTest(unittest.TestCase):
    def setUp(self):
        ok_session.clear_validation_cache()

    def test_domain_filter_rejects_lookalikes(self):
        entries = [COOKIE, {**COOKIE, "domain": "ok.ru.evil.test"}, {**COOKIE, "domain": "notok.ru"}]
        result = ok_session.parse_cookies(json.dumps(entries).encode())
        self.assertEqual(len(result), 1)
        with ok_session.new_session(result) as client:
            self.assertEqual([c.domain for c in client.cookies], [".ok.ru"])

    def test_netscape_and_extension_formats(self):
        text = b"# Netscape HTTP Cookie File\n#HttpOnly_.ok.ru\tTRUE\t/\tTRUE\t0\tAUTHCODE\ttest-session\n"
        self.assertEqual(ok_session.parse_cookies(text)[0]["name"], "AUTHCODE")
        self.assertEqual(ok_session.parse_cookies(json.dumps({"cookies": [COOKIE]}).encode())[0]["value"], COOKIE["value"])

    def test_expired_or_anonymous_cookies_are_rejected(self):
        for entries in [[{**COOKIE, "expiry": 1}], [{**COOKIE, "name": "JSESSIONID"}], []]:
            with self.assertRaises(OkRuError) as caught:
                ok_session.parse_cookies(json.dumps(entries).encode())
            self.assertEqual(caught.exception.code, "okru_session_expired")

    def test_malformed_and_oversized_files(self):
        for data in [b"garbage", b"{}", b"a" * (ok_session.MAX_COOKIE_BYTES + 1), json.dumps([{**COOKIE, "value": "bad\r\n"}]).encode()]:
            with self.assertRaises(OkRuError) as caught:
                ok_session.parse_cookies(data)
            self.assertEqual(caught.exception.code, "okru_invalid_cookies")

    def test_real_auth_signal_is_required(self):
        self.assertIsNone(ok_session.auth_state('<a href="/video">Video</a>'))
        self.assertFalse(ok_session.auth_state('<div data-props="{&quot;isAuth&quot;:false}"></div>'))
        self.assertTrue(ok_session.auth_state('<div data-props="{&quot;isAuth&quot;:true}"></div>'))
        self.assertTrue(ok_session.auth_state(r'{"data":"{\"isLoginIn\":true}"}'))
        self.assertTrue(ok_session.auth_state('"isLoginIn":true <div data-props="{&quot;isAuth&quot;:false}"></div>'))

    def test_validation_cache_is_short_lived_and_forceable(self):
        client = MagicMock()
        client.get.return_value.status_code = 200
        client.get.return_value.text = '<div data-props="{&quot;isAuth&quot;:true}"></div>'
        cookies = ok_session.parse_cookies(json.dumps([COOKIE]).encode())
        ok_session.validate_session(client, cookies)
        ok_session.validate_session(client, cookies)
        self.assertEqual(client.get.call_count, 1)
        ok_session.validate_session(client, cookies, force=True)
        self.assertEqual(client.get.call_count, 2)

    def test_anonymous_or_unknown_response_does_not_validate(self):
        client = MagicMock()
        client.get.return_value.status_code = 200
        for text, expected in [('"isLoginIn":false', "okru_session_expired"), ('unrecognized', "okru_session_unverified")]:
            client.get.return_value.text = text
            with self.assertRaises(OkRuError) as caught:
                ok_session.validate_session(client, [COOKIE])
            self.assertEqual(caught.exception.code, expected)

    def test_save_read_disconnect_and_blank_env_default(self):
        with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ, {"OKRU_COOKIES_FILE": str(Path(directory) / "cookies.json")}):
            cookies = ok_session.parse_cookies(json.dumps([COOKIE]).encode())
            ok_session.save_cookies(cookies)
            self.assertEqual(ok_session.read_cookies(), cookies)
            ok_session.disconnect()
            with self.assertRaises(OkRuError):
                ok_session.read_cookies()
        with patch.dict(os.environ, {"OKRU_COOKIES_FILE": ""}):
            self.assertEqual(ok_session.cookies_path().name, "okru_cookies.json")


class SearchRoutesTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.password_hash = generate_password_hash("test-only-password")

    def setUp(self):
        self.environment = patch.dict(os.environ, {"APP_ADMIN_PASSWORD_HASH": self.password_hash, "APP_ADMIN_USERNAME": "admin",
                                                 "OKRU_ENABLE_LOCAL_TOOLS": "1", "VERCEL": ""})
        self.environment.start()
        self.addCleanup(self.environment.stop)
        auth._login_attempts.clear()
        app_module.app.config.update(TESTING=True, SESSION_COOKIE_SECURE=False)
        self.client = app_module.app.test_client()

    def login(self):
        token = self.client.get("/auth/status").json["csrf_token"]
        response = self.client.post("/auth/login", json={"username": "admin", "password": "test-only-password"}, headers={"X-CSRF-Token": token})
        self.assertEqual(response.status_code, 200)
        return response.json["csrf_token"]

    def test_private_search_requires_portal_login(self):
        with patch.object(app_module, "buscar_videos") as search:
            response = self.client.post("/buscar", data={"query": "test", "okru_authenticated": "1"})
        self.assertEqual(response.status_code, 401)
        search.assert_not_called()

    def test_paging_metadata_survives_route_deduplication(self):
        result = {"videos": [{"id": "1"}, {"id": "1"}], "totalCount": 8, "nextOffset": 22, "hasMore": True}
        with patch.object(app_module, "buscar_videos", return_value=result) as search:
            response = self.client.post("/buscar", data={"query": "test", "offset": 20})
        self.assertEqual(response.json["nextOffset"], 22)
        self.assertEqual(response.json["videos"], [{"id": "1"}])
        search.assert_called_once_with("test", 20, "", "", authenticated=False)
        self.assertIn("no-store", response.headers["Cache-Control"])

    def test_authenticated_mode_is_explicit(self):
        self.login()
        with patch.object(app_module, "buscar_videos", return_value={"videos": [], "totalCount": 0, "nextOffset": 0, "hasMore": False}) as search:
            self.client.post("/buscar", data={"query": "test", "okru_authenticated": "1"})
        self.assertTrue(search.call_args.kwargs["authenticated"])

    def test_database_fields_are_unchanged(self):
        item = {"id": "1", "duration": "1:00", "views": None}
        with patch.object(app_module, "buscar_videos_bd", return_value={"videos": [item], "totalCount": 1}):
            response = self.client.post("/buscar", data={"query": "test", "fonte": "BD"})
        self.assertEqual(response.json["videos"], [item])
        self.assertFalse(response.json["hasMore"])

    def test_error_response_has_code_and_no_fake_empty_results(self):
        with patch.object(app_module, "buscar_videos", side_effect=OkRuError("okru_timeout", "Timeout", 504)):
            response = self.client.post("/buscar", data={"query": "test"})
        self.assertEqual(response.status_code, 504)
        self.assertEqual(response.json["code"], "okru_timeout")
        self.assertNotIn("videos", response.json)

    def test_invalid_search_parameters(self):
        for data in [{"query": ""}, {"query": "test", "offset": -1}, {"query": "test", "offset": "x"}, {"query": "test", "fonte": "channels"}]:
            self.assertEqual(self.client.post("/buscar", data=data).status_code, 400)

    def test_session_endpoints_require_admin_and_mutations_require_csrf(self):
        for method in ["GET", "POST", "DELETE"]:
            self.assertEqual(self.client.open("/admin/okru/session", method=method).status_code, 401)
        self.login()
        for method in ["POST", "DELETE"]:
            self.assertEqual(self.client.open("/admin/okru/session", method=method).status_code, 403)

    def test_validated_upload_is_saved_without_exposing_secrets(self):
        token = self.login()
        with patch.object(app_module, "validate_session") as validate, patch.object(app_module, "save_cookies") as save, patch.object(app_module, "login_status", return_value={"state": "idle"}):
            response = self.client.post("/admin/okru/session", data={"cookies": (io.BytesIO(json.dumps([COOKIE]).encode()), "cookies.json")}, headers={"X-CSRF-Token": token})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json, {"connected": True})
        self.assertNotIn(COOKIE["value"], response.get_data(as_text=True))
        validate.assert_called_once()
        save.assert_called_once()

    def test_rejected_upload_preserves_previous_session(self):
        token = self.login()
        with patch.object(app_module, "validate_session", side_effect=OkRuError("okru_session_expired", "Expired", 401)), patch.object(app_module, "save_cookies") as save, patch.object(app_module, "login_status", return_value={"state": "idle"}):
            response = self.client.post("/admin/okru/session", data={"cookies": (io.BytesIO(json.dumps([COOKIE]).encode()), "cookies.json")}, headers={"X-CSRF-Token": token})
        self.assertEqual(response.status_code, 401)
        save.assert_not_called()

    def test_local_login_is_not_available_to_remote_clients(self):
        token = self.login()
        with patch.object(app_module, "start_login") as start:
            response = self.client.post("/admin/okru/login", json={"source": "login"}, headers={"X-CSRF-Token": token}, environ_overrides={"REMOTE_ADDR": "192.168.1.3"})
        self.assertEqual(response.status_code, 400)
        start.assert_not_called()


class LocalLoginTest(unittest.TestCase):
    def test_cookie_database_lock_is_reported_without_exposing_diagnostics(self):
        from scripts.okru_login import browser_cookies
        def locked(*args, logger, **kwargs):
            logger.error('Could not copy Chrome cookie database: private/path/secret')
            raise RuntimeError('secret browser diagnostics')
        with patch('yt_dlp.cookies.extract_cookies_from_browser', side_effect=locked):
            with self.assertRaises(OkRuError) as caught:
                browser_cookies()
        self.assertEqual(caught.exception.code, 'okru_chrome_locked')
        self.assertNotIn('secret', str(caught.exception))

    def test_cookie_encryption_and_missing_profiles_have_distinct_errors(self):
        from scripts.okru_login import browser_cookies
        def encrypted(*args, logger, **kwargs):
            logger.warning('Failed to decrypt with DPAPI')
            return []
        with patch('yt_dlp.cookies.extract_cookies_from_browser', side_effect=encrypted):
            with self.assertRaises(OkRuError) as caught:
                browser_cookies()
        self.assertEqual(caught.exception.code, 'okru_chrome_encryption')
        with patch('yt_dlp.cookies.extract_cookies_from_browser', side_effect=FileNotFoundError('secret path')):
            with self.assertRaises(OkRuError) as caught:
                browser_cookies()
        self.assertEqual(caught.exception.code, 'okru_chrome_profile_missing')

    def test_process_exit_code_becomes_safe_portal_error(self):
        process = MagicMock()
        process.poll.return_value = ok_login.HELPER_EXIT_CODES['okru_chrome_locked']
        with patch.object(ok_login, '_process', process):
            self.assertEqual(ok_login.login_status(), {'state': 'failed', 'code': 'okru_chrome_locked'})

    def test_helper_uses_configured_credentials_for_one_login_attempt(self):
        from scripts.okru_login import fill_login_from_env
        driver = MagicMock()
        username, password = MagicMock(), MagicMock()
        driver.find_elements.side_effect = [[username], [password]]
        with patch.dict(os.environ, {"OKRU_EMAIL": "test@example.invalid", "OKRU_PASSWORD": "test-only-password"}):
            self.assertTrue(fill_login_from_env(driver))
        username.send_keys.assert_called_once_with("test@example.invalid")
        self.assertEqual(password.send_keys.call_args_list[0].args, ("test-only-password",))
        self.assertEqual(password.send_keys.call_count, 2)  # password and Enter

    def test_helper_keeps_manual_login_available_without_credentials(self):
        from scripts.okru_login import fill_login_from_env
        driver = MagicMock()
        with patch.dict(os.environ, {"OKRU_EMAIL": "", "OKRU_PASSWORD": ""}):
            self.assertFalse(fill_login_from_env(driver))
        driver.find_elements.assert_not_called()

    def test_only_local_windows_can_launch(self):
        with patch.object(ok_login.sys, "platform", "win32"):
            self.assertTrue(ok_login.local_login_available("127.0.0.1"))
            self.assertFalse(ok_login.local_login_available("192.168.1.3"))
        with patch.object(ok_login.sys, "platform", "linux"):
            self.assertFalse(ok_login.local_login_available("127.0.0.1"))

    def test_helper_receives_no_credentials_and_does_not_launch_twice(self):
        with patch.object(ok_login, "_process", None), patch.object(ok_login.subprocess, "Popen") as launch:
            launch.return_value.poll.return_value = None
            self.assertEqual(ok_login.start_login("chrome"), {"state": "running"})
            ok_login.start_login("login")
            launch.assert_called_once()
            self.assertEqual(launch.call_args.args[0][-1], "--from-browser")
            self.assertEqual(len(launch.call_args.args[0]), 3)


if __name__ == "__main__":
    unittest.main()
