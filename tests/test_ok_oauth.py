import hashlib
import os
import time
import unittest
from unittest.mock import Mock, patch
from urllib.parse import parse_qs, urlencode, urlsplit

import requests

import app as app_module
from services import ok_oauth

ORIGIN = "https://miseriaflix.vercel.app"
SETTINGS = {
    "VERCEL": "1", "OKRU_ENABLE_LOCAL_TOOLS": "1",  # Vercel always overrides legacy tools.
    "OKRU_OAUTH_CLIENT_ID": "123456", "OKRU_OAUTH_CLIENT_SECRET": "test-application-secret",
    "OKRU_OAUTH_APPLICATION_KEY": "test-public-key",
    "OKRU_OAUTH_REDIRECT_URI": ORIGIN + "/auth/okru/callback",
    "FLASK_SECRET_KEY": "test-only-stable-session-key-with-entropy",
}


def response(data, status=200):
    result = Mock()
    result.status_code = status
    result.json.return_value = data
    return result


class OAuthWebTest(unittest.TestCase):
    def setUp(self):
        self.env = patch.dict(os.environ, SETTINGS)
        self.env.start()
        self.addCleanup(self.env.stop)
        self.old_secret = app_module.app.config["SECRET_KEY"]
        self.old_secure = app_module.app.config["SESSION_COOKIE_SECURE"]
        app_module.app.config.update(TESTING=True, SECRET_KEY=SETTINGS["FLASK_SECRET_KEY"], SESSION_COOKIE_SECURE=True)
        self.addCleanup(lambda: app_module.app.config.update(SECRET_KEY=self.old_secret, SESSION_COOKIE_SECURE=self.old_secure))
        self.client = app_module.app.test_client()

    def get(self, path, client=None, **kwargs):
        return (client or self.client).get(path, base_url=ORIGIN, **kwargs)

    def post(self, path, client=None, **kwargs):
        return (client or self.client).post(path, base_url=ORIGIN, **kwargs)

    def csrf(self, client=None):
        return self.get("/auth/status", client).json["csrf_token"]

    def begin(self, client=None):
        result = self.post("/auth/okru/start", client, headers={"X-CSRF-Token": self.csrf(client)})
        self.assertEqual(result.status_code, 200)
        return parse_qs(urlsplit(result.json["authorization_url"]).query)["state"][0]

    def finish(self, state, uid="456", expires=3600, refresh=True):
        token = {"access_token": "test-access-secret", "expires_in": expires}
        if refresh:
            token["refresh_token"] = "test-refresh-secret"
        with patch.object(ok_oauth.requests, "post", side_effect=[response(token), response({"uid": uid, "name": "Conta de teste"})]) as provider:
            result = self.get("/auth/okru/callback?" + urlencode({"state": state, "code": "one-time-code"}))
        self.assertEqual(result.status_code, 303)
        self.assertEqual(result.location, "/?okru_login=success")
        return provider

    def test_begin_requires_csrf_but_not_admin_login(self):
        self.assertEqual(self.post("/auth/okru/start").status_code, 403)
        state = self.begin()
        self.assertGreaterEqual(len(state), 32)
        self.assertFalse(self.get("/auth/status").json["authenticated"])

    def test_authorization_url_contains_official_endpoint_and_registered_callback(self):
        result = self.post("/auth/okru/start", headers={"X-CSRF-Token": self.csrf()})
        url = urlsplit(result.json["authorization_url"])
        self.assertEqual(url.scheme + "://" + url.netloc + url.path, ok_oauth.AUTHORIZE_URL)
        args = parse_qs(url.query)
        self.assertEqual(args["redirect_uri"], [SETTINGS["OKRU_OAUTH_REDIRECT_URI"]])
        self.assertEqual(args["response_type"], ["code"])
        self.assertEqual(args["scope"], ["VALUABLE_ACCESS"])
        self.assertNotIn("client_secret", args)

    def test_unconfigured_login_does_not_make_provider_requests(self):
        with patch.dict(os.environ, {"OKRU_OAUTH_CLIENT_ID": ""}), patch.object(ok_oauth.requests, "post") as provider:
            status = self.get("/auth/okru/status").json
            self.assertFalse(status["configured"])
            result = self.post("/auth/okru/start", headers={"X-CSRF-Token": self.csrf()})
            self.assertEqual(result.status_code, 503)
        provider.assert_not_called()

    def test_requires_stable_secret_and_https_callback(self):
        for values in [{"FLASK_SECRET_KEY": ""}, {"OKRU_OAUTH_REDIRECT_URI": "http://miseriaflix.vercel.app/auth/okru/callback"},
                       {"OKRU_OAUTH_REDIRECT_URI": ORIGIN + "/wrong"}]:
            with self.subTest(values=list(values)), patch.dict(os.environ, values):
                self.assertFalse(self.get("/auth/okru/status").json["configured"])

    def test_preview_origin_cannot_start_production_callback(self):
        result = self.client.get("/auth/okru/status", base_url="https://other-preview.vercel.app")
        self.assertEqual(result.json["code"], "okru_oauth_wrong_origin")

    def test_vercel_forwarded_https_is_respected_without_trusting_other_hosts(self):
        result = self.client.get("/auth/okru/status", base_url="http://miseriaflix.vercel.app",
                                 headers={"X-Forwarded-Proto": "https"})
        self.assertTrue(result.json["configured"])
        other = self.client.get("/auth/okru/status", base_url="http://other.vercel.app",
                                headers={"X-Forwarded-Proto": "https"})
        self.assertFalse(other.json["configured"])

    def test_unknown_state_is_rejected_without_exchanging_code(self):
        self.begin()
        with patch.object(ok_oauth.requests, "post") as provider:
            for state in ["wrong", "", "😊"]:
                result = self.get("/auth/okru/callback?" + urlencode({"state": state, "code": "secret"}))
                self.assertEqual(result.location, "/?okru_login=expired")
        provider.assert_not_called()

    def test_expired_state_is_rejected(self):
        state = self.begin()
        with patch.object(ok_oauth.time, "time", return_value=time.time() + ok_oauth.STATE_TTL + 5), patch.object(ok_oauth.requests, "post") as provider:
            self.assertEqual(self.get("/auth/okru/callback?state=" + state + "&code=x").location, "/?okru_login=expired")
        provider.assert_not_called()

    def test_callback_cannot_use_another_browser_state(self):
        state = self.begin()
        other = app_module.app.test_client()
        with patch.object(ok_oauth.requests, "post") as provider:
            self.assertEqual(self.get("/auth/okru/callback?state=" + state + "&code=x", other).location, "/?okru_login=expired")
        provider.assert_not_called()

    def test_callback_is_single_use(self):
        state = self.begin()
        self.finish(state)
        with patch.object(ok_oauth.requests, "post") as provider:
            self.assertEqual(self.get("/auth/okru/callback?state=" + state + "&code=x").location, "/?okru_login=expired")
        provider.assert_not_called()

    def test_provider_denial_is_handled_without_overwriting_account(self):
        state = self.begin()
        with patch.object(ok_oauth.requests, "post") as provider:
            result = self.get("/auth/okru/callback?state=" + state + "&error=access_denied")
        self.assertEqual(result.location, "/?okru_login=cancelled")
        provider.assert_not_called()

    def test_fragment_denial_has_a_dedicated_callback_page(self):
        result = self.get("/auth/okru/callback")
        self.assertIn("okru_callback.js", result.text)
        self.assertEqual(result.headers["Referrer-Policy"], "no-referrer")

    def test_tokens_are_encrypted_and_never_exposed_by_status(self):
        self.finish(self.begin())
        with self.client.session_transaction(base_url=ORIGIN) as session:
            self.assertNotIn("test-access-secret", str(dict(session)))
            self.assertNotIn("test-refresh-secret", str(dict(session)))
            self.assertIsInstance(session[ok_oauth.ACCOUNT_KEY], str)
        status = self.get("/auth/okru/status")
        self.assertTrue(status.json["connected"])
        self.assertEqual(status.json["user"]["id"], "456")
        self.assertFalse(status.json["capabilities"]["authenticatedSearch"])
        self.assertNotIn("secret", status.text)
        self.assertIn("no-store", status.headers["Cache-Control"])

    def test_official_rest_signature_and_secret_stay_in_post_body(self):
        provider = self.finish(self.begin())
        token_call, profile_call = provider.call_args_list
        self.assertEqual(token_call.args[0], ok_oauth.TOKEN_URL)
        self.assertEqual(token_call.kwargs["data"]["client_secret"], SETTINGS["OKRU_OAUTH_CLIENT_SECRET"])
        params = profile_call.kwargs["data"]
        signing_secret = hashlib.md5(("test-access-secret" + SETTINGS["OKRU_OAUTH_CLIENT_SECRET"]).encode()).hexdigest()
        expected = hashlib.md5(("application_key=test-public-keyformat=jsonmethod=users.getCurrentUser" + signing_secret).encode()).hexdigest()
        self.assertEqual(params["sig"], expected)
        self.assertFalse(profile_call.kwargs["allow_redirects"])

    def test_accounts_are_isolated_between_clients(self):
        self.finish(self.begin(), uid="111")
        other = app_module.app.test_client()
        self.assertFalse(self.get("/auth/okru/status", other).json["connected"])
        original = self.client
        self.client = other
        self.finish(self.begin(), uid="222")
        self.client = original
        self.assertEqual(self.get("/auth/okru/status").json["user"]["id"], "111")
        self.assertEqual(self.get("/auth/okru/status", other).json["user"]["id"], "222")

    def test_tampered_envelope_disconnects(self):
        self.finish(self.begin())
        with self.client.session_transaction(base_url=ORIGIN) as session:
            session[ok_oauth.ACCOUNT_KEY] = "tampered"
        self.assertFalse(self.get("/auth/okru/status").json["connected"])

    def test_rotated_application_keys_invalidate_existing_account(self):
        self.finish(self.begin())
        with patch.dict(os.environ, {"OKRU_OAUTH_CLIENT_SECRET": "rotated-test-secret"}):
            self.assertFalse(self.get("/auth/okru/status").json["connected"])

    def test_oversized_provider_tokens_are_not_written_to_a_cookie(self):
        state = self.begin()
        with patch.object(ok_oauth.requests, "post", side_effect=[
                response({"access_token": "x" * 6000, "expires_in": 3600}),
                response({"uid": "456", "name": "Conta"})]):
            result = self.get("/auth/okru/callback?state=" + state + "&code=x")
        self.assertEqual(result.location, "/?okru_login=error")
        self.assertFalse(self.get("/auth/okru/status").json["connected"])

    def test_expired_token_refreshes_without_shared_storage(self):
        self.finish(self.begin(), expires=1)
        with patch.object(ok_oauth.time, "time", return_value=time.time() + 10), patch.object(ok_oauth.requests, "post", return_value=response({"access_token": "renewed-token", "expires_in": 3600})) as provider:
            self.assertTrue(self.get("/auth/okru/status").json["connected"])
        self.assertEqual(provider.call_args.kwargs["data"]["grant_type"], "refresh_token")

    def test_expired_account_without_refresh_disconnects(self):
        self.finish(self.begin(), expires=1, refresh=False)
        with patch.object(ok_oauth.time, "time", return_value=time.time() + 10):
            self.assertFalse(self.get("/auth/okru/status").json["connected"])

    def test_provider_errors_do_not_disclose_secrets(self):
        state = self.begin()
        with patch.object(ok_oauth.requests, "post", return_value=response({"error": "access_denied", "error_description": "test-application-secret"}, 400)):
            result = self.get("/auth/okru/callback?state=" + state + "&code=x")
        self.assertEqual(result.location, "/?okru_login=error")
        self.assertNotIn("test-application-secret", result.text)

    def test_provider_timeout_is_explicit(self):
        with patch.object(ok_oauth.requests, "post", side_effect=requests.Timeout()):
            with app_module.app.test_request_context(base_url=ORIGIN):
                with self.assertRaises(ok_oauth.OkRuError) as caught:
                    ok_oauth._post_json(ok_oauth.TOKEN_URL, {})
        self.assertEqual(caught.exception.code, "okru_oauth_timeout")

    def test_disconnect_requires_csrf_and_only_affects_current_client(self):
        self.finish(self.begin())
        self.assertEqual(self.post("/auth/okru/disconnect").status_code, 403)
        self.assertEqual(self.post("/auth/okru/disconnect", headers={"X-CSRF-Token": self.csrf()}).status_code, 200)
        self.assertFalse(self.get("/auth/okru/status").json["connected"])

    def test_oauth_does_not_grant_admin_or_send_tokens_to_internal_search(self):
        self.finish(self.begin())
        self.assertEqual(self.get("/admin/formats/123").status_code, 401)
        with patch.object(app_module, "buscar_videos") as search:
            result = self.post("/buscar", data={"query": "nature", "okru_authenticated": "1"})
        self.assertEqual(result.status_code, 501)
        self.assertEqual(result.json["code"], "okru_oauth_search_unavailable")
        search.assert_not_called()

    def test_public_search_on_vercel_never_reads_global_cookies(self):
        with patch.object(app_module, "buscar_videos", return_value={"videos": [], "totalCount": 0, "nextOffset": 0, "hasMore": False}) as search:
            self.assertEqual(self.post("/buscar", data={"query": "nature"}).status_code, 200)
        self.assertFalse(search.call_args.kwargs["authenticated"])
        with app_module.app.test_request_context():
            self.assertFalse(ok_oauth.local_tools_enabled())

    def test_public_template_has_no_local_login_or_extension_controls(self):
        page = self.get("/").text
        self.assertIn("okruOauthLogin", page)
        for legacy in ["okruChromeBtn", "okruImportForm", "okruAccount\"", "okruCookiesFile"]:
            self.assertNotIn(legacy, page)


if __name__ == "__main__":
    unittest.main()
