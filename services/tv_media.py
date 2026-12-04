"""Public, cookie-free playback resolution for the TV client; never proxies video bytes."""
from urllib.parse import urlsplit

import yt_dlp

from services.ok_session import OkRuError


def _safe_media_url(value):
    try:
        url = urlsplit(value or "")
        host = (url.hostname or "").lower()
        return (url.scheme == "https" and not url.username and not url.password
                and url.port in (None, 443) and any(
                    host == domain or host.endswith("." + domain)
                    for domain in ("ok.ru", "okcdn.ru", "mycdn.me", "cdn-vk.ru", "vkcdn.ru", "vkuser.net")))
    except (ValueError, TypeError):
        return False


def resolve_playback(video_id, user_agent=""):
    options = {"quiet": True, "no_warnings": True, "skip_download": True,
               "noplaylist": True, "socket_timeout": 12, "retries": 1,
               "extractor_retries": 1, "cachedir": False}
    # OK signs media for the requesting browser family. A desktop user agent
    # produces links that the webOS browser cannot use (the CDN returns 400).
    if isinstance(user_agent, str) and 0 < len(user_agent) <= 1024 and not any(c in user_agent for c in "\r\n"):
        options["http_headers"] = {"User-Agent": user_agent}
    try:
        with yt_dlp.YoutubeDL(options) as extractor:
            # The normal /video page serves different markup to Smart TVs;
            # /videoembed retains the public player metadata for those agents.
            info = extractor.extract_info(f"https://ok.ru/videoembed/{video_id}", download=False)
    except Exception as exc:
        # Provider exceptions may include temporary signed URLs. Never return them as messages.
        raise OkRuError("tv_playback_unavailable", "Não foi possível preparar este vídeo. Tente o player do OK.ru.", 502) from exc
    if not isinstance(info, dict):
        raise OkRuError("tv_playback_unavailable", "Este vídeo não está disponível para reprodução direta.", 502)
    direct, hls, seen_urls = {}, {}, set()
    quality_names = {"mobile": (144, "Móvel"), "lowest": (240, "Baixa"),
                     "low": (360, "SD baixa"), "sd": (480, "SD"),
                     "hd": (720, "HD"), "full": (1080, "Full HD"),
                     "quad": (1440, "2K"), "ultra": (2160, "4K")}
    for fmt in info.get("formats") or []:
        if not isinstance(fmt, dict) or not _safe_media_url(fmt.get("url")) or fmt["url"] in seen_urls:
            continue
        protocol = str(fmt.get("protocol", ""))
        manifest = "m3u8" in protocol or fmt.get("ext") == "m3u8"
        # A complete MP4 is playable by both the notebook and the TV. Never select silent tracks.
        if (fmt.get("vcodec") == "none" or fmt.get("acodec") == "none"
                or (not manifest and fmt.get("ext") != "mp4")
                or (not manifest and ("dash" in protocol or "m3u8" in protocol))):
            continue
        height = fmt.get("height")
        height = int(height) if isinstance(height, (int, float)) and height > 0 else 0
        format_id = str(fmt.get("format_id") or "")
        rank, name = quality_names.get(format_id, (0, "Automática"))
        # Most OK MP4 variants have a quality name but no dimensions. Keep
        # those variants distinct instead of collapsing them all into height 0.
        key = (height, "" if height else format_id or fmt["url"])
        store = hls if manifest else direct
        if key not in store:
            seen_urls.add(fmt["url"])
            store[key] = {"url": fmt["url"], "height": height, "quality": height or rank,
                             "label": (f"{height}p" if height else name) + (" · HLS" if manifest else " · MP4"),
                             "type": "application/vnd.apple.mpegurl" if manifest else "video/mp4",
                             "nativeHls": manifest}
    sources = sorted(direct.values(), key=lambda source: source["quality"], reverse=True)
    sources += sorted(hls.values(), key=lambda source: source["quality"], reverse=True)
    return {"sources": sources, "embedUrl": f"https://ok.ru/videoembed/{video_id}"}
