import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch, MagicMock

from app import app
from services.tv_media import resolve_playback


class TVRoutesTest(unittest.TestCase):
    def setUp(self):
        self.client = app.test_client()

    def test_tv_index_refreshes_after_same_size_build_with_fixed_mtime(self):
        with tempfile.TemporaryDirectory() as static_folder:
            folder = Path(static_folder) / "tv"
            folder.mkdir()
            index = folder / "index.html"
            index.write_text("<html>old-build</html>", encoding="utf-8")
            os.utime(index, (1540000000, 1540000000))
            with patch.object(app, "_static_folder", static_folder):
                with self.client.get("/tv") as first:
                    headers = {
                        "If-None-Match": first.headers.get("ETag", '"old-build"'),
                        "If-Modified-Since": first.headers["Last-Modified"],
                    }
                index.write_text("<html>new-build</html>", encoding="utf-8")
                os.utime(index, (1540000000, 1540000000))
                for path in ("/tv", "/tv/"):
                    with self.client.get(path, headers=headers) as response:
                        self.assertEqual(response.status_code, 200)
                        self.assertIn(b"new-build", response.data)
                        self.assertEqual(response.headers["Cache-Control"], "no-store")
                        self.assertNotIn("ETag", response.headers)

    def test_tv_search_always_uses_public_api(self):
        result = {"videos": [], "totalCount": 0, "nextOffset": 20, "hasMore": False}
        with patch("services.tv_routes.buscar_videos", return_value=result) as search:
            response = self.client.post("/api/tv/search", json={"query": " nature ", "offset": 20,
                "duration": "LONG", "fonte": "BD", "okru_authenticated": "1"})
        self.assertEqual(response.status_code, 200)
        search.assert_called_once_with("nature", 20, "LONG", "", authenticated=False)
        self.assertEqual(response.json, result)
        self.assertIn("no-store", response.headers["Cache-Control"])

    def test_invalid_tv_queries_never_call_provider(self):
        bad = [None, [], {}, {"query": " "}, {"query": 123}, {"query": "x" * 501},
               {"query": "x", "offset": True}, {"query": "x", "offset": -1},
               {"query": "x", "offset": "20"}, {"query": "x", "offset": 100001},
               {"query": "x", "duration": []}, {"query": "x", "duration": "HD"}]
        with patch("services.tv_routes.buscar_videos") as search:
            for payload in bad:
                self.assertEqual(self.client.post("/api/tv/search", json=payload).status_code, 400, payload)
            search.assert_not_called()

    def test_playback_rejects_non_numeric_ids_before_extraction(self):
        with patch("services.tv_routes.resolve_playback") as resolver:
            for value in ("https:evil", "abc", "123456789012345678901"):
                self.assertEqual(self.client.get("/api/tv/playback/" + value).status_code, 400)
            resolver.assert_not_called()

    def test_playback_response_is_private(self):
        with patch("services.tv_routes.resolve_playback", return_value={"sources": []}):
            response = self.client.get("/api/tv/playback/123")
        self.assertEqual(response.status_code, 200)
        self.assertIn("no-store", response.headers["Cache-Control"])

    def test_playback_uses_the_browser_identity_without_account_cookies(self):
        agent = "Mozilla/5.0 (Web0S; Linux/SmartTV) Chrome/68.0.3440.106"
        with patch("services.tv_routes.resolve_playback", return_value={"sources": []}) as resolver:
            response = self.client.get("/api/tv/playback/123", headers={"User-Agent": agent})
        self.assertEqual(response.status_code, 200)
        resolver.assert_called_once_with("123", user_agent=agent)

    def test_details_reuse_tmdb_without_database_or_second_provider(self):
        info = {"titulo": "Filme", "sinopse": "História", "imagem": "//image.tmdb.org/poster.jpg",
                "nota": "8.1", "generos": "Animação", "id_imdb": "tt123"}
        with patch("services.tv_routes.buscar_info_tmdb", return_value=info) as tmdb, \
                patch("services.tv_routes.buscar_info_imdb_fallback") as imdb, \
                patch("app.get_conn") as db:
            response = self.client.post("/api/tv/details", json={"title": " Filme (2008) "})
        self.assertEqual(response.status_code, 200)
        tmdb.assert_called_once_with("Filme (2008)", "pt-BR")
        imdb.assert_not_called()
        db.assert_not_called()
        self.assertEqual(response.json["provider"], "TMDB")
        self.assertEqual(response.json["imagem"], "https://image.tmdb.org/poster.jpg")
        self.assertEqual(response.json["nota"], "8.1")
        self.assertIn("no-store", response.headers["Cache-Control"])

    def test_details_fallback_and_missing_metadata_leave_video_usable(self):
        with patch("services.tv_routes.buscar_info_tmdb", return_value=None), \
                patch("services.tv_routes.buscar_info_imdb_fallback", return_value={"titulo": "Filme", "nota": "7"}):
            response = self.client.post("/api/tv/details", json={"title": "Filme"})
        self.assertEqual(response.json["provider"], "IMDb")
        with patch("services.tv_routes.buscar_info_tmdb", side_effect=RuntimeError("unavailable")), \
                patch("services.tv_routes.buscar_info_imdb_fallback", return_value=None):
            response = self.client.post("/api/tv/details", json={"title": "Vídeo caseiro"})
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json["empty"])
        self.assertEqual(response.json["titulo"], "Vídeo caseiro")

    def test_invalid_details_never_call_provider(self):
        with patch("services.tv_routes.buscar_info_tmdb") as tmdb, \
                patch("services.tv_routes.buscar_info_imdb_fallback") as imdb:
            for payload in (None, [], {}, {"title": 12}, {"title": " "}, {"title": "x" * 501}):
                self.assertEqual(self.client.post("/api/tv/details", json=payload).status_code, 400)
        tmdb.assert_not_called()
        imdb.assert_not_called()


class TVPlaybackTest(unittest.TestCase):
    def resolve(self, formats, user_agent=""):
        context = MagicMock()
        context.__enter__.return_value.extract_info.return_value = {"formats": formats}
        with patch("services.tv_media.yt_dlp.YoutubeDL", return_value=context) as factory:
            result = resolve_playback("123", user_agent=user_agent)
        options = factory.call_args.args[0]
        self.options = options
        context.__enter__.return_value.extract_info.assert_called_once_with(
            "https://ok.ru/videoembed/123", download=False)
        self.assertNotIn("cookiefile", options)
        self.assertNotIn("cookiesfrombrowser", options)
        return result

    def test_smart_tv_user_agent_is_preserved_for_signed_media(self):
        agent = "Mozilla/5.0 (Web0S; Linux/SmartTV) Chrome/68.0.3440.106"
        self.resolve([], user_agent=agent)
        self.assertEqual(self.options["http_headers"], {"User-Agent": agent})
        self.resolve([], user_agent="invalid\r\nCookie: private")
        self.assertNotIn("http_headers", self.options)

    def test_named_mp4_qualities_without_dimensions_are_not_lost(self):
        result = self.resolve([
            {"url": f"https://ok6-30.vkuser.net/{name}.mp4", "ext": "mp4", "format_id": name}
            for name in ("mobile", "hd", "full")
        ] + [{"url": "https://video.okcdn.ru/full.m3u8", "ext": "mp4",
              "protocol": "m3u8_native", "height": 1040}])
        sources = result["sources"]
        self.assertEqual(len(sources), 4)
        self.assertEqual([source["label"] for source in sources[:3]],
                         ["Full HD · MP4", "HD · MP4", "Móvel · MP4"])
        self.assertEqual([source["height"] for source in sources[:3]], [0, 0, 0])
        self.assertTrue(sources[-1]["nativeHls"])

    def test_new_cdn_domain_does_not_allow_lookalike_hosts(self):
        result = self.resolve([
            {"url": url, "ext": "mp4", "format_id": str(i)}
            for i, url in enumerate(("https://ok6-30.vkuser.net/video.mp4",
                                     "https://vkuser.net.evil.example/video.mp4",
                                     "https://evilvkuser.net/video.mp4"))
        ])
        self.assertEqual(len(result["sources"]), 1)

    def test_only_complete_https_provider_formats_are_returned(self):
        def video(url, **kwargs):
            return {"url": url, "ext": "mp4", "height": 720, "vcodec": "h264", "acodec": "aac", **kwargs}
        result = self.resolve([
            video("https://video.mycdn.me/movie.mp4"),
            video("https://video.mycdn.me/silent.mp4", acodec="none"),
            video("https://video.mycdn.me/audio.mp4", vcodec="none"),
            video("http://video.mycdn.me/insecure.mp4"),
            video("https://mycdn.me.evil.example/movie.mp4"),
            video("https://user:password@video.mycdn.me/movie.mp4"),
            video("https://video.mycdn.me/movie.m3u8", protocol="m3u8_native", height=1080),
        ])
        self.assertEqual(len(result["sources"]), 2)
        self.assertEqual(result["sources"][0]["type"], "video/mp4")
        self.assertTrue(result["sources"][1]["nativeHls"])
        self.assertEqual(result["embedUrl"], "https://ok.ru/videoembed/123")

    def test_unsupported_sources_leave_official_embed_available(self):
        self.assertEqual(self.resolve([]), {"sources": [], "embedUrl": "https://ok.ru/videoembed/123"})


if __name__ == "__main__":
    unittest.main()
