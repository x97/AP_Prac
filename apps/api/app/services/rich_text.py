from __future__ import annotations

import html as html_lib
import re

import nh3

from app.core.assets import public_media_url
from app.core.config import get_settings

ALLOWED_TAGS = {
    "p",
    "br",
    "strong",
    "b",
    "em",
    "i",
    "u",
    "s",
    "h1",
    "h2",
    "h3",
    "h4",
    "ul",
    "ol",
    "li",
    "blockquote",
    "a",
    "img",
    "code",
    "pre",
}
ALIGNED_TAGS = {"p", "h1", "h2", "h3", "h4"}
ALLOWED_ATTRIBUTES = {
    "a": {"href", "title", "target", "rel"},
    "img": {"src", "alt", "title", "width", "height", "data-float"},
    **{tag: {"data-align"} for tag in ALIGNED_TAGS},
}
MEDIA_SRC_RE = re.compile(
    r'(src=["\'])(/media/[^"\']*?)(?:\?[^"\']*)?(["\'])',
    re.IGNORECASE,
)
IMG_TAG_RE = re.compile(r"<img\b[^>]*>", re.IGNORECASE)
IMG_SRC_RE = re.compile(r'src=["\']([^"\']+)["\']', re.IGNORECASE)
TAG_RE = re.compile(r"<[^>]+>")


def _drop_external_images(html: str) -> str:
    def repl(match: re.Match[str]) -> str:
        src = IMG_SRC_RE.search(match.group(0))
        if src is None:
            return ""
        value = src.group(1).strip()
        if value.startswith("/media/"):
            return match.group(0)
        return ""

    return IMG_TAG_RE.sub(repl, html)


def normalize_media_html(html: str) -> str:
    def repl(match: re.Match[str]) -> str:
        return f"{match.group(1)}{match.group(2)}{match.group(3)}"

    return MEDIA_SRC_RE.sub(repl, html)


def _has_visible_content(html: str) -> bool:
    if IMG_TAG_RE.search(html):
        return True
    text = html_lib.unescape(TAG_RE.sub(" ", html))
    return bool(text.replace("\xa0", " ").strip())


def sanitize_homework_note(html: str) -> str:
    cleaned = nh3.clean(
        html or "",
        tags=ALLOWED_TAGS,
        attributes=ALLOWED_ATTRIBUTES,
        url_schemes={"http", "https", "mailto"},
        link_rel=None,
    )
    cleaned = _drop_external_images(cleaned)
    cleaned = (
        normalize_media_html(cleaned)
        .replace("&nbsp;", "")
        .replace("\u00a0", "")
        .replace("\u200a", "")
        .replace("\u200b", "")
    )
    return cleaned if _has_visible_content(cleaned) else ""


def sign_media_html(html: str) -> str:
    if not html:
        return ""
    settings = get_settings()

    def repl(match: re.Match[str]) -> str:
        path = match.group(2)
        url = public_media_url(
            path,
            signing_required=settings.asset_signing_required,
            secret=settings.resolved_asset_signing_key,
            ttl_seconds=settings.asset_url_ttl_seconds,
        )
        return f"{match.group(1)}{url}{match.group(3)}"

    return MEDIA_SRC_RE.sub(repl, html)


def html_preview(html: str, limit: int = 120) -> str:
    text = TAG_RE.sub(" ", html or "")
    text = html_lib.unescape(text)
    text = " ".join(text.split())
    return text[:limit]
