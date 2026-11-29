#!/usr/bin/env python3
"""Attach missing figures/tables from a reviewed JSON plan.

The plan is produced by the visual audit (page + PDF bbox). This tool crops
each unique visual once, writes it under ``assets/psychology/images/`` and
inserts ``assets`` rows for every question that uses it. It also fills CB
question page ranges when they were previously NULL.

Usage:
  python3 _tools/apply_visual_repair.py \
    --plan data/content/psychology/extraction/visual_repair_20261129.json --dry-run
  python3 _tools/apply_visual_repair.py \
    --plan data/content/psychology/extraction/visual_repair_20261129.json
"""

from __future__ import annotations

import argparse
import json
import shutil
import sqlite3
from datetime import datetime
from pathlib import Path
from typing import Any

import fitz
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
DB = ROOT / "data" / "content" / "psychology" / "psychology_exam.db"
OUT_DIR = ROOT / "assets" / "psychology" / "images" / "repair_20261129"
REPORT = ROOT / "data" / "content" / "psychology" / "reports" / "missing_visual_repair_20261129.md"
ASSET_PREFIX = "repair-20261129-"
SCALE = 3
MARGIN = 6


def slug(value: str) -> str:
    return value.replace("psychology-", "").replace("/", "-")


def validate(
    conn: sqlite3.Connection, plan: dict[str, Any]
) -> tuple[list[dict[str, Any]], list[str]]:
    items = plan.get("items") or []
    errors: list[str] = []
    checked: list[dict[str, Any]] = []
    for item in items:
        qid = str(item.get("question_id") or "").strip()
        pdf = Path(str(item.get("pdf") or "")).resolve()
        page_no = int(item.get("page") or 0)
        bbox = item.get("bbox")
        kind = str(item.get("kind") or "")
        if not qid or not pdf.is_file() or page_no < 1 or kind not in ("figure", "table"):
            errors.append(f"invalid item: {item}")
            continue
        if not (isinstance(bbox, list) and len(bbox) == 4):
            errors.append(f"{qid}: invalid bbox {bbox}")
            continue
        row = conn.execute(
            "SELECT question_id FROM questions WHERE question_id=?", (qid,)
        ).fetchone()
        if not row:
            errors.append(f"{qid}: question not found")
            continue
        existing = conn.execute(
            "SELECT asset_id FROM assets WHERE question_id=? AND asset_id NOT LIKE ?",
            (qid, f"{ASSET_PREFIX}%"),
        ).fetchall()
        if existing and not item.get("replace_existing"):
            errors.append(f"{qid}: already has non-repair assets {existing[:2]}")
            continue
        with fitz.open(pdf) as doc:
            if page_no > doc.page_count:
                errors.append(f"{qid}: page {page_no} > {doc.page_count}")
                continue
            page = doc[page_no - 1]
            x0, y0, x1, y1 = [float(v) for v in bbox]
            if not (0 <= x0 < x1 <= page.rect.width and 0 <= y0 < y1 <= page.rect.height):
                errors.append(f"{qid}: bbox outside page {page.rect}")
                continue
        checked.append(item)
    return checked, errors


def crop_and_save(
    item: dict[str, Any], path: Path, dry_run: bool
) -> None:
    pdf = Path(str(item["pdf"])).resolve()
    page_no = int(item["page"])
    x0, y0, x1, y1 = [float(v) for v in item["bbox"]]
    with fitz.open(pdf) as doc:
        page = doc[page_no - 1]
        rect = fitz.Rect(
            max(0, x0 - MARGIN),
            max(0, y0 - MARGIN),
            min(page.rect.width, x1 + MARGIN),
            min(page.rect.height, y1 + MARGIN),
        )
        pix = page.get_pixmap(matrix=fitz.Matrix(SCALE, SCALE), clip=rect, alpha=False)
        image = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)
    if not dry_run:
        path.parent.mkdir(parents=True, exist_ok=True)
        image.save(path, optimize=True)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--plan", type=Path, required=True)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    plan = json.loads(args.plan.read_text(encoding="utf-8"))
    conn = sqlite3.connect(str(DB))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")
    checked, errors = validate(conn, plan)
    if errors:
        print("validation errors:")
        for error in errors:
            print(" -", error)
        conn.close()
        return 1

    # One file per unique visual, even when several questions share it.
    files: dict[tuple[str, int, tuple[float, ...]], str] = {}
    for item in checked:
        key = (
            str(Path(item["pdf"]).resolve()),
            int(item["page"]),
            tuple(float(v) for v in item["bbox"]),
        )
        if key not in files:
            first = checked[[
                (str(Path(i["pdf"]).resolve()), int(i["page"]), tuple(float(v) for v in i["bbox"]))
                for i in checked
            ].index(key)]
            name = f"{slug(first['question_id'])}-{first['kind']}-p{first['page']}.png"
            files[key] = f"assets/psychology/images/repair_20261129/{name}"
    for item in checked:
        key = (
            str(Path(item["pdf"]).resolve()),
            int(item["page"]),
            tuple(float(v) for v in item["bbox"]),
        )
        item["path"] = files[key]

    print(f"plan items: {len(checked)}; unique visuals: {len(files)}")
    for item in checked[:10]:
        print(f"  {item['question_id']} p{item['page']} {item['kind']} -> {item['path']}")
    if len(checked) > 10:
        print(f"  ... {len(checked) - 10} more")
    if args.dry_run:
        print("dry run: no files or database changes written")
        conn.close()
        return 0

    backup = DB.with_name(f"{DB.name}.bak-{datetime.now():%Y%m%d-%H%M%S}-visual-repair")
    shutil.copy2(DB, backup)
    print(f"backup: {backup}")

    # Crop every unique visual once.
    for key, rel in files.items():
        first = next(
            item
            for item in checked
            if (
                str(Path(item["pdf"]).resolve()),
                int(item["page"]),
                tuple(float(v) for v in item["bbox"]),
            )
            == key
        )
        crop_and_save(first, ROOT / rel, dry_run=False)

    try:
        conn.execute("BEGIN IMMEDIATE")
        conn.execute("DELETE FROM assets WHERE asset_id LIKE ?", (f"{ASSET_PREFIX}%",))
        for item in checked:
            x0, y0, x1, y1 = [float(v) for v in item["bbox"]]
            with fitz.open(Path(str(item["pdf"])).resolve()) as doc:
                page = doc[int(item["page"]) - 1]
                width, height = page.rect.width, page.rect.height
            bbox = [
                round(x0 / width, 4),
                round(y0 / height, 4),
                round(x1 / width, 4),
                round(y1 / height, 4),
            ]
            if item.get("replace_existing"):
                conn.execute(
                    "DELETE FROM assets WHERE question_id=? AND asset_id NOT LIKE ?",
                    (item["question_id"], f"{ASSET_PREFIX}%"),
                )
            asset_id = f"{ASSET_PREFIX}{item['question_id']}-{item['kind']}"
            conn.execute(
                """
                INSERT INTO assets
                (asset_id, question_id, option_label, kind, path, page, bbox, description)
                VALUES (?, ?, NULL, ?, ?, ?, ?, ?)
                """,
                (
                    asset_id,
                    item["question_id"],
                    item["kind"],
                    item["path"],
                    int(item["page"]),
                    json.dumps(bbox),
                    item.get("description"),
                ),
            )
            question_page = int(item.get("question_page") or item["page"])
            conn.execute(
                """
                UPDATE questions
                SET page_start = COALESCE(page_start, ?),
                    page_end = COALESCE(page_end, ?)
                WHERE question_id=?
                """,
                (question_page, question_page, item["question_id"]),
            )
        fk = conn.execute("PRAGMA foreign_key_check").fetchall()
        integrity = conn.execute("PRAGMA integrity_check").fetchone()[0]
        if fk or integrity != "ok":
            conn.rollback()
            print("validation failed", fk[:3], integrity)
            return 1
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

    REPORT.parent.mkdir(parents=True, exist_ok=True)
    lines = [
        "# 缺失图片/图表修复（2026-11-29）",
        "",
        f"- 计划：`{args.plan}`",
        f"- 题目：{len({item['question_id'] for item in checked})}",
        f"- 唯一图片：{len(files)}",
        f"- 资源目录：`assets/psychology/images/repair_20261129/`",
        f"- 备份：`{backup.relative_to(ROOT)}`",
        "",
        "| 题目 | 页面 | 类型 | 资源 |",
        "|---|---:|---|---|",
    ]
    for item in checked:
        lines.append(
            f"| `{item['question_id']}` | {item['page']} | {item['kind']} | `{item['path']}` |"
        )
    REPORT.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"inserted {len(checked)} asset rows; wrote {REPORT}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
