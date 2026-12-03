"""Signed, expiring URLs for content assets."""

from __future__ import annotations

import hashlib
import hmac
import time
from pathlib import Path
from urllib.parse import quote

from fastapi import Request

ASSET_PREFIX = "assets/"
MEDIA_PREFIX = "media/"


def normalize_asset_path(path: str) -> str:
    path = path.replace("\\", "/").lstrip("/")
    if path.startswith(ASSET_PREFIX):
        path = path[len(ASSET_PREFIX) :]
    return path


def _signature(secret: str, path: str, expires: int) -> str:
    message = f"{path}|{expires}".encode("utf-8")
    return hmac.new(secret.encode("utf-8"), message, hashlib.sha256).hexdigest()


def sign_asset_url(path: str, base_url: str, secret: str, ttl_seconds: int) -> str:
    path = normalize_asset_path(path)
    expires = int(time.time()) + max(60, ttl_seconds)
    signature = _signature(secret, path, expires)
    base = (base_url or "/assets").rstrip("/")
    return f"{base}/{quote(path, safe='/')}?exp={expires}&sig={signature}"


def normalize_media_path(path: str) -> str:
    path = path.replace("\\", "/").lstrip("/")
    if path.startswith(MEDIA_PREFIX):
        path = path[len(MEDIA_PREFIX) :]
    return path


def public_media_url(
    path: str,
    *,
    signing_required: bool,
    secret: str,
    ttl_seconds: int,
    base_url: str = "/media",
) -> str:
    rel = normalize_media_path(path)
    base = (base_url or "/media").rstrip("/")
    if not signing_required:
        return f"{base}/{quote(rel, safe='/')}"
    expires = int(time.time()) + max(60, ttl_seconds)
    signature = _signature(secret, f"{MEDIA_PREFIX}{rel}", expires)
    return (
        f"{base}/{quote(rel, safe='/')}"
        f"?exp={expires}&sig={signature}"
    )


def public_asset_url(
    path: str,
    *,
    base_url: str,
    signing_required: bool,
    secret: str,
    ttl_seconds: int,
) -> str:
    """Build the URL a browser should use for a content asset.

    Local/same-origin deployments sign ``/assets/...`` URLs; CDN deployments
    use the CDN base directly. Uploaded admin media uses the separate
    signed ``/media/...`` route and is never written into a Release.
    """
    normalized = normalize_asset_path(path)
    if normalized.startswith(MEDIA_PREFIX):
        return public_media_url(
            normalized,
            signing_required=signing_required,
            secret=secret,
            ttl_seconds=ttl_seconds,
        )
    base = (base_url or "/assets").rstrip("/")
    if base in ("", "/assets") and signing_required:
        return sign_asset_url(normalized, "/assets", secret, ttl_seconds)
    return f"{base}/{normalized.lstrip('/')}"


def verify_asset_request(request: Request, path: str, secret: str) -> bool:
    expires_raw = request.query_params.get("exp", "")
    signature = request.query_params.get("sig", "")
    try:
        expires = int(expires_raw)
    except ValueError:
        return False
    if expires < int(time.time()):
        return False
    expected = _signature(secret, normalize_asset_path(path), expires)
    return hmac.compare_digest(expected, signature)


def verify_media_request(request: Request, path: str, secret: str) -> bool:
    expires_raw = request.query_params.get("exp", "")
    signature = request.query_params.get("sig", "")
    try:
        expires = int(expires_raw)
    except ValueError:
        return False
    if expires < int(time.time()):
        return False
    expected = _signature(
        secret, f"{MEDIA_PREFIX}{normalize_media_path(path)}", expires
    )
    return hmac.compare_digest(expected, signature)


def _resolve_under(root_path: Path, relative: str) -> Path | None:
    root = root_path.resolve()
    target = (root / relative).resolve()
    if root != target and root not in target.parents:
        return None
    if not target.is_file():
        return None
    return target


def resolve_asset_file(assets_root: Path, path: str) -> Path | None:
    return _resolve_under(assets_root, normalize_asset_path(path))


def resolve_media_file(media_root: Path, path: str) -> Path | None:
    return _resolve_under(media_root, normalize_media_path(path))
