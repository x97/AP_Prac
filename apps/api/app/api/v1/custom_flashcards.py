from __future__ import annotations

from datetime import timedelta
from typing import Any, Literal, Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.v1.schemas import (
    FlashcardReviewRequest,
    UserFlashcardCreate,
    UserFlashcardPatch,
)
from app.core.db import get_db
from app.core.deps import get_current_user
from app.core.errors import AppError
from app.core.time import as_utc, shanghai_date, utcnow
from app.services import flashcard_activity, flashcard_queue
from app.users.models import User, UserFlashcard

router = APIRouter(prefix="/flashcards/custom", tags=["flashcards"])

MAX_CUSTOM_CARDS = 200
# Keep the user-card schedule identical to the official concept cards.
BOX_DAYS = {1: 1, 2: 2, 3: 4, 4: 7, 5: 15}
AGAIN_MINUTES = 10
SAME_DAY_MINUTES = 30


def _manage_payload(card: UserFlashcard) -> dict[str, Any]:
    return {
        "id": card.id,
        "term": card.term,
        "short_meaning": card.short_meaning,
        "detail_meaning": card.detail_meaning or "",
        "box": card.box,
        "seen_count": card.seen_count,
        "known_count": card.known_count,
        "last_rating": card.last_rating,
        "last_reviewed_at": card.last_reviewed_at,
        "next_due_at": card.next_due_at,
        "created_at": card.created_at,
        "updated_at": card.updated_at,
    }


def _study_payload(card: UserFlashcard) -> dict[str, Any]:
    """Match the official card shape so the study UI can be reused."""
    return {
        "concept_id": card.id,
        "term": card.term,
        "ipa": None,
        "audio_url": None,
        "definition": card.short_meaning,
        "quote": card.detail_meaning or "",
        "topic": "My Cards",
        "ap_unit": None,
        "book_title": None,
        "section_heading": None,
        "weight": 0,
        "weight_tier": None,
        "stars": 0,
        "box": card.box,
        "seen_count": card.seen_count,
        "known_count": card.known_count,
        "last_rating": card.last_rating,
        "next_due_at": card.next_due_at,
    }


def _clean_text(value: str) -> str:
    return value.strip()


def _get_owned_card(db: Session, user: User, card_id: str) -> UserFlashcard:
    card = db.get(UserFlashcard, card_id)
    if not card or card.user_id != user.id:
        raise AppError(404, "CARD_NOT_FOUND", "记忆卡片不存在")
    return card


@router.get("")
def list_cards(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    cards = list(
        db.scalars(
            select(UserFlashcard)
            .where(UserFlashcard.user_id == user.id)
            .order_by(UserFlashcard.updated_at.desc())
        )
    )
    return {
        "cards": [_manage_payload(card) for card in cards],
        "total": len(cards),
        "limit": MAX_CUSTOM_CARDS,
    }


@router.post("")
def create_card(
    body: UserFlashcardCreate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    term = _clean_text(body.term)
    short_meaning = _clean_text(body.short_meaning)
    detail_meaning = _clean_text(body.detail_meaning)
    if not term or not short_meaning:
        raise AppError(400, "CARD_FIELDS_REQUIRED", "卡片名称和简短意思不能为空")

    total = (
        db.scalar(
            select(func.count()).select_from(UserFlashcard).where(UserFlashcard.user_id == user.id)
        )
        or 0
    )
    if total >= MAX_CUSTOM_CARDS:
        raise AppError(
            409,
            "FLASHCARD_LIMIT",
            f"最多创建 {MAX_CUSTOM_CARDS} 张自定义记忆卡片",
        )

    now = utcnow()
    card = UserFlashcard(
        user_id=user.id,
        term=term,
        short_meaning=short_meaning,
        detail_meaning=detail_meaning,
        box=0,
        seen_count=0,
        known_count=0,
        created_at=now,
        updated_at=now,
    )
    db.add(card)
    db.commit()
    db.refresh(card)
    return _manage_payload(card)


@router.get("/deck")
def get_deck(
    limit: int = Query(default=20, ge=1, le=50),
    scope: Literal["all", "today"] = Query(default="all"),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    cards = list(
        db.scalars(
            select(UserFlashcard)
            .where(UserFlashcard.user_id == user.id)
            .order_by(UserFlashcard.created_at.asc())
        )
    )
    now = utcnow()
    if scope == "today":
        today = shanghai_date(now)
        today_cards = [
            card
            for card in cards
            if card.last_reviewed_at
            and shanghai_date(card.last_reviewed_at) == today
        ]
        today_cards.sort(key=lambda card: as_utc(card.last_reviewed_at))
        chosen = today_cards[:limit]
        return {
            "cards": [_study_payload(card) for card in chosen],
            "stats": {
                "total": len(today_cards),
                "due": len(today_cards),
                "new": 0,
                "reviewed": sum(1 for card in cards if card.seen_count > 0),
            },
            "ahead": False,
            "scope": "today",
        }

    due: list[UserFlashcard] = []
    new: list[UserFlashcard] = []
    for card in cards:
        if card.next_due_at is None:
            new.append(card)
        elif as_utc(card.next_due_at) <= now:
            due.append(card)

    due.sort(key=lambda card: as_utc(card.next_due_at) if card.next_due_at else now)
    chosen = (due + new)[:limit]
    ahead = False
    if len(chosen) < limit:
        chosen_ids = {card.id for card in chosen}
        rest = [card for card in cards if card.id not in chosen_ids]
        rest.sort(key=lambda card: as_utc(card.next_due_at) if card.next_due_at else now)
        fill = rest[: limit - len(chosen)]
        chosen.extend(fill)
        ahead = bool(fill)

    reviewed = sum(1 for card in cards if card.seen_count > 0)
    return {
        "cards": [_study_payload(card) for card in chosen],
        "stats": {
            "total": len(cards),
            "due": len(due),
            "new": len(new),
            "reviewed": reviewed,
        },
        "ahead": ahead,
    }


@router.get("/next")
def next_card(
    limit: int = Query(default=1, ge=1, le=100),
    mode: Literal["mixed", "review", "new"] = Query(default="mixed"),
    start_id: Optional[str] = Query(default=None),
    exclude: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Mixed continuous queue for a user's own cards."""
    cards = list(
        db.scalars(
            select(UserFlashcard)
            .where(UserFlashcard.user_id == user.id)
            .order_by(UserFlashcard.created_at.asc())
        )
    )
    now = utcnow()
    today = shanghai_date(now)
    reviewed_today = 0
    for card in cards:
        if card.last_reviewed_at and shanghai_date(card.last_reviewed_at) == today:
            reviewed_today += 1
    exclude_ids = {
        part.strip() for part in (exclude or "").split(",") if part.strip()
    }
    if mode in ("review", "new"):
        new_cards = [
            card for card in cards if card.next_due_at is None
        ]
        new_ids = [
            card.id for card in new_cards if card.id not in exclude_ids
        ]
        reasons: dict[str, str] = {}
        fallback_remaining = 0
        if mode == "review":
            selected_cards = sorted(
                (
                    card
                    for card in cards
                    if card.next_due_at is not None
                    and as_utc(card.next_due_at) <= now
                ),
                key=lambda card: as_utc(card.next_due_at),
            )
            selected_cards = [
                card
                for card in selected_cards
                if card.id not in exclude_ids
            ][:limit]
            reasons = {card.id: "due" for card in selected_cards}
            new_remaining = len(new_ids)
            fallback_remaining = sum(
                1
                for card in cards
                if card.id not in exclude_ids
                and (card.next_due_at is not None or card.seen_count > 0)
            )
        else:
            allowed_new = set(new_ids)
            selected_cards = [
                card for card in new_cards if card.id in allowed_new
            ][:limit]
            reasons = {card.id: "new" for card in selected_cards}
            new_remaining = max(0, len(new_ids) - len(selected_cards))
            selected_ids = {card.id for card in selected_cards}
            old_candidates = sorted(
                (
                    card
                    for card in cards
                    if card.next_due_at is not None
                    and card.id not in exclude_ids
                    and card.id not in selected_ids
                ),
                key=lambda card: (
                    as_utc(card.last_reviewed_at)
                    if card.last_reviewed_at
                    else now
                ),
            )
            fill = [] if selected_cards else old_candidates[:limit]
            selected_cards.extend(fill)
            reasons.update({card.id: "old" for card in fill})
            fallback_remaining = len(old_candidates) - len(fill)
        if start_id:
            pinned = next((card for card in cards if card.id == start_id), None)
            if pinned is not None:
                selected_cards = [pinned] + [
                    card for card in selected_cards if card.id != pinned.id
                ]
                selected_cards = selected_cards[:limit]
                if pinned.next_due_at is None:
                    reasons[pinned.id] = "new"
                elif as_utc(pinned.next_due_at) <= now:
                    reasons[pinned.id] = "due"
                else:
                    reasons[pinned.id] = "shared"
        payloads = []
        for card in selected_cards:
            payload = _study_payload(card)
            payload["queue_reason"] = reasons.get(card.id, "new")
            payloads.append(payload)
        future_due = sorted(
            as_utc(card.next_due_at)
            for card in cards
            if card.next_due_at and as_utc(card.next_due_at) > now
        )
        return {
            "card": payloads[0] if payloads else None,
            "cards": payloads,
            "reason": payloads[0]["queue_reason"] if payloads else None,
            "mode": mode,
            "due": sum(
                1
                for card in cards
                if card.next_due_at is not None
                and as_utc(card.next_due_at) <= now
            ),
            "new_today": 0,
            "new_limit": 0,
            "new_remaining": new_remaining,
            "fallback_remaining": fallback_remaining,
            "new_limit_reached": False,
            "reviewed_today": reviewed_today,
            "today_remaining": 0,
            "old_remaining": fallback_remaining,
            "total": len(cards),
            "caught_up": not payloads,
            "ahead": fallback_remaining > 0,
            "next_due_at": future_due[0].isoformat() if future_due else None,
        }

    exposure = flashcard_queue.exposure_counts(
        db,
        user_id=user.id,
        source="custom",
        day=today,
        card_ids=[card.id for card in cards],
    )
    due: list[UserFlashcard] = []
    new: list[UserFlashcard] = []
    today_cards: list[UserFlashcard] = []
    old_cards: list[UserFlashcard] = []
    for card in cards:
        if card.next_due_at is None:
            new.append(card)
            continue
        if as_utc(card.next_due_at) <= now:
            due.append(card)
            continue
        if int(exposure.get(card.id, 0)) >= flashcard_queue.TODAY_EXPOSURE_LIMIT:
            continue
        if card.last_reviewed_at and shanghai_date(card.last_reviewed_at) == today:
            today_cards.append(card)
        else:
            old_cards.append(card)

    def due_key(card: UserFlashcard):
        return as_utc(card.next_due_at) if card.next_due_at else now

    def seen_key(card: UserFlashcard):
        return as_utc(card.last_reviewed_at) if card.last_reviewed_at else now

    due.sort(key=due_key)
    today_cards.sort(key=seen_key)
    old_cards.sort(key=seen_key)
    by_id = {card.id: card for card in cards}
    due_ids = [card.id for card in due if card.id not in exclude_ids]
    new_ids = [card.id for card in new if card.id not in exclude_ids]
    today_ids = [card.id for card in today_cards if card.id not in exclude_ids]
    old_ids = [card.id for card in old_cards if card.id not in exclude_ids]
    recycle_ids = sorted(
        (
            card.id
            for card in cards
            if card.next_due_at
            and as_utc(card.next_due_at) > now
            and int(exposure.get(card.id, 0))
            < flashcard_queue.TODAY_EXPOSURE_LIMIT
            and card.id not in exclude_ids
        ),
        key=lambda card_id: seen_key(by_id[card_id]),
    )
    selected = flashcard_queue.build_mixed_queue(
        due_ids=due_ids,
        new_ids=new_ids,
        today_ids=today_ids,
        old_ids=old_ids,
        recycle_ids=recycle_ids,
        limit=limit,
    )
    if not selected:
        fallback = new_ids[:1]
        fallback_reviewed = sorted(
            (
                card.id
                for card in cards
                if card.next_due_at
                and as_utc(card.next_due_at) > now
                and int(exposure.get(card.id, 0))
                < flashcard_queue.TODAY_EXPOSURE_LIMIT
            ),
            key=lambda card_id: seen_key(by_id[card_id]),
        )
        fallback.extend(fallback_reviewed)
        if fallback:
            selected = fallback[:limit]
    if start_id:
        pinned = next((card for card in cards if card.id == start_id), None)
        if pinned is not None:
            selected = [pinned.id] + [
                card_id for card_id in selected if card_id != pinned.id
            ]
            selected = selected[:limit]
    due_set = set(due_ids)
    new_set = set(new_ids)
    today_set = set(today_ids)
    old_set = set(old_ids)
    payloads = []
    for card_id in selected:
        card = by_id.get(card_id)
        if card is None:
            continue
        payload = _study_payload(card)
        if card_id in due_set:
            payload["queue_reason"] = "due"
        elif card_id in new_set:
            payload["queue_reason"] = "new"
        elif card_id in today_set:
            payload["queue_reason"] = "today"
        elif card_id in old_set:
            payload["queue_reason"] = "old"
        else:
            payload["queue_reason"] = "recycle"
        payloads.append(payload)
    future_due = sorted(
        as_utc(card.next_due_at)
        for card in cards
        if card.next_due_at and as_utc(card.next_due_at) > now
    )
    flashcard_queue.record_exposures(
        db,
        user_id=user.id,
        source="custom",
        day=today,
        card_ids=selected,
    )
    db.commit()
    ahead = bool(payloads) and any(
        item["queue_reason"] in {"today", "old", "recycle"} for item in payloads
    )
    return {
        "card": payloads[0] if payloads else None,
        "cards": payloads,
        "reason": payloads[0]["queue_reason"] if payloads else None,
        "due": len(due_ids),
        "new_today": 0,
        "new_limit": len(new),
        "new_remaining": len(new_ids),
        "new_limit_reached": False,
        "reviewed_today": reviewed_today,
        "today_remaining": len(today_ids),
        "old_remaining": len(old_ids),
        "total": len(cards),
        "caught_up": not payloads,
        "ahead": ahead,
        "next_due_at": future_due[0].isoformat() if future_due else None,
    }


@router.patch("/{card_id}")
def update_card(
    card_id: str,
    body: UserFlashcardPatch,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    card = _get_owned_card(db, user, card_id)
    updates = body.model_dump(exclude_unset=True)
    if "term" in updates and updates["term"] is not None:
        term = _clean_text(updates["term"])
        if not term:
            raise AppError(400, "CARD_FIELDS_REQUIRED", "卡片名称不能为空")
        card.term = term
    if "short_meaning" in updates and updates["short_meaning"] is not None:
        short_meaning = _clean_text(updates["short_meaning"])
        if not short_meaning:
            raise AppError(400, "CARD_FIELDS_REQUIRED", "简短意思不能为空")
        card.short_meaning = short_meaning
    if "detail_meaning" in updates and updates["detail_meaning"] is not None:
        card.detail_meaning = _clean_text(updates["detail_meaning"])
    card.updated_at = utcnow()
    db.commit()
    db.refresh(card)
    return _manage_payload(card)


@router.delete("/{card_id}")
def delete_card(
    card_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    card = _get_owned_card(db, user, card_id)
    db.delete(card)
    db.commit()
    return {"ok": True, "id": card_id}


@router.post("/{card_id}/review")
def review_card(
    card_id: str,
    body: FlashcardReviewRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    card = _get_owned_card(db, user, card_id)
    now = utcnow()
    same_day_repeat = bool(
        card.last_reviewed_at
        and shanghai_date(card.last_reviewed_at) == shanghai_date(now)
    )
    if body.rating == "known":
        if (card.box or 0) == 0 and (card.known_count or 0) == 0:
            # Same-day reinforcement for a brand-new custom card.
            card.next_due_at = now + timedelta(minutes=SAME_DAY_MINUTES)
        elif same_day_repeat and (card.box or 0) > 0:
            # Do not advance the interval twice in one day.
            pass
        else:
            card.box = min(5, (card.box or 0) + 1)
            card.next_due_at = now + timedelta(days=BOX_DAYS[card.box])
        card.known_count += 1
    else:
        card.box = 0
        card.next_due_at = now + timedelta(minutes=AGAIN_MINUTES)

    card.seen_count += 1
    card.last_rating = body.rating
    card.last_reviewed_at = now
    card.updated_at = now
    flashcard_activity.record_review_day(db, user.id, body.rating)
    db.commit()
    return {
        "concept_id": card.id,
        "rating": body.rating,
        "box": card.box,
        "seen_count": card.seen_count,
        "known_count": card.known_count,
        "last_reviewed_at": card.last_reviewed_at,
        "next_due_at": card.next_due_at,
    }
