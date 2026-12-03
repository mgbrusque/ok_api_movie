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
                    for domain in ("ok.ru", "okcdn.ru", "mycdn.me", "cdn-vk.ru", "vkcdn.ru")))
    except (ValueError, TypeError):
        return False


def resolve_playback(video_id):
    options = {"quiet": True, "no_warnings": True, "skip_download": True,
               "noplaylist": True, "socket_timeout": 12, "retries": 1,
               "extractor_retries": 1, "cachedir": False}
    try:
        with yt_dlp.YoutubeDL(options) as extractor:
            info = extractor.extract_info(f"https://ok.ru/video/{video_id}", download=False)
    except Exception as exc:
        # Provider exceptions may include temporary signed URLs. Never return them as messages.
        raise OkRuError("tv_playback_unavailable", "Não foi possível preparar este vídeo. Tente o player do OK.ru.", 502) from exc
    if not isinstance(info, dict):
        raise OkRuError("tv_playback_unavailable", "Este vídeo não está disponível para reprodução direta.", 502)
    direct, hls = {}, {}
    for fmt in info.get("formats") or []:
        if not isinstance(fmt, dict) or not _safe_media_url(fmt.get("url")):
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
        store = hls if manifest else direct
        if height not in store:
            store[height] = {"url": fmt["url"], "height": height,
                             "label": (f"{height}p" if height else "Automática") + (" · HLS" if manifest else ""),
                             "type": "application/vnd.apple.mpegurl" if manifest else "video/mp4",
                             "nativeHls": manifest}
    sources = [direct[key] for key in sorted(direct, reverse=True)] + [hls[key] for key in sorted(hls, reverse=True)]
    return {"sources": sources, "embedUrl": f"https://ok.ru/videoembed/{video_id}"}
