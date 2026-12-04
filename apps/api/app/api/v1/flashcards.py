from __future__ import annotations

import random
from datetime import timedelta
from typing import Any, Literal, Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.api.v1.schemas import FlashcardReviewRequest
from app.content.store import ContentStore
from app.core.config import get_settings
from app.core.db import get_db
from app.core.deps import get_current_user, get_store
from app.core.errors import AppError
from app.core.time import as_utc, shanghai_date, utcnow
from app.services import flashcard_activity, flashcard_queue
from app.users.models import FlashcardReview, User, UserFlashcard

router = APIRouter(prefix="/flashcards", tags=["flashcards"])

# Leitner-style spacing. A card starts at box 0; "known" promotes it.
BOX_DAYS = {1: 1, 2: 2, 3: 4, 4: 7, 5: 15}
AGAIN_MINUTES = 10
SAME_DAY_MINUTES = 30
STAR_MIN_WEIGHT = {0: 0.0, 1: 0.0, 2: 30.0, 3: 45.0, 4: 60.0, 5: 75.0}


def _stars(weight: float) -> int:
    if weight >= 75:
        return 5
    if weight >= 60:
        return 4
    if weight >= 45:
        return 3
    if weight >= 30:
        return 2
    return 1


def _parse_units(units: Optional[str]) -> list[str]:
    return [part.strip() for part in (units or "").split(",") if part.strip()]


def _pool_for(
    store: ContentStore,
    *,
    unit_id: Optional[str] = None,
    units: Optional[str] = None,
    min_stars: int = 0,
) -> list[dict[str, Any]]:
    """Resolve the concept pool for one unit or a comma-separated unit list.

    ``units`` wins when present so the mini-program can keep its multi-unit
    selector; web callers keep using the single ``unit_id`` path unchanged.
    """
    min_weight = STAR_MIN_WEIGHT.get(min_stars, 0.0)
    picked = _parse_units(units)
    if picked:
        merged: dict[str, dict[str, Any]] = {}
        for unit in picked:
            for item in store.flashcard_pool(unit, min_weight):
                merged.setdefault(str(item["cluster_id"]), item)
        return sorted(
            merged.values(),
            key=lambda item: (
                -float(item.get("weight") or 0),
                str(item["cluster_id"]),
            ),
        )
    filter_unit = None if unit_id in (None, "", "all") else unit_id
    return store.flashcard_pool(filter_unit, min_weight)


def _card_payload(detail: dict[str, Any], review: Optional[FlashcardReview]) -> dict[str, Any]:
    weight = float(detail.get("weight") or 0)
    return {
        "concept_id": detail["cluster_id"],
        "term": detail.get("canonical_name") or "",
        "ipa": detail.get("ipa"),
        "audio_url": detail.get("audio_url"),
        "definition": detail.get("plain_en") or "",
        "quote": detail.get("definition_quote") or "",
        "topic": detail.get("topic"),
        "ap_unit": detail.get("ap_unit"),
        "book_title": detail.get("book_title"),
        "section_heading": detail.get("section_heading"),
        "weight": weight,
        "weight_tier": detail.get("weight_tier"),
        "stars": _stars(weight),
        "box": review.box if review else 0,
        "seen_count": review.seen_count if review else 0,
        "known_count": review.known_count if review else 0,
        "last_rating": review.last_rating if review else None,
        "next_due_at": review.next_due_at if review else None,
    }


def _search_payload(
    *,
    source: str,
    card_id: str,
    term: str,
    definition: str,
    quote: str,
    topic: Optional[str] = None,
    ap_unit: Optional[str] = None,
    book_title: Optional[str] = None,
    section_heading: Optional[str] = None,
    ipa: Optional[str] = None,
    audio_url: Optional[str] = None,
    weight: float = 0.0,
    stars: int = 0,
) -> dict[str, Any]:
    return {
        "source": source,
        "id": card_id,
        "term": term,
        "definition": definition,
        "quote": quote,
        "topic": topic,
        "ap_unit": ap_unit,
        "book_title": book_title,
        "section_heading": section_heading,
        "ipa": ipa,
        "audio_url": audio_url,
        "weight": weight,
        "stars": stars,
    }


def _match_rank(term: str, query: str) -> int:
    """Rank a result by term match: exact, prefix, then any mention."""
    normalized_term = (term or "").strip().casefold()
    normalized_query = query.strip().casefold()
    if not normalized_query:
        return 2
    if normalized_term == normalized_query:
        return 0
    if normalized_term.startswith(normalized_query):
        return 1
    return 2


@router.get("/preview")
def preview_cards(
    limit: int = Query(default=20, ge=1, le=50),
    units: Optional[str] = Query(default=None),
    store: ContentStore = Depends(get_store),
):
    """Public sample deck for the landing page.

    It deliberately returns no review state and accepts no rating writes.
    ``units`` is an optional comma-separated list (``methods,1,2``) so the
    mini-program can scope the sample deck to the Units a student picked.
    """
    pool = _pool_for(store, units=units)
    if not pool:
        return {
            "cards": [],
            "stats": {"total": 0, "due": 0, "new": 0, "reviewed": 0},
            "ahead": False,
        }

    # The landing page samples from high-weight concepts; a Unit-scoped deck
    # used by the mini-program may draw from the full filtered pool so long
    # study sessions can keep loading fresh cards.
    candidates = pool if units else pool[: min(len(pool), 200)]
    chosen_cards = random.sample(candidates, min(limit, len(candidates)))
    chosen = [item["cluster_id"] for item in chosen_cards]
    details = {item["cluster_id"]: item for item in store.get_flashcard_concepts(chosen)}
    cards = [
        _card_payload(details[concept_id], None)
        for concept_id in chosen
        if concept_id in details
    ]
    return {
        "cards": cards,
        "stats": {
            "total": len(pool),
            "due": 0,
            "new": len(cards),
            "reviewed": 0,
        },
        "ahead": False,
    }


@router.get("")
def list_cards(
    unit_id: Optional[str] = None,
    min_stars: int = Query(default=0, ge=0, le=5),
    limit: int = Query(default=20, ge=1, le=50),
    scope: Literal["all", "today"] = Query(default="all"),
    db: Session = Depends(get_db),
    store: ContentStore = Depends(get_store),
    user: User = Depends(get_current_user),
):
    filter_unit = None if unit_id in (None, "", "all") else unit_id
    pool = store.flashcard_pool(filter_unit, STAR_MIN_WEIGHT.get(min_stars, 0.0))
    all_ids = [item["cluster_id"] for item in pool]
    if not all_ids:
        return {
            "cards": [],
            "stats": {"total": 0, "due": 0, "new": 0, "reviewed": 0},
            "ahead": False,
        }

    known_ids = set(all_ids)
    reviews = {
        row.concept_id: row
        for row in db.scalars(select(FlashcardReview).where(FlashcardReview.user_id == user.id))
        if row.concept_id in known_ids
    }
    now = utcnow()
    if scope == "today":
        today = shanghai_date(now)
        today_ids = [
            concept_id
            for concept_id in all_ids
            if reviews.get(concept_id)
            and reviews[concept_id].last_reviewed_at
            and shanghai_date(reviews[concept_id].last_reviewed_at) == today
        ]
        today_ids.sort(
            key=lambda concept_id: as_utc(reviews[concept_id].last_reviewed_at)
        )
        chosen = today_ids[:limit]
        details = {
            item["cluster_id"]: item
            for item in store.get_flashcard_concepts(chosen)
        }
        cards = [
            _card_payload(details[concept_id], reviews.get(concept_id))
            for concept_id in chosen
            if concept_id in details
        ]
        return {
            "cards": cards,
            "stats": {
                "total": len(today_ids),
                "due": len(today_ids),
                "new": 0,
                "reviewed": len(reviews),
            },
            "ahead": False,
            "scope": "today",
        }

    due: list[str] = []
    new: list[str] = []
    # The pool is already ordered by concept weight, so high-importance cards
    # show up first inside both the due and new queues.
    for concept_id in all_ids:
        review = reviews.get(concept_id)
        if review is None:
            new.append(concept_id)
        elif review.next_due_at is None or as_utc(review.next_due_at) <= now:
            due.append(concept_id)

    chosen = (due + new)[:limit]
    ahead = False
    if len(chosen) < limit:
        rest = [concept_id for concept_id in all_ids if concept_id not in chosen]
        rest.sort(
            key=lambda concept_id: (
                as_utc(reviews[concept_id].next_due_at)
                if reviews.get(concept_id) and reviews[concept_id].next_due_at
                else now
            )
        )
        fill = rest[: limit - len(chosen)]
        chosen.extend(fill)
        ahead = bool(fill)

    details = {item["cluster_id"]: item for item in store.get_flashcard_concepts(chosen)}
    cards = [
        _card_payload(details[concept_id], reviews.get(concept_id))
        for concept_id in chosen
        if concept_id in details
    ]
    return {
        "cards": cards,
        "stats": {
            "total": len(all_ids),
            "due": len(due),
            "new": len(new),
            "reviewed": len(reviews),
        },
        "ahead": ahead,
    }


@router.get("/next")
def next_card(
    unit_id: Optional[str] = None,
    units: Optional[str] = Query(default=None),
    min_stars: int = Query(default=0, ge=0, le=5),
    client: Optional[str] = Query(default=None),
    mode: Literal["mixed", "review", "new"] = Query(default="mixed"),
    limit: int = Query(default=1, ge=1, le=100),
    start_concept_id: Optional[str] = Query(default=None),
    exclude: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    store: ContentStore = Depends(get_store),
    user: User = Depends(get_current_user),
):
    """Mixed continuous queue: due, new, today, old, then recycle.

    New cards are capped per Shanghai calendar day on the web. The WeChat
    mini-program passes ``client=miniprogram`` to lift that new-card cap.
    The client also passes recently served IDs in ``exclude`` so today's cards
    return after roughly one batch instead of immediately.
    """
    unlimited_new = (client or "").strip().lower() == "miniprogram"
    pool = _pool_for(store, unit_id=unit_id, units=units, min_stars=min_stars)
    all_ids = [item["cluster_id"] for item in pool]
    if not all_ids:
        return {
            "card": None,
            "cards": [],
            "reason": None,
            "due": 0,
            "new_today": 0,
            "new_limit": int(get_settings().flashcard_new_per_day),
            "new_remaining": 0,
            "new_limit_reached": False,
            "unlimited": unlimited_new,
            "reviewed_today": 0,
            "today_remaining": 0,
            "old_remaining": 0,
            "total": 0,
            "caught_up": True,
            "ahead": False,
            "next_due_at": None,
        }

    known_ids = set(all_ids)
    reviews_all = {
        row.concept_id: row
        for row in db.scalars(
            select(FlashcardReview).where(FlashcardReview.user_id == user.id)
        )
    }
    reviews = {
        concept_id: review
        for concept_id, review in reviews_all.items()
        if concept_id in known_ids
    }
    now = utcnow()
    today = shanghai_date(now)
    new_today = sum(
        1
        for review in reviews_all.values()
        if review.created_at and shanghai_date(review.created_at) == today
    )
    reviewed_today = sum(
        1
        for review in reviews.values()
        if review.last_reviewed_at
        and shanghai_date(review.last_reviewed_at) == today
    )
    new_limit = max(1, int(get_settings().flashcard_new_per_day))
    exclude_ids = {
        part.strip() for part in (exclude or "").split(",") if part.strip()
    }

    if mode in ("review", "new"):
        new_ids = [
            concept_id for concept_id in all_ids if concept_id not in reviews
        ]
        new_ids = [
            concept_id for concept_id in new_ids if concept_id not in exclude_ids
        ]
        reasons: dict[str, str] = {}
        fallback_remaining = 0
        if mode == "review":
            selected = sorted(
                (
                    concept_id
                    for concept_id, review in reviews.items()
                    if review.next_due_at is None
                    or as_utc(review.next_due_at) <= now
                ),
                key=lambda concept_id: (
                    as_utc(reviews[concept_id].next_due_at)
                    if reviews[concept_id].next_due_at
                    else now
                ),
            )
            selected = [
                concept_id
                for concept_id in selected
                if concept_id not in exclude_ids
            ][:limit]
            reasons = {concept_id: "due" for concept_id in selected}
            new_remaining = len(new_ids)
            fallback_remaining = sum(
                1 for concept_id in reviews if concept_id not in exclude_ids
            )
        else:
            selected = new_ids[:limit]
            reasons = {concept_id: "new" for concept_id in selected}
            new_remaining = max(0, len(new_ids) - len(selected))
            old_candidates = sorted(
                (
                    concept_id
                    for concept_id, review in reviews.items()
                    if concept_id not in exclude_ids
                    and concept_id not in selected
                ),
                key=lambda concept_id: (
                    as_utc(reviews[concept_id].last_reviewed_at)
                    if reviews[concept_id].last_reviewed_at
                    else now
                ),
            )
            fill = [] if selected else old_candidates[:limit]
            selected.extend(fill)
            reasons.update({concept_id: "old" for concept_id in fill})
            fallback_remaining = len(old_candidates) - len(fill)

        if start_concept_id and start_concept_id in known_ids:
            selected = [start_concept_id] + [
                concept_id
                for concept_id in selected
                if concept_id != start_concept_id
            ]
            selected = selected[:limit]
            start_review = reviews.get(start_concept_id)
            if start_review is None:
                reasons[start_concept_id] = "new"
            elif (
                start_review.next_due_at is None
                or as_utc(start_review.next_due_at) <= now
            ):
                reasons[start_concept_id] = "due"
            else:
                reasons[start_concept_id] = "shared"

        details = {
            item["cluster_id"]: item
            for item in store.get_flashcard_concepts(selected)
        }
        cards = []
        for concept_id in selected:
            detail = details.get(concept_id)
            if detail is None:
                continue
            payload = _card_payload(detail, reviews.get(concept_id))
            payload["queue_reason"] = reasons.get(concept_id, "new")
            cards.append(payload)
        card = cards[0] if cards else None
        future_due = sorted(
            as_utc(review.next_due_at)
            for review in reviews.values()
            if review.next_due_at and as_utc(review.next_due_at) > now
        )
        return {
            "card": card,
            "cards": cards,
            "reason": card["queue_reason"] if card else None,
            "mode": mode,
            "due": sum(
                1
                for review in reviews.values()
                if review.next_due_at is None
                or as_utc(review.next_due_at) <= now
            ),
            "new_today": new_today,
            "new_limit": 0,
            "new_remaining": new_remaining,
            "fallback_remaining": fallback_remaining,
            "new_limit_reached": False,
            "unlimited": True,
            "reviewed_today": reviewed_today,
            "today_remaining": 0,
            "old_remaining": fallback_remaining,
            "total": len(all_ids),
            "caught_up": card is None,
            "ahead": fallback_remaining > 0,
            "next_due_at": future_due[0].isoformat() if future_due else None,
        }

    exposure = flashcard_queue.exposure_counts(
        db,
        user_id=user.id,
        source="official",
        day=today,
        card_ids=all_ids,
    )
    due_ids: list[str] = []
    new_ids: list[str] = []
    today_ids: list[str] = []
    old_ids: list[str] = []
    for concept_id in all_ids:
        review = reviews.get(concept_id)
        if review is None:
            new_ids.append(concept_id)
            continue
        due_now = review.next_due_at is None or as_utc(review.next_due_at) <= now
        if due_now:
            due_ids.append(concept_id)
            continue
        if int(exposure.get(concept_id, 0)) >= flashcard_queue.TODAY_EXPOSURE_LIMIT:
            continue
        if review.last_reviewed_at and shanghai_date(review.last_reviewed_at) == today:
            today_ids.append(concept_id)
        else:
            old_ids.append(concept_id)

    def due_key(concept_id: str):
        review = reviews.get(concept_id)
        return as_utc(review.next_due_at) if review and review.next_due_at else now

    def seen_key(concept_id: str):
        review = reviews.get(concept_id)
        return (
            as_utc(review.last_reviewed_at)
            if review and review.last_reviewed_at
            else now
        )

    due_ids.sort(key=due_key)
    today_ids.sort(key=seen_key)
    old_ids.sort(key=seen_key)
    due_ids = [concept_id for concept_id in due_ids if concept_id not in exclude_ids]
    new_ids = [concept_id for concept_id in new_ids if concept_id not in exclude_ids]
    today_ids = [concept_id for concept_id in today_ids if concept_id not in exclude_ids]
    old_ids = [concept_id for concept_id in old_ids if concept_id not in exclude_ids]

    new_remaining = len(new_ids) if unlimited_new else max(0, new_limit - new_today)
    new_candidates = new_ids[:new_remaining]

    # Everything learned and not yet exposed twice today, excluding the recent
    # window; used only when the primary pools cannot fill the batch.
    recycle_ids = sorted(
        (
            concept_id
            for concept_id in all_ids
            if reviews.get(concept_id)
            and (
                reviews[concept_id].next_due_at is None
                or as_utc(reviews[concept_id].next_due_at) > now
            )
            and int(exposure.get(concept_id, 0))
            < flashcard_queue.TODAY_EXPOSURE_LIMIT
            and concept_id not in exclude_ids
        ),
        key=seen_key,
    )

    selected = flashcard_queue.build_mixed_queue(
        due_ids=due_ids,
        new_ids=new_candidates,
        today_ids=today_ids,
        old_ids=old_ids,
        recycle_ids=recycle_ids,
        limit=limit,
    )

    # With a very small deck the recent window can hide every card. Fall back
    # to the least recently seen eligible card so the learner always has work.
    if not selected:
        fallback: list[str] = []
        if new_candidates:
            fallback.append(new_candidates[0])
        fallback_reviewed = sorted(
            (
                concept_id
                for concept_id in all_ids
                if reviews.get(concept_id)
                and (
                    reviews[concept_id].next_due_at is None
                    or as_utc(reviews[concept_id].next_due_at) > now
                )
                and int(exposure.get(concept_id, 0))
                < flashcard_queue.TODAY_EXPOSURE_LIMIT
            ),
            key=seen_key,
        )
        fallback.extend(fallback_reviewed)
        if fallback:
            selected = fallback[:limit]

    if start_concept_id and start_concept_id in known_ids:
        selected = [start_concept_id] + [
            concept_id for concept_id in selected if concept_id != start_concept_id
        ]
        selected = selected[:limit]

    details = {
        item["cluster_id"]: item
        for item in store.get_flashcard_concepts(selected)
    }
    due_set = set(due_ids)
    new_set = set(new_ids)
    today_set = set(today_ids)
    old_set = set(old_ids)
    cards = []
    for concept_id in selected:
        detail = details.get(concept_id)
        if detail is None:
            continue
        payload = _card_payload(detail, reviews.get(concept_id))
        if concept_id in due_set:
            payload["queue_reason"] = "due"
        elif concept_id in new_set:
            payload["queue_reason"] = "new"
        elif concept_id in today_set:
            payload["queue_reason"] = "today"
        elif concept_id in old_set:
            payload["queue_reason"] = "old"
        else:
            payload["queue_reason"] = "recycle"
        cards.append(payload)
    card = cards[0] if cards else None
    reason = card["queue_reason"] if card else None
    ahead = bool(cards) and any(
        item["queue_reason"] in {"today", "old", "recycle"} for item in cards
    )

    flashcard_queue.record_exposures(
        db,
        user_id=user.id,
        source="official",
        day=today,
        card_ids=selected,
    )
    db.commit()

    future_due = sorted(
        as_utc(review.next_due_at)
        for review in reviews.values()
        if review.next_due_at and as_utc(review.next_due_at) > now
    )
    return {
        "card": card,
        "cards": cards,
        "reason": reason,
        "due": len(due_ids),
        "new_today": new_today,
        "new_limit": new_limit,
        "new_remaining": new_remaining,
        "new_limit_reached": (not unlimited_new) and bool(new_ids) and new_remaining == 0,
        "unlimited": unlimited_new,
        "reviewed_today": reviewed_today,
        "today_remaining": len(today_ids),
        "old_remaining": len(old_ids),
        "total": len(all_ids),
        "caught_up": card is None,
        "ahead": ahead,
        "next_due_at": future_due[0].isoformat() if future_due else None,
    }


@router.get("/library")
def library_cards(
    unit_id: Optional[str] = None,
    limit: int = Query(default=30, ge=1, le=100),
    offset: int = Query(default=0, ge=0, le=10000),
    store: ContentStore = Depends(get_store),
    user: User = Depends(get_current_user),
):
    """Browse every flashcard without reading or writing review state.

    The vocabulary library is a reference browser, not a study queue. It
    returns the same card payload as study screens but deliberately does not
    touch ``flashcard_reviews``.
    """
    pool = _pool_for(store, unit_id=unit_id)
    total = len(pool)
    page = pool[offset : offset + limit]
    details = {
        item["cluster_id"]: item
        for item in store.get_flashcard_concepts(
            [str(item["cluster_id"]) for item in page]
        )
    }
    cards = [
        _card_payload(details[str(item["cluster_id"])], None)
        for item in page
        if str(item["cluster_id"]) in details
    ]
    return {
        "cards": cards,
        "total": total,
        "limit": limit,
        "offset": offset,
        "has_more": offset + len(page) < total,
    }


@router.get("/unfamiliar")
def unfamiliar_cards(
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0, le=10000),
    db: Session = Depends(get_db),
    store: ContentStore = Depends(get_store),
    user: User = Depends(get_current_user),
):
    """Cards whose latest rating is ``again`` — still unfamiliar right now.

    This is a current-state list, not a history: rating a card ``known``
    updates ``last_rating`` and removes it from the result. Reviews that
    point at concepts no longer present in the active content release are
    ignored so the count matches what the study queue can serve.
    """
    pool_ids = {str(item["cluster_id"]) for item in store.flashcard_pool()}
    rows = [
        row
        for row in db.scalars(
            select(FlashcardReview).where(
                FlashcardReview.user_id == user.id,
                FlashcardReview.last_rating == "again",
            )
        )
        if str(row.concept_id) in pool_ids
    ]
    rows.sort(
        key=lambda row: (
            -as_utc(row.last_reviewed_at or row.updated_at).timestamp(),
            str(row.concept_id),
        )
    )
    total = len(rows)
    page = rows[offset : offset + limit]
    details = {
        item["cluster_id"]: item
        for item in store.get_flashcard_concepts([row.concept_id for row in page])
    }
    cards: list[dict[str, Any]] = []
    for row in page:
        detail = details.get(row.concept_id)
        if detail is None:
            continue
        payload = _card_payload(detail, row)
        payload["last_reviewed_at"] = (
            as_utc(row.last_reviewed_at).isoformat(timespec="milliseconds")
            if row.last_reviewed_at
            else None
        )
        cards.append(payload)
    return {
        "cards": cards,
        "total": total,
        "limit": limit,
        "offset": offset,
        "has_more": offset + len(cards) < total,
    }


@router.get("/activity")
def activity(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    return flashcard_activity.activity(db, user.id)


@router.get("/search")
def search_cards(
    q: str = Query(default="", max_length=120),
    limit: int = Query(default=20, ge=1, le=50),
    db: Session = Depends(get_db),
    store: ContentStore = Depends(get_store),
    user: User = Depends(get_current_user),
):
    """Search official concept cards and the caller's personal cards.

    The two sources are merged and ranked together so an exact personal-card
    match is not pushed below official cards that merely mention the keyword.
    """
    query = q.strip()
    if not query:
        return {"cards": [], "total": 0, "has_more": False, "query": ""}

    official = [
        _search_payload(
            source="official",
            card_id=detail["cluster_id"],
            term=detail.get("canonical_name") or "",
            definition=detail.get("plain_en") or "",
            quote=detail.get("definition_quote") or "",
            topic=detail.get("topic"),
            ap_unit=detail.get("ap_unit"),
            book_title=detail.get("book_title"),
            section_heading=detail.get("section_heading"),
            ipa=detail.get("ipa"),
            audio_url=detail.get("audio_url"),
            weight=float(detail.get("weight") or 0),
            stars=_stars(float(detail.get("weight") or 0)),
        )
        for detail in store.search_flashcard_concepts(query, limit + 1)
    ]

    escaped = query.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    like = f"%{escaped}%"
    custom_rows = list(
        db.scalars(
            select(UserFlashcard)
            .where(
                UserFlashcard.user_id == user.id,
                or_(
                    UserFlashcard.term.ilike(like, escape="\\"),
                    UserFlashcard.short_meaning.ilike(like, escape="\\"),
                    UserFlashcard.detail_meaning.ilike(like, escape="\\"),
                ),
            )
            .order_by(UserFlashcard.updated_at.desc())
            .limit(limit + 1)
        )
    )
    custom = [
        _search_payload(
            source="custom",
            card_id=card.id,
            term=card.term,
            definition=card.short_meaning,
            quote=card.detail_meaning or "",
        )
        for card in custom_rows
    ]

    ranked = sorted(
        [
            (_match_rank(item["term"], query), 0, item)
            for item in official
        ]
        + [
            (_match_rank(item["term"], query), 1, item)
            for item in custom
        ],
        key=lambda entry: (entry[0], entry[1]),
    )
    cards = [entry[2] for entry in ranked[:limit]]
    return {
        "cards": cards,
        "total": len(cards),
        "has_more": len(ranked) > limit,
        "query": query,
    }


@router.post("/{concept_id}/review")
def review_card(
    concept_id: str,
    body: FlashcardReviewRequest,
    db: Session = Depends(get_db),
    store: ContentStore = Depends(get_store),
    user: User = Depends(get_current_user),
):
    detail = store.get_flashcard_concepts([concept_id])
    if not detail:
        raise AppError(404, "CARD_NOT_FOUND", "卡片不存在")
    now = utcnow()
    review = db.get(FlashcardReview, (user.id, concept_id))
    if not review:
        review = FlashcardReview(
            user_id=user.id,
            concept_id=concept_id,
            box=0,
            seen_count=0,
            known_count=0,
            created_at=now,
        )
        db.add(review)

    same_day_repeat = bool(
        review.last_reviewed_at
        and shanghai_date(review.last_reviewed_at) == shanghai_date(now)
    )
    if body.rating == "known":
        if (review.box or 0) == 0 and (review.known_count or 0) == 0:
            # First success for a brand-new card: bring it back later today
            # before promoting it to the 1-day box.
            review.next_due_at = now + timedelta(minutes=SAME_DAY_MINUTES)
        elif same_day_repeat and (review.box or 0) > 0:
            # A same-day reinforcement must not advance the interval twice.
            pass
        else:
            review.box = min(5, (review.box or 0) + 1)
            review.next_due_at = now + timedelta(days=BOX_DAYS[review.box])
        review.known_count += 1
    else:
        # A lapse is due immediately; the client's recent-card window keeps it
        # out of the next few cards before the due queue can pick it again.
        review.box = 0
        review.next_due_at = now + timedelta(minutes=AGAIN_MINUTES)

    review.seen_count += 1
    review.last_rating = body.rating
    review.last_reviewed_at = now
    review.updated_at = now
    flashcard_activity.record_review_day(db, user.id, body.rating)
    db.commit()
    return {
        "concept_id": concept_id,
        "rating": body.rating,
        "box": review.box,
        "seen_count": review.seen_count,
        "known_count": review.known_count,
        "last_reviewed_at": review.last_reviewed_at,
        "next_due_at": review.next_due_at,
    }
