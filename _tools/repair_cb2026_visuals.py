#!/usr/bin/env python3
"""Repair CB 2026 visual ownership, titles, and stimulus text placement.

The 2026 AP Classroom question-bank import attached some figures/tables to the
wrong question and left figure/table titles and table rows in the stem. A
separate parser bug appended the next question's shared stimulus passage to the
previous question's last option instead of storing it as that question's
context.

This tool applies a reviewed plan under
``data/content/psychology/extraction/visual_repair_20261130.json``:

* add ``assets.title`` and populate figure/table titles
* move the Q112 brain figure to Q113 and rename its file
* rewrite the affected stems
* move the trailing stimulus text from option content into the next question's
  ``context``

Usage:
  python3 _tools/repair_cb2026_visuals.py --dry-run
  python3 _tools/repair_cb2026_visuals.py
"""
from __future__ import annotations

import argparse
import json
import shutil
import sqlite3
from datetime import datetime
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
DB = ROOT / "data" / "content" / "psychology" / "psychology_exam.db"
PLAN = ROOT / "data" / "content" / "psychology" / "extraction" / "visual_repair_20261130.json"
REPORT = ROOT / "data" / "content" / "psychology" / "reports" / "visual_repair_20261130.md"


def ensure_title_column(conn: sqlite3.Connection) -> None:
    columns = {row[1] for row in conn.execute("PRAGMA table_info(assets)")}
    if "title" not in columns:
        conn.execute("ALTER TABLE assets ADD COLUMN title TEXT")


def fail(message: str) -> None:
    raise SystemExit(message)


def validate(conn: sqlite3.Connection, plan: dict[str, Any]) -> None:
    for item in plan.get("stems", []):
        row = conn.execute(
            "SELECT stem FROM questions WHERE question_id=?", (item["question_id"],)
        ).fetchone()
        if row is None:
            fail(f"missing question: {item['question_id']}")
        if row[0] != item["old_stem"]:
            fail(f"stem changed: {item['question_id']}")

    for item in plan.get("options", []):
        row = conn.execute(
            "SELECT content FROM options WHERE question_id=? AND label=?",
            (item["question_id"], item["label"]),
        ).fetchone()
        if row is None:
            fail(f"missing option: {item['question_id']} {item['label']}")
        if row[0] != item["old_content"]:
            fail(f"option changed: {item['question_id']} {item['label']}")
        nxt = conn.execute(
            "SELECT question_id FROM questions WHERE question_id=?",
            (item["next_question_id"],),
        ).fetchone()
        if nxt is None:
            fail(f"missing next question: {item['next_question_id']}")

    for item in plan.get("asset_moves", []):
        row = conn.execute(
            "SELECT question_id, path FROM assets WHERE asset_id=?",
            (item["asset_id"],),
        ).fetchone()
        if row is None:
            fail(f"missing asset: {item['asset_id']}")
        if row[0] != item["question_id"] or row[1] != item["old_path"]:
            fail(f"asset changed: {item['asset_id']}")
        if not (ROOT / item["old_path"]).is_file():
            fail(f"asset file missing: {item['old_path']}")


def set_title(conn: sqlite3.Connection, question_id: str, title: str | None) -> None:
    if not title:
        return
    rows = conn.execute(
        "SELECT asset_id, kind FROM assets WHERE question_id=? AND option_label IS NULL",
        (question_id,),
    ).fetchall()
    preferred = [row for row in rows if row[1] in ("figure", "table")]
    target = (preferred or rows)
    if not target:
        fail(f"no stem asset for title: {question_id}")
    conn.execute(
        "UPDATE assets SET title=? WHERE asset_id=?",
        (title, target[0][0]),
    )


def apply(
    conn: sqlite3.Connection, plan: dict[str, Any], dry_run: bool
) -> dict[str, int]:
    counts = {"stems": 0, "options": 0, "titles": 0, "moves": 0, "descriptions": 0}

    for item in plan.get("asset_moves", []):
        old_asset = ROOT / item["old_path"]
        new_asset = ROOT / item["new_path"]
        if dry_run:
            print(f"[dry-run] move {item['asset_id']} -> {item['new_asset_id']}")
        else:
            new_asset.parent.mkdir(parents=True, exist_ok=True)
            old_asset.rename(new_asset)
            conn.execute(
                "UPDATE assets SET asset_id=?, question_id=?, path=? WHERE asset_id=?",
                (
                    item["new_asset_id"],
                    item["new_question_id"],
                    item["new_path"],
                    item["asset_id"],
                ),
            )
        counts["moves"] += 1

    for item in plan.get("stems", []):
        if not dry_run:
            conn.execute(
                "UPDATE questions SET stem=? WHERE question_id=?",
                (item["new_stem"], item["question_id"]),
            )
        counts["stems"] += 1
        if item.get("asset_title"):
            if not dry_run:
                set_title(conn, item["question_id"], item["asset_title"])
            counts["titles"] += 1

    for item in plan.get("asset_descriptions", []):
        if not dry_run:
            conn.execute(
                "UPDATE assets SET description=? WHERE question_id=? AND path=?",
                (item["description"], item["question_id"], item["path"]),
            )
        counts["descriptions"] += 1

    for item in plan.get("options", []):
        if not dry_run:
            conn.execute(
                "UPDATE options SET content=? WHERE question_id=? AND label=?",
                (item["new_content"], item["question_id"], item["label"]),
            )
            row = conn.execute(
                "SELECT context FROM questions WHERE question_id=?",
                (item["next_question_id"],),
            ).fetchone()
            current = (row[0] or "").strip() if row else ""
            context = item["next_context"]
            if current and current != context:
                context = f"{current}\n\n{context}"
            conn.execute(
                "UPDATE questions SET context=? WHERE question_id=?",
                (context, item["next_question_id"]),
            )
            if item.get("next_asset_title"):
                set_title(conn, item["next_question_id"], item["next_asset_title"])
                counts["titles"] += 1
        counts["options"] += 1

    return counts


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    plan = json.loads(PLAN.read_text(encoding="utf-8"))
    conn = sqlite3.connect(str(DB))
    conn.execute("PRAGMA foreign_keys=ON")
    validate(conn, plan)
    backup = None
    if not args.dry_run:
        backup = DB.with_name(
            f"{DB.name}.bak-{datetime.now():%Y%m%d-%H%M%S}-visual-repair-20261130"
        )
        shutil.copy2(DB, backup)
        ensure_title_column(conn)
    counts = apply(conn, plan, dry_run=args.dry_run)

    if not args.dry_run:
        fk = conn.execute("PRAGMA foreign_key_check").fetchall()
        integrity = conn.execute("PRAGMA integrity_check").fetchone()[0]
        if fk or integrity != "ok":
            conn.rollback()
            fail(f"validation failed: {fk[:3]} {integrity}")
        conn.commit()
        report = [
            "# CB 2026 视觉与题干修复（2026-11-30）",
            "",
            f"- 计划：`{PLAN.relative_to(ROOT)}`",
            f"- 题干修复：{counts['stems']}",
            f"- 选项/上下文修复：{counts['options']}",
            f"- 图片标题：{counts['titles']}",
            f"- 图片迁移：{counts['moves']}",
            f"- 图片描述：{counts['descriptions']}",
            f"- 备份：`{backup.relative_to(ROOT)}`",
            "",
        ]
        REPORT.write_text("\n".join(report), encoding="utf-8")
        print(f"applied; backup: {backup}")
    else:
        # The title column does not exist yet in dry-run mode; set_title is
        # skipped, but validate the planned counts and print a sample.
        print(f"dry run ok: {counts}")
        for item in plan["stems"][:3]:
            print(f"  {item['question_id']}: {item['new_stem'][:100]}")
        for item in plan["options"][:3]:
            print(f"  {item['question_id']} {item['label']} -> {item['new_content']!r}")
    conn.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
