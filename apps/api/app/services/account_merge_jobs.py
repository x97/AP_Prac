from __future__ import annotations

import logging
from datetime import timedelta
from typing import Any, Optional

from sqlalchemy import select, update

from app.core.db import SessionLocal
from app.core.time import utcnow
from app.services import account_merge
from app.users.models import AccountMergeJob, User

logger = logging.getLogger("services.account_merge_jobs")

MAX_ATTEMPTS = 3
STALE_RUNNING = timedelta(minutes=15)


def enqueue_merge_job(
    db,
    *,
    source_user_id: str,
    target_user_id: str,
    wordbook_items: Optional[list[dict[str, Any]]] = None,
) -> AccountMergeJob:
    """Create (or reuse) the durable merge job for a source account."""
    existing = db.scalar(
        select(AccountMergeJob).where(
            AccountMergeJob.source_user_id == source_user_id,
            AccountMergeJob.target_user_id == target_user_id,
            AccountMergeJob.status.in_(("pending", "running")),
        )
    )
    if existing:
        return existing
    job = AccountMergeJob(
        source_user_id=source_user_id,
        target_user_id=target_user_id,
        wordbook_items=wordbook_items or [],
        status="pending",
    )
    db.add(job)
    db.flush()
    return job


def process_merge_job(job_id: str) -> bool:
    """Claim and execute one merge job. Safe to call from several processes."""
    now = utcnow()
    with SessionLocal() as db:
        claimed = db.execute(
            update(AccountMergeJob)
            .where(
                AccountMergeJob.id == job_id,
                AccountMergeJob.status == "pending",
            )
            .values(
                status="running",
                attempts=AccountMergeJob.attempts + 1,
                started_at=now,
                error=None,
            )
        )
        db.commit()
        if int(claimed.rowcount or 0) != 1:
            return False

        job = db.get(AccountMergeJob, job_id)
        if not job:
            return False
        source = db.get(User, job.source_user_id)
        target = db.get(User, job.target_user_id)
        if not source or not target or target.status != "active":
            job.status = "failed"
            job.error = "source or target account is unavailable"
            job.finished_at = utcnow()
            db.commit()
            return False

        try:
            counts = account_merge.merge_users(db, source, target)
            counts["wordbook_uploaded"] = account_merge.merge_wordbook_items(
                db, target.id, job.wordbook_items or []
            )
            db.commit()
        except Exception as exc:  # noqa: BLE001
            db.rollback()
            failed = db.get(AccountMergeJob, job_id)
            if failed:
                failed.status = "failed"
                failed.error = str(exc)[:2000]
                failed.finished_at = utcnow()
                db.commit()
            logger.exception("account merge job %s failed", job_id)
            return False

        job = db.get(AccountMergeJob, job_id)
        if job:
            job.status = "completed"
            job.error = None
            job.finished_at = utcnow()
            db.commit()
        logger.info("account merge job %s completed: %s", job_id, counts)
        return True


def process_pending_merge_jobs(limit: int = 10) -> int:
    """Recover stale claims and process pending jobs (used by the worker)."""
    cutoff = utcnow() - STALE_RUNNING
    with SessionLocal() as db:
        db.execute(
            update(AccountMergeJob)
            .where(
                AccountMergeJob.status == "running",
                AccountMergeJob.started_at.is_not(None),
                AccountMergeJob.started_at < cutoff,
            )
            .values(status="pending")
        )
        db.execute(
            update(AccountMergeJob)
            .where(
                AccountMergeJob.status == "failed",
                AccountMergeJob.attempts < MAX_ATTEMPTS,
            )
            .values(status="pending")
        )
        db.commit()
        ids = list(
            db.scalars(
                select(AccountMergeJob.id)
                .where(
                    AccountMergeJob.status == "pending",
                    AccountMergeJob.attempts < MAX_ATTEMPTS,
                )
                .order_by(AccountMergeJob.created_at)
                .limit(limit)
            )
        )
    processed = 0
    for job_id in ids:
        if process_merge_job(job_id):
            processed += 1
    return processed
