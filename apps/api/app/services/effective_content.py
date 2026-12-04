from __future__ import annotations

import json
import os
import shutil
import sqlite3
import time
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any, Iterable

from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.services import admin_overlay

SUBJECT_ID = "psychology"
MARKER_COLUMNS = ("admin_origin", "admin_updated_at")
MARKER_TABLES = {
    "exam": ("papers", "questions", "options"),
    "knowledge": (
        "concept_clusters",
        "knowledge_points",
        "question_concept_links",
        "question_kp_links",
    ),
}


def _manifest(path: Path) -> dict[str, Any]:
    try:
        return json.loads((path / "release.json").read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}


def _release_id(base: Path) -> str:
    payload = _manifest(base)
    return str(payload.get("release_id") or base.name)


def _body(conn: sqlite3.Connection, table: str) -> list[str]:
    return [str(row[1]) for row in conn.execute(f"PRAGMA table_info({table})")]


def _ensure_marker_columns(conn: sqlite3.Connection, table: str) -> None:
    cols = set(_body(conn, table))
    if not cols:
        return
    for column in MARKER_COLUMNS:
        if column not in cols:
            conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} TEXT")


def _copy_db(source: Path, target: Path) -> None:
    src = sqlite3.connect(f"file:{source}?mode=ro", uri=True)
    dst = sqlite3.connect(str(target))
    try:
        src.backup(dst)
    finally:
        dst.close()
        src.close()


def _insert(conn: sqlite3.Connection, table: str, data: dict[str, Any]) -> None:
    cols = set(_body(conn, table))
    payload = {key: value for key, value in data.items() if key in cols}
    if not payload:
        return
    keys = list(payload)
    placeholders = ",".join("?" for _ in keys)
    conn.execute(
        f"INSERT INTO {table} ({','.join(keys)}) VALUES ({placeholders})",
        [payload[key] for key in keys],
    )


def _update(
    conn: sqlite3.Connection,
    table: str,
    key_column: str,
    key_value: Any,
    data: dict[str, Any],
) -> bool:
    cols = set(_body(conn, table))
    payload = {
        key: value
        for key, value in data.items()
        if key in cols and key != key_column
    }
    if not payload:
        return False
    assignments = ", ".join(f"{key}=?" for key in payload)
    cur = conn.execute(
        f"UPDATE {table} SET {assignments} WHERE {key_column}=?",
        [payload[key] for key in payload] + [key_value],
    )
    return cur.rowcount > 0


def _upsert_entity(
    conn: sqlite3.Connection,
    table: str,
    key_column: str,
    data: dict[str, Any],
    origin: str,
    now: str,
) -> None:
    payload = {
        **data,
        "admin_origin": origin,
        "admin_updated_at": now,
    }
    if not _update(conn, table, key_column, data.get(key_column), payload):
        _insert(conn, table, payload)


def _apply_papers(conn: sqlite3.Connection, records: Iterable[Any], now: str) -> None:
    for row in records:
        if row.origin == admin_overlay.ORIGIN_DELETED:
            continue
        data = dict(row.data or {})
        _upsert_entity(conn, "papers", "paper_id", data, row.origin, now)


def _apply_options(
    conn: sqlite3.Connection,
    question_id: str,
    options: list[Any],
    origin: str,
    now: str,
) -> None:
    """Update options in place so option-level assets keep their FK targets.

    The previous delete-and-reinsert approach failed when an option had an
    image asset: ``assets`` references ``options(question_id, option_label)``,
    so deleting the option row violated the foreign key. Updating by label
    preserves the images; only options removed from the question are deleted,
    together with their option-level assets.
    """
    desired: dict[str, dict[str, Any]] = {}
    for sort_order, option in enumerate(options, start=1):
        if not isinstance(option, dict):
            continue
        label = str(option.get("label") or "").strip().upper()
        if not label:
            continue
        desired[label] = {
            "content": str(option.get("content") or ""),
            "sort_order": int(option.get("sort_order") or sort_order),
            "is_correct": 1 if option.get("is_correct") else 0,
            "explanation": option.get("explanation"),
            "ai_explanation": option.get("ai_explanation"),
        }

    existing_labels = {
        str(row[0])
        for row in conn.execute(
            "SELECT label FROM options WHERE question_id=?", (question_id,)
        )
    }
    removed = sorted(existing_labels - set(desired))
    if removed:
        placeholders = ",".join("?" for _ in removed)
        conn.execute(
            f"DELETE FROM assets WHERE question_id=? "
            f"AND option_label IN ({placeholders})",
            (question_id, *removed),
        )
        conn.execute(
            f"DELETE FROM options WHERE question_id=? "
            f"AND label IN ({placeholders})",
            (question_id, *removed),
        )

    for label, payload in desired.items():
        updated = conn.execute(
            """
            UPDATE options
            SET content=?, sort_order=?, is_correct=?, explanation=?,
                ai_explanation=?, admin_origin=?, admin_updated_at=?
            WHERE question_id=? AND label=?
            """,
            (
                payload["content"],
                payload["sort_order"],
                payload["is_correct"],
                payload["explanation"],
                payload["ai_explanation"],
                origin,
                now,
                question_id,
                label,
            ),
        ).rowcount
        if not updated:
            _insert(
                conn,
                "options",
                {
                    "question_id": question_id,
                    "label": label,
                    **payload,
                    "admin_origin": origin,
                    "admin_updated_at": now,
                },
            )


def _apply_question_assets(
    conn: sqlite3.Connection, records: Iterable[Any], now: str
) -> None:
    """Apply one admin override for a question-level figure/table asset."""
    for row in records:
        if row.origin == admin_overlay.ORIGIN_DELETED:
            continue
        data = dict(row.data or {})
        question_id = str(data.get("question_id") or "")
        role = str(data.get("role") or "").strip()
        path = str(data.get("path") or "").strip()
        if not question_id or role not in ("figure", "table") or not path:
            continue
        exists = conn.execute(
            "SELECT 1 FROM questions WHERE question_id=?", (question_id,)
        ).fetchone()
        if not exists:
            continue
        conn.execute(
            "DELETE FROM assets WHERE question_id=? AND option_label IS NULL AND kind=?",
            (question_id, role),
        )
        payload = {
            "asset_id": f"admin-asset-{question_id}-{role}",
            "question_id": question_id,
            "option_label": None,
            "kind": role,
            "path": path,
            "page": data.get("page"),
            "bbox": data.get("bbox"),
            "description": data.get("description"),
            "title": data.get("title"),
        }
        cols = set(_body(conn, "assets"))
        _insert(conn, "assets", {k: v for k, v in payload.items() if k in cols})


def _apply_practice_placements(
    conn: sqlite3.Connection, records: Iterable[Any], now: str
) -> None:
    """Move a unit-practice question to one target unit/topic."""
    for row in records:
        if row.origin == admin_overlay.ORIGIN_DELETED:
            continue
        data = dict(row.data or {})
        question_id = str(data.get("question_id") or row.entity_id or "")
        unit_id = str(data.get("unit_id") or "").strip()
        topic_id = str(data.get("topic_id") or "").strip()
        if not question_id or not unit_id or not topic_id or unit_id == "0":
            continue
        question = conn.execute(
            "SELECT paper_id, section, number FROM questions WHERE question_id=?",
            (question_id,),
        ).fetchone()
        group = conn.execute(
            """
            SELECT bundle_paper_id FROM practice_groups
            WHERE subject_id=? AND unit_id=? AND bundle_paper_id IS NOT NULL
            LIMIT 1
            """,
            (row.subject_id, unit_id),
        ).fetchone()
        topic = conn.execute(
            "SELECT topic_id FROM practice_topics WHERE topic_id=? AND unit_id=?",
            (topic_id, unit_id),
        ).fetchone()
        if not question or not group or not topic:
            continue
        bundle_paper_id = str(group["bundle_paper_id"])

        conn.execute(
            """
            DELETE FROM paper_question_map
            WHERE question_id=?
              AND paper_id IN (
                SELECT bundle_paper_id FROM practice_groups
                WHERE subject_id=? AND bundle_paper_id IS NOT NULL
              )
            """,
            (question_id, row.subject_id),
        )
        sort_order = conn.execute(
            "SELECT COALESCE(MAX(sort_order), 0) + 1 FROM paper_question_map WHERE paper_id=?",
            (bundle_paper_id,),
        ).fetchone()[0]
        conn.execute(
            """
            INSERT INTO paper_question_map
              (paper_id, question_id, source_paper_id, section, number, sort_order)
            VALUES (?,?,?,?,?,?)
            """,
            (
                bundle_paper_id,
                question_id,
                question["paper_id"],
                question["section"],
                question["number"],
                sort_order,
            ),
        )

        conn.execute(
            "DELETE FROM practice_topic_questions WHERE question_id=?",
            (question_id,),
        )
        topic_order = conn.execute(
            "SELECT COALESCE(MAX(sort_order), 0) + 1 "
            "FROM practice_topic_questions WHERE topic_id=?",
            (topic_id,),
        ).fetchone()[0]
        conn.execute(
            """
            INSERT INTO practice_topic_questions
              (topic_id, question_id, is_primary, sort_order)
            VALUES (?,?,1,?)
            """,
            (topic_id, question_id, topic_order),
        )

    conn.execute(
        """
        UPDATE practice_topics
        SET question_count = (
          SELECT COUNT(*) FROM practice_topic_questions ptq
          WHERE ptq.topic_id = practice_topics.topic_id
        )
        """
    )


def _apply_questions(conn: sqlite3.Connection, records: Iterable[Any], now: str) -> None:
    for row in records:
        if row.origin == admin_overlay.ORIGIN_DELETED:
            question_id = str((row.data or {}).get("question_id") or row.entity_id)
            # Delete children before the question; assets reference both the
            # question and its option labels.
            conn.execute("DELETE FROM assets WHERE question_id=?", (question_id,))
            conn.execute("DELETE FROM options WHERE question_id=?", (question_id,))
            conn.execute("DELETE FROM questions WHERE question_id=?", (question_id,))
            continue
        data = dict(row.data or {})
        question_id = str(data.get("question_id") or row.entity_id)
        data["question_id"] = question_id
        _upsert_entity(conn, "questions", "question_id", data, row.origin, now)
        options = data.get("options")
        if isinstance(options, list):
            _apply_options(conn, question_id, options, row.origin, now)
        cols = set(_body(conn, "question_display"))
        if cols:
            existing_display = conn.execute(
                "SELECT display_number FROM question_display WHERE question_id=?",
                (question_id,),
            ).fetchone()
            display_number = int(
                data.get("display_number")
                or (existing_display[0] if existing_display else 0)
                or data.get("number")
                or 0
            )
            if display_number:
                conn.execute(
                    "DELETE FROM question_display WHERE question_id=?", (question_id,)
                )
                _insert(
                    conn,
                    "question_display",
                    {
                        "question_id": question_id,
                        "display_number": display_number,
                        "note": "admin created/edited",
                    },
                )


def _apply_concepts(conn: sqlite3.Connection, records: Iterable[Any], now: str) -> None:
    for row in records:
        if row.origin == admin_overlay.ORIGIN_DELETED:
            continue
        data = dict(row.data or {})
        data.setdefault("subject_id", SUBJECT_ID)
        _upsert_entity(conn, "concept_clusters", "cluster_id", data, row.origin, now)


def _apply_kps(conn: sqlite3.Connection, records: Iterable[Any], now: str) -> None:
    for row in records:
        if row.origin == admin_overlay.ORIGIN_DELETED:
            continue
        data = dict(row.data or {})
        _upsert_entity(conn, "knowledge_points", "kp_id", data, row.origin, now)


def _apply_link_records(
    conn: sqlite3.Connection,
    records: Iterable[Any],
    now: str,
    *,
    table: str,
    id_column: str,
) -> None:
    for row in records:
        data = dict(row.data or {})
        question_id = str(data.get("question_id") or "")
        target_id = str(
            data.get("concept_id") if table == "question_concept_links" else data.get("kp_id") or ""
        )
        relation_type = str(data.get("relation_type") or "")
        option_label = data.get("option_label")
        if not question_id or not target_id or not relation_type:
            continue
        conn.execute(
            f"""
            DELETE FROM {table}
            WHERE question_id=? AND {id_column}=? AND relation_type=?
              AND COALESCE(option_label,'')=COALESCE(?, '')
            """,
            (question_id, target_id, relation_type, option_label),
        )
        if row.origin == admin_overlay.ORIGIN_DELETED:
            continue
        next_id = conn.execute(
            f"SELECT COALESCE(MAX(link_id), 0) + 1 FROM {table}"
        ).fetchone()[0]
        _insert(
            conn,
            table,
            {
                "link_id": next_id,
                "question_id": question_id,
                id_column: target_id,
                "relation_type": relation_type,
                "option_label": option_label,
                "confidence": data.get("confidence"),
                "evidence": data.get("evidence"),
                "rationale": data.get("rationale"),
                "created_at": data.get("created_at")
                or datetime.now().astimezone().isoformat(timespec="seconds"),
                "admin_origin": row.origin,
                "admin_updated_at": now,
            },
        )


def _ensure_question_hidden_column(conn: sqlite3.Connection) -> None:
    cols = set(_body(conn, "questions"))
    if cols and "hidden" not in cols:
        conn.execute(
            "ALTER TABLE questions ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0"
        )
    config_cols = set(_body(conn, "paper_exam_configs"))
    if config_cols and "frq_form_counts" not in config_cols:
        conn.execute("ALTER TABLE paper_exam_configs ADD COLUMN frq_form_counts TEXT")


def _apply_question_hidden(
    conn: sqlite3.Connection, records: Iterable[Any]
) -> None:
    for row in records:
        data = dict(row.data or {})
        question_id = str(data.get("question_id") or row.entity_id)
        hidden = 1 if bool(data.get("hidden")) else 0
        conn.execute(
            "UPDATE questions SET hidden=? WHERE question_id=?",
            (hidden, question_id),
        )


def _recalculate_visible_counts(conn: sqlite3.Connection) -> None:
    if "hidden" not in set(_body(conn, "questions")):
        return
    conn.execute(
        """
        UPDATE practice_topics
        SET question_count = (
          SELECT COUNT(*)
          FROM practice_topic_questions ptq
          JOIN questions q ON q.question_id = ptq.question_id
          WHERE ptq.topic_id = practice_topics.topic_id AND q.hidden = 0
        )
        """
    )


def _recalculate_papers(exam: sqlite3.Connection) -> None:
    exam.execute(
        """
        UPDATE papers
        SET question_count = CASE
          WHEN paper_type IN ('practice_bundle', 'bundle') THEN (
            SELECT COUNT(*) FROM paper_question_map m
            JOIN questions q ON q.question_id = m.question_id
            WHERE m.paper_id = papers.paper_id AND q.hidden = 0
          )
          ELSE (
            SELECT COUNT(*) FROM questions q
            WHERE q.paper_id = papers.paper_id AND q.hidden = 0
          )
        END
        """
    )
    # Keep MCQ counts in sync with admin-created/deleted questions.
    for row in exam.execute(
        "SELECT paper_id, mcq_count FROM paper_exam_configs "
        "WHERE mcq_count IS NOT NULL AND mcq_count > 0"
    ).fetchall():
        actual = exam.execute(
            "SELECT COUNT(*) FROM questions WHERE paper_id=? AND section='MCQ' AND hidden=0",
            (row["paper_id"],),
        ).fetchone()[0]
        if int(actual or 0) != int(row["mcq_count"] or 0):
            exam.execute(
                "UPDATE paper_exam_configs SET mcq_count=? WHERE paper_id=?",
                (actual, row["paper_id"]),
            )

    # Multi-form FRQ papers may carry two sets of questions. Keep a per-form
    # visible count so hiding one question does not break the other set.
    for row in exam.execute(
        "SELECT paper_id, frq_count, frq_forms FROM paper_exam_configs "
        "WHERE frq_count IS NOT NULL AND frq_count > 0"
    ).fetchall():
        counts = {
            str(item["form"] or ""): int(item["n"] or 0)
            for item in exam.execute(
                "SELECT form, COUNT(*) AS n FROM questions "
                "WHERE paper_id=? AND section='FRQ' AND hidden=0 "
                "GROUP BY form",
                (row["paper_id"],),
            ).fetchall()
        }
        raw_forms = row["frq_forms"]
        forms = json.loads(raw_forms) if raw_forms else []
        if forms:
            per_form = {
                str(form): counts.get(str(form), 0) for form in forms
            }
            actual = max(per_form.values(), default=0)
            values: tuple[Any, ...] = (
                actual,
                json.dumps(per_form, ensure_ascii=False),
                row["paper_id"],
            )
            exam.execute(
                "UPDATE paper_exam_configs SET frq_count=?, frq_form_counts=? "
                "WHERE paper_id=?",
                values,
            )
        else:
            actual = counts.get("", 0)
            if actual != int(row["frq_count"] or 0):
                exam.execute(
                    "UPDATE paper_exam_configs SET frq_count=? WHERE paper_id=?",
                    (actual, row["paper_id"]),
                )


def _write_manifest(staging: Path, base: Path, revision: int) -> None:
    payload = _manifest(base)
    payload["admin_revision"] = revision
    payload["effective_from_release"] = str(payload.get("release_id") or base.name)
    (staging / "release.json").write_text(
        json.dumps(payload, ensure_ascii=False, indent=2, sort_keys=True) + "\n",
        encoding="utf-8",
    )
    exclusions = base / "exclusions.json"
    if exclusions.exists():
        shutil.copy2(exclusions, staging / "exclusions.json")
    manifest = base / "assets-manifest.json"
    if manifest.exists():
        shutil.copy2(manifest, staging / "assets-manifest.json")
    pronunciation_manifest = base / "pronunciation-manifest.json"
    if pronunciation_manifest.exists():
        shutil.copy2(pronunciation_manifest, staging / "pronunciation-manifest.json")


def _build(
    base: Path,
    target: Path,
    revision: int,
    records: list[Any],
) -> None:
    staging = target.parent / f".staging-{target.name}-{uuid.uuid4().hex[:8]}"
    if staging.exists():
        shutil.rmtree(staging)
    staging.mkdir(parents=True)
    try:
        _copy_db(base / "exam.db", staging / "exam.db")
        _copy_db(base / "knowledge.db", staging / "knowledge.db")
        _write_manifest(staging, base, revision)
        assets = base / "assets"
        if assets.exists():
            os.symlink(assets, staging / "assets", target_is_directory=True)
        else:
            (staging / "assets").mkdir()

        exam = sqlite3.connect(str(staging / "exam.db"))
        know = sqlite3.connect(str(staging / "knowledge.db"))
        exam.row_factory = sqlite3.Row
        know.row_factory = sqlite3.Row
        try:
            exam.execute("PRAGMA foreign_keys=ON")
            know.execute("PRAGMA foreign_keys=ON")
            _ensure_question_hidden_column(exam)
            for table in MARKER_TABLES["exam"]:
                _ensure_marker_columns(exam, table)
            for table in MARKER_TABLES["knowledge"]:
                _ensure_marker_columns(know, table)
            now = datetime.now().astimezone().isoformat(timespec="seconds")
            grouped = admin_overlay.group_records(records)
            with exam:
                _apply_papers(exam, grouped.get("paper", []), now)
                _apply_questions(exam, grouped.get("question", []), now)
                _apply_question_assets(exam, grouped.get("question_asset", []), now)
                _apply_practice_placements(
                    exam, grouped.get("practice_placement", []), now
                )
                _apply_question_hidden(exam, grouped.get("question_hidden", []))
                _recalculate_visible_counts(exam)
                _recalculate_papers(exam)
            with know:
                _apply_concepts(know, grouped.get("concept", []), now)
                _apply_kps(know, grouped.get("knowledge_point", []), now)
                _apply_link_records(
                    know,
                    grouped.get("question_concept_link", []),
                    now,
                    table="question_concept_links",
                    id_column="concept_id",
                )
                _apply_link_records(
                    know,
                    grouped.get("question_kp_link", []),
                    now,
                    table="question_kp_links",
                    id_column="kp_id",
                )
        finally:
            exam.close()
            know.close()

        if target.exists():
            shutil.rmtree(staging)
        else:
            staging.rename(target)
    except Exception:
        shutil.rmtree(staging, ignore_errors=True)
        raise


def _pointer_matches(pointer: Path, target: Path) -> bool:
    try:
        return pointer.resolve() == target.resolve()
    except OSError:
        return False


def _switch_pointer(subject_root: Path, target: Path) -> None:
    subject_root.mkdir(parents=True, exist_ok=True)
    tmp = subject_root / f".current-{uuid.uuid4().hex[:8]}"
    os.symlink(target.name, tmp, target_is_directory=True)
    os.replace(tmp, subject_root / "current")


def _cleanup(subject_root: Path, keep: Path) -> None:
    directories = [
        path
        for path in subject_root.iterdir()
        if path.is_dir()
        and not path.is_symlink()
        and path != keep
        and not path.name.startswith(".")
    ]
    directories.sort(key=lambda path: path.stat().st_mtime, reverse=True)
    now = time.time()
    for path in directories[3:]:
        # Do not remove a directory that a long-running request may still use.
        try:
            if now - path.stat().st_mtime < 600:
                continue
        except OSError:
            continue
        shutil.rmtree(path, ignore_errors=True)


def ensure_effective_content(
    db: Session,
    subject_id: str = SUBJECT_ID,
    *,
    force_marker_columns: bool = False,
) -> Path:
    """Materialize Release + admin overlay and return the current directory.

    With no overlay and no force request, the immutable Release is returned;
    this keeps tests and a fresh install from copying content unnecessarily.
    Admin pages pass ``force_marker_columns=True`` so their read queries can
    always select the admin marker columns.
    """
    settings = get_settings()
    base = settings.resolve_base_content_dir(subject_id).resolve()
    revision = admin_overlay.get_revision(db, subject_id)
    if revision == 0 and not force_marker_columns:
        return settings.resolve_content_dir(subject_id)

    release_id = _release_id(base)
    subject_root = settings.effective_root / subject_id
    subject_root.mkdir(parents=True, exist_ok=True)
    target = subject_root / f"{release_id}-r{revision}"
    pointer = subject_root / "current"

    if revision == 0:
        # Even the marker-only materialization is keyed by release id.
        target = subject_root / f"{release_id}-r0"

    if not target.exists():
        records = admin_overlay.load_records(db, subject_id)
        _build(base, target, revision, records)
    if not _pointer_matches(pointer, target):
        _switch_pointer(subject_root, target)
    _cleanup(subject_root, target)
    return pointer
