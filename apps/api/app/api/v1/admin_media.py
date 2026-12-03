from __future__ import annotations

import io
import uuid
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, File, Form, Request, UploadFile
from PIL import Image, ImageOps
from sqlalchemy.orm import Session

from app.core.admin_deps import require_admin_roles
from app.core.assets import public_media_url
from app.core.config import get_settings
from app.core.db import get_db
from app.core.errors import AppError
from app.services import subject_catalog
from app.services.admin_auth import record_audit
from app.users.models import AdminUser

router = APIRouter(prefix="/admin", tags=["admin-media"])

WRITE_ROLES = ("super_admin", "content_editor")
MAX_BYTES = 8 * 1024 * 1024
PURPOSES = {"question_figure", "question_table", "homework_note"}
IMAGE_FORMATS = {"PNG", "JPEG", "WEBP"}
Image.MAX_IMAGE_PIXELS = 40_000_000


def _admin_subject(subject: Optional[str]) -> str:
    subject_id = (subject or "psychology").strip().lower()
    if not subject_catalog.get_subject_config(subject_id):
        raise AppError(400, "SUBJECT_INVALID", "科目分类不存在")
    return subject_id


def _normalise_image(image: Image.Image, purpose: str) -> tuple[Image.Image, str, str]:
    image = ImageOps.exif_transpose(image)
    if purpose == "homework_note":
        rgba = image.convert("RGBA")
        background = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
        image = Image.alpha_composite(background, rgba).convert("RGB")
        if image.width > 1600:
            ratio = 1600 / float(image.width)
            image = image.resize(
                (1600, max(1, int(image.height * ratio))),
                Image.Resampling.LANCZOS,
            )
        return image, "webp", "image/webp"

    if image.width > 2400 or image.height > 2400:
        image.thumbnail((2400, 2400), Image.Resampling.LANCZOS)
    if image.mode not in ("RGB", "RGBA"):
        image = image.convert("RGBA" if "A" in image.getbands() else "RGB")
    return image, "png", "image/png"


@router.post("/media")
def upload_media(
    request: Request,
    file: UploadFile = File(...),
    purpose: str = Form(...),
    subject: Optional[str] = Form(default=None),
    db: Session = Depends(get_db),
    admin: AdminUser = Depends(require_admin_roles(*WRITE_ROLES)),
):
    purpose = (purpose or "").strip()
    if purpose not in PURPOSES:
        raise AppError(400, "MEDIA_PURPOSE_INVALID", "图片用途不合法")
    subject_id = _admin_subject(subject)

    filename = file.filename or ""
    if filename and "." not in Path(filename).name:
        raise AppError(400, "MEDIA_FILE_INVALID", "请上传图片文件")
    data = file.file.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise AppError(400, "MEDIA_FILE_TOO_LARGE", "图片不能超过 8MB")
    if not data:
        raise AppError(400, "MEDIA_FILE_EMPTY", "图片为空")

    try:
        with Image.open(io.BytesIO(data)) as checker:
            if checker.format not in IMAGE_FORMATS:
                raise AppError(400, "MEDIA_FILE_TYPE", "只支持 PNG、JPG、WebP 图片")
            checker.verify()
        with Image.open(io.BytesIO(data)) as opened:
            image, extension, mime = _normalise_image(opened, purpose)
            target_dir = (
                get_settings().resolved_media_root
                / purpose
                / subject_id
            )
            target_dir.mkdir(parents=True, exist_ok=True)
            name = f"{uuid.uuid4().hex}.{extension}"
            target = target_dir / name
            save_kwargs = {"optimize": True}
            if extension == "webp":
                save_kwargs = {"quality": 85, "method": 6}
            image.save(target, **save_kwargs)
            width, height = image.size
    except AppError:
        raise
    except Exception as exc:  # noqa: BLE001
        raise AppError(400, "MEDIA_FILE_INVALID", "图片无法读取或已损坏") from exc

    path = f"media/{purpose}/{subject_id}/{name}"
    url = public_media_url(
        path,
        signing_required=get_settings().asset_signing_required,
        secret=get_settings().resolved_asset_signing_key,
        ttl_seconds=get_settings().asset_url_ttl_seconds,
    )
    record_audit(
        db,
        admin,
        "media.upload",
        target_type="media",
        target_id=path,
        detail={"purpose": purpose, "subject_id": subject_id, "bytes": target.stat().st_size},
        request=request,
    )
    db.commit()
    return {
        "path": path,
        "url": url,
        "width": width,
        "height": height,
        "mime": mime,
        "size": target.stat().st_size,
    }
