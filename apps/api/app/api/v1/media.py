from __future__ import annotations

from fastapi import APIRouter, Request
from fastapi.responses import FileResponse, JSONResponse

from app.core.assets import resolve_media_file, verify_media_request
from app.core.config import get_settings

router = APIRouter(tags=["media"])


@router.get("/media/{path:path}")
def uploaded_media(path: str, request: Request):
    settings = get_settings()
    if settings.asset_signing_required and not verify_media_request(
        request, path, settings.resolved_asset_signing_key
    ):
        return JSONResponse(
            status_code=403,
            content={"code": "MEDIA_SIGNATURE_INVALID", "message": "资源链接无效或已过期"},
        )
    target = resolve_media_file(settings.resolved_media_root, path)
    if target is None:
        return JSONResponse(
            status_code=404,
            content={"code": "MEDIA_NOT_FOUND", "message": "资源不存在"},
        )
    return FileResponse(
        target,
        headers={"Cache-Control": "private, max-age=600"},
    )
