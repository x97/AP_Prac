from __future__ import annotations

import logging
from datetime import date, timedelta
from typing import Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.db import SessionLocal
from app.core.time import shanghai_date, utcnow
from app.users.models import (
    ActivityRollupState,
    FlashcardDailyStat,
    FlashcardReview,
    UserDailyStat,
    UserFlashcard,
)

logger = logging.getLogger("services.activity_rollup")

STATE_KEY = "flashcards"


def _bump(
    bucket: dict[tuple[str, date], list[int]],
    user_id: str,
    day: date,
    reviews: int,
    known: int,
) -> None:
    key = (user_id, day)
    current = bucket.get(key)
    if current is None:
        bucket[key] = [reviews, known]
        return
    current[0] = max(current[0], reviews)
    current[1] = max(current[1], known)


def _apply(
    db: Session,
    bucket: dict[tuple[str, date], list[int]],
) -> int:
    changed = 0
    for (user_id, day), (reviews, known) in bucket.items():
        row = db.get(UserDailyStat, (user_id, day))
        if row is None:
            row = UserDailyStat(
                user_id=user_id,
                day=day,
                answered=0,
                correct=0,
                flashcard_reviews=0,
                flashcard_known=0,
            )
            db.add(row)
        next_reviews = max(int(row.flashcard_reviews or 0), reviews)
        next_known = max(int(row.flashcard_known or 0), known)
        if (
            next_reviews != int(row.flashcard_reviews or 0)
            or next_known != int(row.flashcard_known or 0)
        ):
            row.flashcard_reviews = next_reviews
            row.flashcard_known = next_known
            changed += 1
    return changed


def backfill_history(db: Session) -> int:
    """One-time import of older flashcard activity into user_daily_stats.

    Before the unified daily table, only the latest review timestamp per card
    survived. Treat each distinct card/day as one active review, matching the
    old calendar fallback semantics.
    """
    bucket: dict[tuple[str, date], list[int]] = {}
    for row in db.scalars(select(FlashcardDailyStat)).yield_per(1000):
        _bump(bucket, row.user_id, row.day, int(row.reviews or 0), int(row.known or 0))

    for user_id, reviewed_at, rating in db.execute(
        select(
            FlashcardReview.user_id,
            FlashcardReview.last_reviewed_at,
            FlashcardReview.last_rating,
        ).where(FlashcardReview.last_reviewed_at.is_not(None))
    ).yield_per(1000):
        _bump(
            bucket,
            user_id,
            shanghai_date(reviewed_at),
            1,
            1 if rating == "known" else 0,
        )

    for user_id, reviewed_at, rating in db.execute(
        select(
            UserFlashcard.user_id,
            UserFlashcard.last_reviewed_at,
            UserFlashcard.last_rating,
        ).where(UserFlashcard.last_reviewed_at.is_not(None))
    ).yield_per(1000):
        _bump(
            bucket,
            user_id,
            shanghai_date(reviewed_at),
            1,
            1 if rating == "known" else 0,
        )

    changed = _apply(db, bucket)
    logger.info("flashcard history backfill: %s daily rows updated", changed)
    return changed


def rollup_ledger(db: Session, start: date, end: date) -> int:
    """Reconcile a recent date range from the raw flashcard ledger."""
    bucket: dict[tuple[str, date], list[int]] = {}
    rows = db.scalars(
        select(FlashcardDailyStat).where(
            FlashcardDailyStat.day >= start,
            FlashcardDailyStat.day <= end,
        )
    )
    for row in rows.yield_per(1000):
        _bump(bucket, row.user_id, row.day, int(row.reviews or 0), int(row.known or 0))
    return _apply(db, bucket)


def run_scheduled() -> Optional[dict[str, int]]:
    """Backfill once, then reconcile yesterday/today at most once per day."""
    today = shanghai_date(utcnow())
    with SessionLocal() as db:
        state = db.get(ActivityRollupState, STATE_KEY)
        if state is None:
            state = ActivityRollupState(key=STATE_KEY)
            db.add(state)
            db.flush()

        if state.history_backfilled_at is None:
            changed = backfill_history(db)
            state.history_backfilled_at = utcnow()
            state.last_rollup_day = today
            db.commit()
            return {"backfilled": changed, "reconciled": 0}

        if state.last_rollup_day == today:
            return None

        start = state.last_rollup_day or (today - timedelta(days=1))
        # If the worker was stopped for a long time, the live counters are
        # still correct; bound the reconciliation window.
        earliest = today - timedelta(days=30)
        if start < earliest:
            start = earliest
        changed = rollup_ledger(db, start, today)
        state.last_rollup_day = today
        db.commit()
        logger.info("flashcard activity rollup: %s daily rows updated", changed)
        return {"backfilled": 0, "reconciled": changed}
