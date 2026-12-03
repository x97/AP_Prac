from __future__ import annotations

from datetime import date
from typing import Iterable

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as postgres_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session

from app.core.time import utcnow
from app.users.models import FlashcardCardExposure

TODAY_EXPOSURE_LIMIT = 2
DEFAULT_QUEUE_SIZE = 15


def exposure_counts(
    db: Session,
    *,
    user_id: str,
    source: str,
    day: date,
    card_ids: Iterable[str],
) -> dict[str, int]:
    ids = list(dict.fromkeys(card_ids))
    if not ids:
        return {}
    rows = db.scalars(
        select(FlashcardCardExposure).where(
            FlashcardCardExposure.user_id == user_id,
            FlashcardCardExposure.source == source,
            FlashcardCardExposure.day == day,
            FlashcardCardExposure.card_id.in_(ids),
        )
    )
    return {row.card_id: int(row.count or 0) for row in rows}


def record_exposures(
    db: Session,
    *,
    user_id: str,
    source: str,
    day: date,
    card_ids: Iterable[str],
) -> None:
    ids = list(dict.fromkeys(card_ids))
    if not ids:
        return
    now = utcnow()
    rows = [
        {
            "user_id": user_id,
            "source": source,
            "card_id": card_id,
            "day": day,
            "count": 1,
            "updated_at": now,
        }
        for card_id in ids
    ]
    dialect = db.get_bind().dialect.name
    if dialect == "postgresql":
        statement = postgres_insert(FlashcardCardExposure).values(rows)
    elif dialect == "sqlite":
        statement = sqlite_insert(FlashcardCardExposure).values(rows)
    else:
        statement = None
    if statement is not None:
        statement = statement.on_conflict_do_update(
            index_elements=["user_id", "source", "card_id", "day"],
            set_={
                "count": FlashcardCardExposure.count + 1,
                "updated_at": now,
            },
        )
        db.execute(statement)
        return

    existing = {
        row.card_id: row
        for row in db.scalars(
            select(FlashcardCardExposure).where(
                FlashcardCardExposure.user_id == user_id,
                FlashcardCardExposure.source == source,
                FlashcardCardExposure.day == day,
                FlashcardCardExposure.card_id.in_(ids),
            )
        )
    }
    for card_id in ids:
        row = existing.get(card_id)
        if row is None:
            row = FlashcardCardExposure(
                user_id=user_id,
                source=source,
                card_id=card_id,
                day=day,
                count=0,
            )
            db.add(row)
        row.count = int(row.count or 0) + 1
        row.updated_at = now


def _push_unique(target: list[str], seen: set[str], values: list[str], limit: int) -> None:
    for value in values:
        if len(target) >= limit:
            return
        if value in seen:
            continue
        seen.add(value)
        target.append(value)


def build_mixed_queue(
    *,
    due_ids: list[str],
    new_ids: list[str],
    today_ids: list[str],
    old_ids: list[str],
    recycle_ids: list[str],
    limit: int,
) -> list[str]:
    """Interleave due/new/today, then use old and recycle as fallbacks.

    Callers must already order each list by the priority they want:
    due by next_due_at, new by weight, today/old/recycle by last_reviewed_at.
    """
    limit = max(1, int(limit))
    selected: list[str] = []
    seen: set[str] = set()
    _push_unique(selected, seen, due_ids, limit)

    new_cursor = 0
    today_cursor = 0
    while len(selected) < limit and (
        new_cursor < len(new_ids) or today_cursor < len(today_ids)
    ):
        if new_cursor < len(new_ids):
            _push_unique(selected, seen, [new_ids[new_cursor]], limit)
            new_cursor += 1
        if len(selected) >= limit:
            break
        if today_cursor < len(today_ids):
            _push_unique(selected, seen, [today_ids[today_cursor]], limit)
            today_cursor += 1

    _push_unique(selected, seen, old_ids, limit)
    _push_unique(selected, seen, recycle_ids, limit)
    return selected
