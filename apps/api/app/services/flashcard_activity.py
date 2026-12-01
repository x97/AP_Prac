from __future__ import annotations

from collections import defaultdict
from datetime import date, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.time import shanghai_date, utcnow
from app.users.models import FlashcardDailyStat, FlashcardReview, UserFlashcard


def record_review_day(db: Session, user_id: str, rating: str) -> None:
    """Accumulate one reviewed card into the user's daily study log."""
    day = shanghai_date(utcnow())
    row = db.get(FlashcardDailyStat, (user_id, day))
    if not row:
        row = FlashcardDailyStat(
            user_id=user_id,
            day=day,
            reviews=0,
            known=0,
        )
        db.add(row)
    row.reviews += 1
    if rating == "known":
        row.known += 1
    row.updated_at = utcnow()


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
    days: dict[date, dict[str, int]] = defaultdict(
        lambda: {"reviews": 0, "known": 0}
    )
    for row in db.scalars(
        select(FlashcardDailyStat).where(FlashcardDailyStat.user_id == user_id)
    ):
        days[row.day]["reviews"] = max(days[row.day]["reviews"], row.reviews)
        days[row.day]["known"] = max(days[row.day]["known"], row.known)

    # Older data only kept the latest review date per card. Include those
    # dates as a fallback until the daily log accumulates going forward.
    for reviewed_at, last_rating in db.execute(
        select(FlashcardReview.last_reviewed_at, FlashcardReview.last_rating).where(
            FlashcardReview.user_id == user_id,
            FlashcardReview.last_reviewed_at.is_not(None),
        )
    ):
        day = shanghai_date(reviewed_at)
        days[day]["reviews"] = max(days[day]["reviews"], 1)
        if last_rating == "known":
            days[day]["known"] = max(days[day]["known"], 1)
    for reviewed_at, last_rating in db.execute(
        select(UserFlashcard.last_reviewed_at, UserFlashcard.last_rating).where(
            UserFlashcard.user_id == user_id,
            UserFlashcard.last_reviewed_at.is_not(None),
        )
    ):
        day = shanghai_date(reviewed_at)
        days[day]["reviews"] = max(days[day]["reviews"], 1)
        if last_rating == "known":
            days[day]["known"] = max(days[day]["known"], 1)

    active = {day for day, counts in days.items() if counts["reviews"] > 0}
    current, best = _streaks(active)
    return {
        "days": [
            {
                "day": day.isoformat(),
                "reviews": counts["reviews"],
                "known": counts["known"],
            }
            for day, counts in sorted(days.items())
        ],
        "streak_days": current,
        "best_streak": best,
        "total_days": len(active),
        "today": shanghai_date(utcnow()).isoformat(),
    }
