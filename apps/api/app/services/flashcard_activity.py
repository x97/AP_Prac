from __future__ import annotations

from datetime import date, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.time import shanghai_date, utcnow
from app.users.models import FlashcardDailyStat, UserDailyStat


def _daily_row(db: Session, user_id: str, day: date) -> UserDailyStat:
    row = db.get(UserDailyStat, (user_id, day))
    if row is not None:
        return row
    row = next(
        (
            obj
            for obj in db.new
            if isinstance(obj, UserDailyStat)
            and obj.user_id == user_id
            and obj.day == day
        ),
        None,
    )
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
    return row


def record_review_day(db: Session, user_id: str, rating: str) -> None:
    """Accumulate one reviewed card into the unified daily study log."""
    day = shanghai_date(utcnow())
    daily = _daily_row(db, user_id, day)
    daily.flashcard_reviews += 1
    if rating == "known":
        daily.flashcard_known += 1

    # Keep the raw flashcard ledger for one-time history backfills and account
    # merges. Request-time calendar reads use user_daily_stats only.
    ledger = db.get(FlashcardDailyStat, (user_id, day))
    if not ledger:
        ledger = FlashcardDailyStat(
            user_id=user_id,
            day=day,
            reviews=0,
            known=0,
        )
        db.add(ledger)
    ledger.reviews += 1
    if rating == "known":
        ledger.known += 1
    ledger.updated_at = utcnow()


def _streaks(active: set[date]) -> tuple[int, int]:
    if not active:
        return 0, 0
    today = shanghai_date(utcnow())
    expected = today if today in active else today - timedelta(days=1)
    current = 0
    while expected in active:
        current += 1
        expected -= timedelta(days=1)

    ordered = sorted(active)
    best = 0
    run = 0
    previous: date | None = None
    for day in ordered:
        if previous is not None and day == previous + timedelta(days=1):
            run += 1
        else:
            run = 1
        best = max(best, run)
        previous = day
    return current, best


def activity(db: Session, user_id: str) -> dict[str, Any]:
    """Return the calendar from the single pre-aggregated daily table.

    Question answers and flashcard reviews are both accumulated in
    ``user_daily_stats`` as they happen, so this is one indexed user query.
    """
    days = []
    active: set[date] = set()
    flashcard_active: set[date] = set()
    for row in db.scalars(
        select(UserDailyStat)
        .where(UserDailyStat.user_id == user_id)
        .order_by(UserDailyStat.day)
    ):
        reviews = int(row.flashcard_reviews or 0)
        answered = int(row.answered or 0)
        if reviews <= 0 and answered <= 0:
            continue
        active.add(row.day)
        if reviews > 0:
            flashcard_active.add(row.day)
        days.append(
            {
                "day": row.day.isoformat(),
                "reviews": reviews,
                "known": int(row.flashcard_known or 0),
                "answered": answered,
                "correct": int(row.correct or 0),
            }
        )

    current, best = _streaks(active)
    flashcard_current, flashcard_best = _streaks(flashcard_active)
    return {
        "days": days,
        "streak_days": current,
        "best_streak": best,
        "total_days": len(active),
        # The mini-program calendar is a vocabulary check-in calendar. Keep
        # the combined numbers above for the web heatmap, and expose the
        # flashcard-only view separately.
        "flashcard_streak_days": flashcard_current,
        "flashcard_best_streak": flashcard_best,
        "flashcard_total_days": len(flashcard_active),
        "today": shanghai_date(utcnow()).isoformat(),
    }
