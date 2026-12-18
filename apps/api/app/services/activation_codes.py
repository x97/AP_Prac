"""Activation code generation, redemption, and entitlement stacking."""

from __future__ import annotations

import base64
import hashlib
import os
import secrets
from datetime import date, datetime, time, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import AppError
from app.core.time import as_utc, utcnow
from app.services.entitlements import enabled_subject_ids
from app.users.models import (
    ActivationCode,
    ActivationCodeBatch,
    ActivationCodeBatchTarget,
    ActivationCodeRedemption,
    User,
    UserEntitlement,
    UserScopeEntitlement,
)

CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
CODE_PREFIX = "AP"
CODE_BODY_LENGTH = 12
SHANGHAI = ZoneInfo("Asia/Shanghai")
CODE_KDF_INFO = b"activation-code-encryption-v1"
PERMANENT_EXPIRES_AT = datetime(9999, 12, 31, 23, 59, 59, tzinfo=timezone.utc)


def normalize_code(value: str) -> str:
    return "".join(ch for ch in (value or "").upper() if ch.isalnum())


def format_code(normalized: str) -> str:
    body = normalized
    if body.startswith(CODE_PREFIX):
        body = body[len(CODE_PREFIX) :]
    groups = [body[i : i + 4] for i in range(0, len(body), 4)]
    return f"{CODE_PREFIX}-" + "-".join(groups)


def _new_code() -> str:
    body = "".join(secrets.choice(CODE_ALPHABET) for _ in range(CODE_BODY_LENGTH))
    return CODE_PREFIX + body


def _hash_code(normalized: str) -> str:
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()


def _code_key() -> bytes:
    settings = get_settings()
    return HKDF(
        algorithm=hashes.SHA256(),
        length=32,
        salt=b"activation-code-store",
        info=CODE_KDF_INFO,
    ).derive(settings.secret_key.encode("utf-8"))


def _encrypt_code(normalized: str) -> str:
    nonce = os.urandom(12)
    ciphertext = AESGCM(_code_key()).encrypt(nonce, normalized.encode("utf-8"), None)
    return base64.b64encode(nonce + ciphertext).decode("ascii")


def _decrypt_code(value: str) -> str:
    raw = base64.b64decode(value, validate=True)
    return AESGCM(_code_key()).decrypt(raw[:12], raw[12:], None).decode("utf-8")


def _end_of_day(value: date) -> datetime:
    local = datetime.combine(value, time(23, 59, 59), tzinfo=SHANGHAI)
    return local.astimezone(timezone.utc)


def _iso(value: datetime | None) -> str | None:
    return as_utc(value).isoformat() if value else None


def _batch_subjects(scope_type: str, subject_id: str | None) -> list[str]:
    if scope_type == "all":
        subjects = enabled_subject_ids()
        if not subjects:
            raise AppError(400, "NO_SUBJECTS", "没有已启用的科目")
        return subjects
    if not subject_id or subject_id not in enabled_subject_ids():
        raise AppError(400, "SUBJECT_INVALID", "科目不存在或未启用")
    return [subject_id]


def _validate_targets(
    store,
    scope_type: str,
    subject_id: str,
    target_ids: list[str] | None,
) -> list[str]:
    cleaned: list[str] = []
    seen: set[str] = set()
    for raw in target_ids or []:
        value = str(raw or "").strip()
        if not value or value in seen:
            continue
        seen.add(value)
        cleaned.append(value)
    if not cleaned:
        raise AppError(400, "CODE_TARGET_REQUIRED", "请选择要激活的试卷或单元")
    if len(cleaned) > 100:
        raise AppError(400, "CODE_TARGET_INVALID", "单个批次最多选择 100 个目标")
    if store is None:
        raise AppError(503, "CONTENT_NOT_READY", "内容库未就绪")
    if str(getattr(store, "subject_id", subject_id)) != subject_id:
        raise AppError(400, "SUBJECT_INVALID", "科目不存在或未启用")
    if scope_type == "paper":
        allowed = {str(item.get("paper_id")) for item in store.list_papers()}
        missing = [item for item in cleaned if item not in allowed]
        label = "试卷"
    elif scope_type == "unit":
        allowed = {str(item.get("unit_id")) for item in store.list_groups()}
        missing = [item for item in cleaned if item not in allowed]
        label = "单元"
    else:
        raise AppError(400, "CODE_SCOPE_INVALID", "激活范围不正确")
    if missing:
        raise AppError(
            400,
            "CODE_TARGET_INVALID",
            f"{label}不存在或不在可激活范围：{', '.join(missing)}",
        )
    return cleaned


def batch_target_ids(db: Session, batch_id: str) -> list[str]:
    return list(
        db.scalars(
            select(ActivationCodeBatchTarget.target_id)
            .where(ActivationCodeBatchTarget.batch_id == batch_id)
            .order_by(ActivationCodeBatchTarget.target_id)
        )
    )


def create_batch(
    db: Session,
    *,
    admin_id: str | None,
    scope_type: str,
    subject_id: str | None,
    duration_days: int | None,
    expires_on: date | None,
    count: int,
    note: str | None,
    permanent: bool = False,
    target_ids: list[str] | None = None,
    store=None,
) -> tuple[ActivationCodeBatch, list[str]]:
    if count < 1 or count > 500:
        raise AppError(400, "CODE_COUNT_INVALID", "单批数量必须在 1 到 500 之间")
    term_count = int(bool(permanent)) + int(duration_days is not None) + int(expires_on is not None)
    if term_count != 1:
        raise AppError(400, "CODE_TERM_INVALID", "有效时长、指定日期和永久有效必须三选一")
    if duration_days is not None and not (1 <= duration_days <= 3650):
        raise AppError(400, "CODE_TERM_INVALID", "有效时长必须在 1 到 3650 天之间")
    if expires_on is not None and expires_on < date.today():
        raise AppError(400, "CODE_DATE_INVALID", "指定日期不能早于今天")

    subject_ids = _batch_subjects(scope_type, subject_id)
    targets: list[str] = []
    if scope_type in ("paper", "unit"):
        targets = _validate_targets(store, scope_type, subject_ids[0], target_ids)
    elif target_ids:
        raise AppError(400, "CODE_TARGET_INVALID", "该激活范围不能指定试卷或单元")

    batch = ActivationCodeBatch(
        scope_type=scope_type,
        subject_ids=subject_ids,
        duration_days=duration_days,
        expires_on=expires_on,
        count=count,
        note=note,
        status="active",
        created_by=admin_id,
    )
    db.add(batch)
    db.flush()
    for target_id in targets:
        db.add(
            ActivationCodeBatchTarget(
                batch_id=batch.id,
                target_type=scope_type,
                target_id=target_id,
            )
        )

    raw_codes: list[str] = []
    seen: set[str] = set()
    while len(raw_codes) < count:
        normalized = _new_code()
        code_hash = _hash_code(normalized)
        if code_hash in seen or db.scalar(
            select(ActivationCode.id).where(ActivationCode.code_hash == code_hash)
        ):
            continue
        seen.add(code_hash)
        raw_codes.append(format_code(normalized))
        db.add(
            ActivationCode(
                batch_id=batch.id,
                code_hash=code_hash,
                code_hint=normalized[-4:],
                code_ciphertext=_encrypt_code(normalized),
                max_uses=1,
                used_count=0,
                status="active",
            )
        )
    db.commit()
    db.refresh(batch)
    return batch, raw_codes


def batch_codes(db: Session, batch_id: str) -> list[ActivationCode]:
    return list(
        db.scalars(
            select(ActivationCode)
            .where(ActivationCode.batch_id == batch_id)
            .order_by(ActivationCode.created_at)
        )
    )


def batch_payload(db: Session, batch: ActivationCodeBatch) -> dict[str, Any]:
    codes = batch_codes(db, batch.id)
    used = sum(1 for code in codes if code.used_count > 0)
    voided = sum(1 for code in codes if code.status == "voided" and code.used_count == 0)
    return {
        "id": batch.id,
        "scope_type": batch.scope_type,
        "subject_ids": batch.subject_ids or [],
        "target_ids": batch_target_ids(db, batch.id),
        "permanent": batch.duration_days is None and batch.expires_on is None,
        "duration_days": batch.duration_days,
        "expires_on": batch.expires_on.isoformat() if batch.expires_on else None,
        "count": batch.count,
        "used": used,
        "voided": voided,
        "available": max(0, len(codes) - used - voided),
        "status": batch.status,
        "note": batch.note,
        "created_at": batch.created_at,
        "voided_at": batch.voided_at,
    }


def code_payload(code: ActivationCode) -> dict[str, Any]:
    return {
        "id": code.id,
        "batch_id": code.batch_id,
        "hint": f"••••-{code.code_hint}",
        "status": code.status,
        "used_count": code.used_count,
        "max_uses": code.max_uses,
        "created_at": code.created_at,
        "last_used_at": code.last_used_at,
        "voided_at": code.voided_at,
    }


def batch_download_text(db: Session, batch: ActivationCodeBatch) -> str:
    codes = batch_codes(db, batch.id)
    if batch.duration_days is None and batch.expires_on is None:
        term = "permanent"
    elif batch.expires_on:
        term = f"until {batch.expires_on.isoformat()}"
    else:
        term = f"{batch.duration_days} days"
    lines = [
        "# AP Psychology activation codes",
        f"# batch: {batch.id}",
        f"# subjects: {', '.join(batch.subject_ids or [])}",
    ]
    if batch.scope_type in ("paper", "unit"):
        kind = "papers" if batch.scope_type == "paper" else "units"
        lines.append(f"# {kind}: {', '.join(batch_target_ids(db, batch.id))}")
    lines.extend(
        [
            f"# term: {term}",
            f"# count: {len(codes)}",
            "",
        ]
    )
    lines.extend(format_code(_decrypt_code(code.code_ciphertext)) for code in codes)
    return "\n".join(lines) + "\n"


def void_code(db: Session, code: ActivationCode, admin_id: str | None) -> None:
    if code.status == "used" or code.used_count > 0:
        raise AppError(409, "CODE_ALREADY_USED", "已使用的激活码不能作废")
    if code.status == "voided":
        return
    code.status = "voided"
    code.voided_at = utcnow()
    db.commit()


def void_batch(db: Session, batch: ActivationCodeBatch, admin_id: str | None) -> None:
    if batch.status == "voided":
        return
    batch.status = "voided"
    batch.voided_at = utcnow()
    batch.voided_by = admin_id
    now = utcnow()
    for code in batch_codes(db, batch.id):
        if code.status == "active" and code.used_count == 0:
            code.status = "voided"
            code.voided_at = now
    db.commit()


def _next_expiry(
    current: datetime | None,
    batch: ActivationCodeBatch,
    now: datetime,
    details: dict[str, Any],
) -> datetime:
    if batch.expires_on is not None:
        target = _end_of_day(batch.expires_on)
        if current is not None and current >= target:
            raise AppError(
                409,
                "CODE_ALREADY_COVERED",
                "该内容已覆盖到指定日期，无法重复激活",
                details={
                    **details,
                    "expires_at": _iso(current),
                    "target": _iso(target),
                },
            )
        return target
    base = current if current and current > now else now
    return base + timedelta(days=int(batch.duration_days or 0))


def _batch_is_permanent(batch: ActivationCodeBatch) -> bool:
    return batch.duration_days is None and batch.expires_on is None


def _redeem_scoped(
    db: Session,
    user: User,
    code: ActivationCode,
    batch: ActivationCodeBatch,
    subject_ids: list[str],
) -> dict[str, Any]:
    if len(subject_ids) != 1:
        raise AppError(400, "CODE_NO_SUBJECT", "激活码只能对应一个科目")
    subject_id = subject_ids[0]
    scope_type = batch.scope_type
    if scope_type not in ("paper", "unit"):
        raise AppError(400, "CODE_SCOPE_INVALID", "激活码范围不正确")
    targets = batch_target_ids(db, batch.id)
    if not targets:
        raise AppError(400, "CODE_NO_TARGET", "激活码没有可激活的试卷或单元")

    now = utcnow()
    batch_permanent = _batch_is_permanent(batch)
    existing = {
        str(row.scope_id): row
        for row in db.scalars(
            select(UserScopeEntitlement)
            .where(
                UserScopeEntitlement.user_id == user.id,
                UserScopeEntitlement.subject_id == subject_id,
                UserScopeEntitlement.scope_type == scope_type,
                UserScopeEntitlement.scope_id.in_(targets),
            )
            .with_for_update()
        )
    }
    before: dict[str, str | None] = {}
    after: dict[str, str] = {}
    permanent_after: dict[str, bool] = {}
    for target_id in targets:
        row = existing.get(target_id)
        current = as_utc(row.expires_at) if row else None
        before[target_id] = _iso(current)
        if row is not None and bool(row.permanent):
            raise AppError(
                409,
                "CODE_ALREADY_COVERED",
                "该内容已永久有效，无法重复激活",
                details={
                    "subject_id": subject_id,
                    "scope_type": scope_type,
                    "scope_id": target_id,
                    "expires_at": _iso(current),
                },
            )
        if batch_permanent:
            permanent_after[target_id] = True
            after[target_id] = _iso(PERMANENT_EXPIRES_AT) or ""
        else:
            permanent_after[target_id] = False
            expiry = _next_expiry(
                current,
                batch,
                now,
                {
                    "subject_id": subject_id,
                    "scope_type": scope_type,
                    "scope_id": target_id,
                },
            )
            after[target_id] = _iso(expiry) or ""

    for target_id, expires_at in after.items():
        row = existing.get(target_id)
        expiry = datetime.fromisoformat(expires_at)
        if row:
            row.expires_at = expiry
            row.permanent = permanent_after[target_id]
            row.source = "code"
            row.last_code_id = code.id
            row.updated_at = now
        else:
            db.add(
                UserScopeEntitlement(
                    user_id=user.id,
                    subject_id=subject_id,
                    scope_type=scope_type,
                    scope_id=target_id,
                    expires_at=expiry,
                    permanent=permanent_after[target_id],
                    source="code",
                    last_code_id=code.id,
                )
            )

    code.used_count += 1
    code.last_used_at = now
    if code.used_count >= code.max_uses:
        code.status = "used"
    audit_payload = {"scope_type": scope_type, "targets": before}
    audit_after = {"scope_type": scope_type, "targets": after}
    db.add(
        ActivationCodeRedemption(
            code_id=code.id,
            batch_id=batch.id,
            user_id=user.id,
            subject_ids=[subject_id],
            before_json=audit_payload,
            after_json=audit_after,
        )
    )
    db.commit()
    return {
        "ok": True,
        "subjects": [],
        "scopes": [
            {
                "subject_id": subject_id,
                "scope_type": scope_type,
                "scope_id": target_id,
                "expires_at": None
                if permanent_after[target_id]
                else after[target_id],
                "previous_expires_at": before[target_id],
                "permanent": permanent_after[target_id],
            }
            for target_id in targets
        ],
    }


def redeem(db: Session, user: User, raw_code: str) -> dict[str, Any]:
    normalized = normalize_code(raw_code)
    if len(normalized) < 6:
        raise AppError(400, "CODE_INVALID", "激活码格式不正确")
    code = db.scalar(
        select(ActivationCode)
        .where(ActivationCode.code_hash == _hash_code(normalized))
        .with_for_update()
    )
    if not code:
        raise AppError(404, "CODE_NOT_FOUND", "激活码不存在")
    batch = db.get(ActivationCodeBatch, code.batch_id)
    if not batch:
        raise AppError(404, "CODE_NOT_FOUND", "激活码批次不存在")
    if code.status == "voided" or batch.status == "voided":
        raise AppError(409, "CODE_VOIDED", "激活码已作废")
    if code.status == "used" or code.used_count >= code.max_uses:
        raise AppError(409, "CODE_ALREADY_USED", "激活码已被使用")
    subject_ids = [str(item) for item in (batch.subject_ids or [])]
    if not subject_ids:
        raise AppError(400, "CODE_NO_SUBJECT", "激活码没有可激活的科目")
    if batch.scope_type in ("paper", "unit"):
        return _redeem_scoped(db, user, code, batch, subject_ids)

    now = utcnow()
    batch_permanent = _batch_is_permanent(batch)
    existing = {
        row.subject_id: row
        for row in db.scalars(
            select(UserEntitlement)
            .where(
                UserEntitlement.user_id == user.id,
                UserEntitlement.subject_id.in_(subject_ids),
            )
            .with_for_update()
        )
    }
    before: dict[str, str | None] = {}
    after: dict[str, str] = {}
    permanent_after: dict[str, bool] = {}
    for subject_id in subject_ids:
        row = existing.get(subject_id)
        current = as_utc(row.expires_at) if row else None
        before[subject_id] = _iso(current)
        if row is not None and bool(row.permanent):
            raise AppError(
                409,
                "CODE_ALREADY_COVERED",
                "该科目已永久有效，无法重复激活",
                details={
                    "subject_id": subject_id,
                    "expires_at": _iso(current),
                },
            )
        if batch_permanent:
            permanent_after[subject_id] = True
            after[subject_id] = _iso(PERMANENT_EXPIRES_AT) or ""
        else:
            permanent_after[subject_id] = False
            expiry = _next_expiry(
                current,
                batch,
                now,
                {"subject_id": subject_id},
            )
            after[subject_id] = _iso(expiry) or ""

    for subject_id, expires_at in after.items():
        row = existing.get(subject_id)
        if row:
            row.expires_at = datetime.fromisoformat(expires_at)
            row.permanent = permanent_after[subject_id]
            row.source = "code"
            row.last_code_id = code.id
            row.updated_at = now
        else:
            db.add(
                UserEntitlement(
                    user_id=user.id,
                    subject_id=subject_id,
                    expires_at=datetime.fromisoformat(expires_at),
                    permanent=permanent_after[subject_id],
                    source="code",
                    last_code_id=code.id,
                )
            )

    code.used_count += 1
    code.last_used_at = now
    if code.used_count >= code.max_uses:
        code.status = "used"
    db.add(
        ActivationCodeRedemption(
            code_id=code.id,
            batch_id=batch.id,
            user_id=user.id,
            subject_ids=subject_ids,
            before_json=before,
            after_json=after,
        )
    )
    db.commit()
    return {
        "ok": True,
        "subjects": [
            {
                "subject_id": subject_id,
                "expires_at": None
                if permanent_after[subject_id]
                else after[subject_id],
                "previous_expires_at": before[subject_id],
                "permanent": permanent_after[subject_id],
            }
            for subject_id in subject_ids
        ],
        "scopes": [],
    }
