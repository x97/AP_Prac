"""Subject and scoped content entitlements, free previews, and access checks."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Iterable, Optional

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.core.config import REPO_ROOT
from app.core.errors import AppError
from app.core.time import as_utc, utcnow
from app.services.subject_catalog import all_subject_configs
from app.users.models import UserEntitlement, UserScopeEntitlement

SUBJECT_CONFIG_DIR = REPO_ROOT / "config" / "subjects"
FREE_CONFIG_DIR = REPO_ROOT / "config" / "entitlements"


def _read_json(path: Path) -> dict[str, Any]:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}


def enabled_subject_ids() -> list[str]:
    subject_ids = []
    if not SUBJECT_CONFIG_DIR.exists():
        return ["psychology"]
    for path in sorted(SUBJECT_CONFIG_DIR.glob("*.json")):
        payload = _read_json(path)
        if payload.get("enabled") and payload.get("subject_id"):
            subject_ids.append(str(payload["subject_id"]))
    return subject_ids or ["psychology"]


def free_config(subject_id: str) -> dict[str, Any]:
    return _read_json(FREE_CONFIG_DIR / f"{subject_id}.json")


def is_free_unit(subject_id: str, unit_id: str | int | None) -> bool:
    if unit_id is None:
        return False
    free_units = {str(item) for item in free_config(subject_id).get("free_unit_ids", [])}
    return str(unit_id) in free_units


def is_free_paper(subject_id: str, paper_id: str) -> bool:
    free_papers = {str(item) for item in free_config(subject_id).get("free_paper_ids", [])}
    return paper_id in free_papers


def active_entitlements(db: Session, user_id: str) -> dict[str, UserEntitlement]:
    now = utcnow()
    rows = db.scalars(
        select(UserEntitlement).where(
            UserEntitlement.user_id == user_id,
            or_(
                UserEntitlement.permanent.is_(True),
                UserEntitlement.expires_at > now,
            ),
        )
    )
    return {row.subject_id: row for row in rows}


def active_scope_entitlements(
    db: Session, user_id: str, subject_id: Optional[str] = None
) -> list[UserScopeEntitlement]:
    now = utcnow()
    stmt = select(UserScopeEntitlement).where(
        UserScopeEntitlement.user_id == user_id,
        or_(
            UserScopeEntitlement.permanent.is_(True),
            UserScopeEntitlement.expires_at > now,
        ),
    )
    if subject_id is not None:
        stmt = stmt.where(UserScopeEntitlement.subject_id == subject_id)
    return list(db.scalars(stmt))


def has_subject_access(db: Session, user_id: str, subject_id: str) -> bool:
    now = utcnow()
    row = db.scalar(
        select(UserEntitlement.id).where(
            UserEntitlement.user_id == user_id,
            UserEntitlement.subject_id == subject_id,
            or_(
                UserEntitlement.permanent.is_(True),
                UserEntitlement.expires_at > now,
            ),
        )
    )
    return row is not None


def _active_scope_ids(
    db: Session, user_id: str, subject_id: str, scope_type: str
) -> set[str]:
    return {
        str(row.scope_id)
        for row in active_scope_entitlements(db, user_id, subject_id)
        if row.scope_type == scope_type
    }


def has_scope_access(
    db: Session,
    user_id: str,
    subject_id: str,
    scope_type: str,
    scope_id: str | int,
) -> bool:
    value = str(scope_id)
    if scope_type == "unit" and is_free_unit(subject_id, value):
        return True
    if scope_type == "paper" and is_free_paper(subject_id, value):
        return True
    if has_subject_access(db, user_id, subject_id):
        return True
    now = utcnow()
    row = db.scalar(
        select(UserScopeEntitlement.id).where(
            UserScopeEntitlement.user_id == user_id,
            UserScopeEntitlement.subject_id == subject_id,
            UserScopeEntitlement.scope_type == scope_type,
            UserScopeEntitlement.scope_id == value,
            or_(
                UserScopeEntitlement.permanent.is_(True),
                UserScopeEntitlement.expires_at > now,
            ),
        )
    )
    return row is not None


def scope_label(
    store,
    scope_type: str,
    scope_id: str,
    unit_titles: Optional[dict[str, str]] = None,
) -> str:
    value = str(scope_id)
    if scope_type == "unit":
        if unit_titles is None and store is not None:
            try:
                unit_titles = {
                    str(group.get("unit_id")): str(
                        group.get("title_en") or group.get("title") or ""
                    ).strip()
                    for group in store.list_groups()
                }
            except Exception:  # noqa: BLE001 - labels fall back to raw IDs
                unit_titles = {}
        title = (unit_titles or {}).get(value)
        if title:
            return f"Unit {value} {title}".strip()
        return f"Unit {value}"
    if scope_type == "paper":
        paper = store.get_paper(value) if store is not None else None
        if paper:
            return str(
                paper.get("title") or paper.get("chinese_title") or value
            )
    return value


def entitlement_payload(
    db: Session, user_id: str, store=None
) -> list[dict[str, Any]]:
    active = active_entitlements(db, user_id)
    scoped_rows = active_scope_entitlements(db, user_id)
    scoped_by_subject: dict[str, list[UserScopeEntitlement]] = {}
    for row in scoped_rows:
        scoped_by_subject.setdefault(row.subject_id, []).append(row)

    configs = {item["subject_id"]: item for item in all_subject_configs()}
    # Include entitlements whose config was removed/disabled so the student can
    # still see what they have activated.
    for subject_id in [*active, *scoped_by_subject]:
        configs.setdefault(
            subject_id,
            {
                "subject_id": subject_id,
                "name": subject_id,
                "name_zh": subject_id,
                "enabled": False,
            },
        )

    subject_store = (
        store
        if store is not None and _subject_from_store(store) in configs
        else None
    )
    unit_titles = None
    if subject_store is not None:
        try:
            unit_titles = {
                str(group.get("unit_id")): str(
                    group.get("title_en") or group.get("title") or ""
                ).strip()
                for group in subject_store.list_groups()
            }
        except Exception:  # noqa: BLE001 - labels fall back to raw IDs
            unit_titles = None

    out = []
    for subject_id, config in configs.items():
        row = active.get(subject_id)
        free = free_config(subject_id)
        grants = []
        store_for_subject = (
            subject_store
            if subject_store is not None
            and _subject_from_store(subject_store) == subject_id
            else None
        )
        for grant in scoped_by_subject.get(subject_id, []):
            grants.append(
                {
                    "scope_type": grant.scope_type,
                    "scope_id": grant.scope_id,
                    "label": scope_label(
                        store_for_subject,
                        grant.scope_type,
                        grant.scope_id,
                        unit_titles if store_for_subject is not None else None,
                    ),
                    "expires_at": None if grant.permanent else grant.expires_at,
                    "permanent": bool(grant.permanent),
                    "source": grant.source,
                }
            )
        grants.sort(key=lambda item: (item["scope_type"], item["scope_id"]))
        out.append(
            {
                "subject_id": subject_id,
                "name": config.get("name") or subject_id,
                "name_zh": config.get("name_zh") or subject_id,
                "enabled": bool(config.get("enabled")),
                "active": row is not None,
                "expires_at": None
                if row is not None and row.permanent
                else (row.expires_at if row else None),
                "permanent": bool(row.permanent) if row else False,
                "source": row.source if row else None,
                "free_unit_ids": free.get("free_unit_ids", []),
                "free_paper_ids": free.get("free_paper_ids", []),
                "scoped_grants": grants,
            }
        )
    out.sort(
        key=lambda item: (
            not (item["active"] or item["scoped_grants"]),
            not item["enabled"],
            str(item.get("name") or item["subject_id"]),
        )
    )
    return out


def _subject_from_store(store) -> str:
    return str(getattr(store, "subject_id", "psychology"))


def assert_group_access(db: Session, user_id: str, store, group_id: str) -> None:
    group = store.get_group(group_id)
    if not group:
        return
    subject_id = _subject_from_store(store)
    if not is_group_locked(db, user_id, subject_id, group.get("unit_id")):
        return
    raise AppError(
        403,
        "SUBJECT_LOCKED",
        "该科目需要激活码才能继续使用",
        details={"subject_id": subject_id, "kind": "group", "group_id": group_id},
    )


def assert_paper_access(db: Session, user_id: str, store, paper_id: str) -> None:
    paper = store.get_paper(paper_id)
    if not paper:
        return
    subject_id = _subject_from_store(store)
    if not is_paper_locked(db, user_id, subject_id, paper_id):
        return
    raise AppError(
        403,
        "SUBJECT_LOCKED",
        "该科目需要激活码才能继续使用",
        details={"subject_id": subject_id, "kind": "paper", "paper_id": paper_id},
    )


def is_group_locked(db: Session, user_id: str, subject_id: str, unit_id) -> bool:
    if has_subject_access(db, user_id, subject_id):
        return False
    if unit_id is None:
        return True
    if is_free_unit(subject_id, unit_id):
        return False
    return str(unit_id) not in _active_scope_ids(db, user_id, subject_id, "unit")


def is_paper_locked(db: Session, user_id: str, subject_id: str, paper_id: str) -> bool:
    if is_free_paper(subject_id, paper_id):
        return False
    if has_subject_access(db, user_id, subject_id):
        return False
    return str(paper_id) not in _active_scope_ids(db, user_id, subject_id, "paper")


def mark_locked_groups(
    db: Session, user_id: str, subject_id: str, groups: Iterable[dict[str, Any]]
) -> None:
    subject_active = has_subject_access(db, user_id, subject_id)
    scoped_units = (
        set() if subject_active else _active_scope_ids(db, user_id, subject_id, "unit")
    )
    for group in groups:
        unit_id = group.get("unit_id")
        group["locked"] = not (
            subject_active
            or is_free_unit(subject_id, unit_id)
            or str(unit_id) in scoped_units
        )


def mark_locked_papers(
    db: Session, user_id: str, subject_id: str, papers: Iterable[dict[str, Any]]
) -> None:
    subject_active = has_subject_access(db, user_id, subject_id)
    scoped_papers = (
        set() if subject_active else _active_scope_ids(db, user_id, subject_id, "paper")
    )
    for paper in papers:
        paper_id = str(paper.get("paper_id") or "")
        paper["locked"] = not (
            subject_active
            or is_free_paper(subject_id, paper_id)
            or paper_id in scoped_papers
        )


def expires_iso(value) -> Optional[str]:
    if value is None:
        return None
    return as_utc(value).isoformat()
