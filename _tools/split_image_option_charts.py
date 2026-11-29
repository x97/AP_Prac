#!/usr/bin/env python3
"""Split CB 2026 option-chart grids into per-option image assets.

Seven questions encode A-D as four stacked charts inside one raster image.
The PDF draws the correct-option highlight as a page-level green rectangle
behind the image, so extracting the embedded image gives a white background;
any residual green pixels are scrubbed to white as a safety net.

Two other questions in the same exclusion set are text-only options and are
filled from the PDF text instead. The nine questions are then removed from
the content exclusion list so they become available in student practice.

Usage:
  python3 _tools/split_image_option_charts.py --dry-run
  python3 _tools/split_image_option_charts.py
"""

from __future__ import annotations

import argparse
import json
import shutil
import sqlite3
from datetime import datetime
from io import BytesIO
from pathlib import Path
from typing import Any

import fitz
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
DB = ROOT / "data" / "content" / "psychology" / "psychology_exam.db"
PDF = ROOT / "assets" / "psychology" / "papers" / "cb" / "26026_CB题库.pdf"
OUT_DIR = ROOT / "assets" / "psychology" / "images" / "cb2026" / "options"
CONFIG = ROOT / "config" / "content_exclusions" / "psychology.json"
REPORT = ROOT / "data" / "content" / "psychology" / "reports" / "image_option_split_20261129.md"
PADDING = 10

QUESTIONS: list[dict[str, Any]] = [
    {
        "qid": "psychology-cb26-u2-0198",
        "page": 175,
        "correct": "D",
        "description": "Scatterplot",
        "old_assets": ["psychology-cb26-u2-fig-0198-p175"],
    },
    {
        "qid": "psychology-cb26-u2-0252",
        "page": 197,
        "correct": "A",
        "description": "Forgetting curve",
        "old_assets": ["psychology-cb26-u2-fig-0252-p197"],
    },
    {
        "qid": "psychology-cb26-u3-0090",
        "page": 261,
        "correct": "C",
        "description": "Scatterplot",
        "old_assets": ["psychology-cb26-u3-fig-0090-p261"],
    },
    {
        "qid": "psychology-cb26-u3-0101",
        "page": 265,
        "correct": "B",
        "description": "Scatterplot",
        "old_assets": ["psychology-cb26-u3-fig-0101-p265"],
    },
    {
        "qid": "psychology-cb26-u4-0289",
        "page": 449,
        "correct": "A",
        "description": "Big Five profile",
        "old_assets": ["psychology-cb26-u4-fig-0289-p449"],
    },
    {
        "qid": "psychology-cb26-u4-0343",
        "page": 467,
        "correct": "A",
        "description": "Performance-arousal curve",
        "old_assets": ["psychology-cb26-u4-fig-0343-p467"],
    },
    {
        "qid": "psychology-cb26-u5-0220",
        "page": 558,
        "correct": "D",
        "description": "Scatterplot",
        "old_assets": ["psychology-cb26-u5-fig-0220-p558"],
    },
]

TEXT_OPTIONS = {
    "psychology-cb26-u2-0025": {
        "A": "-0.15",
        "B": "0.88",
        "C": "1.00",
        "D": "1.30",
    },
    "psychology-cb26-u4-0045": {
        "A": "-3",
        "B": "0",
        "C": "3",
        "D": "6",
    },
}

STEM_UPDATES = {
    "psychology-cb26-u4-0045": (
        "-3, 3, 0, 3, -3\n\n"
        "Researchers collect data from five participants about their explanatory "
        "style. The data are presented in the number set. What is the standard "
        "deviation of the numbers in the set?"
    ),
}

EXCLUDED_QIDS = {item["qid"] for item in QUESTIONS} | set(TEXT_OPTIONS)


def whiten_green(image: Image.Image) -> Image.Image:
    image = image.convert("RGB")
    pixels = image.load()
    for y in range(image.height):
        for x in range(image.width):
            r, g, b = pixels[x, y]
            if g >= 180 and g > r + 8 and g > b + 8:
                pixels[x, y] = (255, 255, 255)
    return image


def pad_white(image: Image.Image, padding: int = PADDING) -> Image.Image:
    out = Image.new("RGB", (image.width + padding * 2, image.height + padding * 2), "white")
    out.paste(image, (padding, padding))
    return out


def load_option_images(doc: fitz.Document, page_no: int) -> list[dict[str, Any]]:
    page = doc[page_no - 1]
    images = []
    for image in page.get_images(full=True):
        try:
            bbox = page.get_image_bbox(image)
        except Exception:
            continue
        if bbox.width < 40 or bbox.height < 30:
            continue
        images.append({"xref": image[0], "bbox": bbox})
    images.sort(key=lambda item: (item["bbox"].y0, item["bbox"].x0))
    if len(images) < 4:
        raise RuntimeError(f"page {page_no}: expected 4 option images, found {len(images)}")
    return images[:4]


def build_files(doc: fitz.Document, dry_run: bool) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for question in QUESTIONS:
        page_no = int(question["page"])
        page = doc[page_no - 1]
        images = load_option_images(doc, page_no)
        short = question["qid"].replace("psychology-", "")
        for index, image in enumerate(images):
            label = "ABCD"[index]
            data = doc.extract_image(image["xref"])
            with Image.open(BytesIO(data["image"])) as raw:
                cleaned = pad_white(whiten_green(raw))
            path = OUT_DIR / f"{short}-{label}.png"
            if not dry_run:
                path.parent.mkdir(parents=True, exist_ok=True)
                cleaned.save(path, optimize=True)
            x0, y0, x1, y1 = image["bbox"]
            rows.append(
                {
                    "qid": question["qid"],
                    "page": page_no,
                    "label": label,
                    "correct": question["correct"],
                    "description": question["description"],
                    "old_assets": question["old_assets"],
                    "path": str(path.relative_to(ROOT)),
                    "bbox": [
                        round(x0 / page.rect.width, 4),
                        round(y0 / page.rect.height, 4),
                        round(x1 / page.rect.width, 4),
                        round(y1 / page.rect.height, 4),
                    ],
                }
            )
    return rows


def update_config(removed: set[str]) -> tuple[int, int]:
    payload = json.loads(CONFIG.read_text(encoding="utf-8"))
    kept = [entry for entry in payload["exclusions"] if entry["question_id"] not in removed]
    lines = [
        "{",
        '  "schema_version": 1,',
        '  "subject_id": "psychology",',
        '  "exclusions": [',
    ]
    for index, entry in enumerate(kept):
        comma = "," if index < len(kept) - 1 else ""
        lines.append("    " + json.dumps(entry, ensure_ascii=False) + comma)
    lines.extend(["  ]", "}", ""])
    CONFIG.write_text("\n".join(lines), encoding="utf-8")
    return len(payload["exclusions"]), len(kept)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    with fitz.open(PDF) as doc:
        rows = build_files(doc, args.dry_run)

    print(f"option images: {len(rows)} for {len(QUESTIONS)} questions")
    for row in rows[:8]:
        print(f"  {row['qid']} {row['label']} p{row['page']} -> {row['path']}")
    if len(rows) > 8:
        print(f"  ... {len(rows) - 8} more")

    if args.dry_run:
        before, after = len(json.loads(CONFIG.read_text(encoding="utf-8"))["exclusions"]), None
        print(f"exclusions before: {before}; will remove {len(EXCLUDED_QIDS)}")
        print("dry run: no files or database changes written")
        return 0

    backup = DB.with_name(f"{DB.name}.bak-{datetime.now():%Y%m%d-%H%M%S}-option-split")
    shutil.copy2(DB, backup)
    print(f"backup: {backup}")

    conn = sqlite3.connect(str(DB))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")
    try:
        conn.execute("BEGIN IMMEDIATE")
        for question in QUESTIONS:
            for asset_id in question["old_assets"]:
                conn.execute("DELETE FROM assets WHERE asset_id=?", (asset_id,))
            conn.execute(
                "DELETE FROM assets WHERE question_id=? AND asset_id LIKE ?",
                (question["qid"], f"{question['qid']}-opt-%"),
            )
            # These options are image-only; drop any stray OCR text.
            conn.execute(
                "UPDATE options SET content='' WHERE question_id=?",
                (question["qid"],),
            )
        for row in rows:
            asset_id = f"{row['qid']}-opt-{row['label']}"
            conn.execute(
                """
                INSERT INTO assets
                (asset_id, question_id, option_label, kind, path, page, bbox, description)
                VALUES (?, ?, ?, 'figure', ?, ?, ?, ?)
                """,
                (
                    asset_id,
                    row["qid"],
                    row["label"],
                    row["path"],
                    row["page"],
                    json.dumps(row["bbox"]),
                    f"{row['description']} for option {row['label']}",
                ),
            )
            conn.execute(
                "UPDATE questions SET page_start=COALESCE(page_start, ?), page_end=COALESCE(page_end, ?) WHERE question_id=?",
                (row["page"], row["page"], row["qid"]),
            )
        for qid, options in TEXT_OPTIONS.items():
            for label, content in options.items():
                conn.execute(
                    "UPDATE options SET content=? WHERE question_id=? AND label=?",
                    (content, qid, label),
                )
        for qid, stem in STEM_UPDATES.items():
            conn.execute("UPDATE questions SET stem=? WHERE question_id=?", (stem, qid))
        prefix = "Student Test 1 Test 2 MEAN "
        row = conn.execute(
            "SELECT stem FROM questions WHERE question_id='psychology-cb26-u2-0025'"
        ).fetchone()
        if row and row["stem"].startswith(prefix):
            conn.execute(
                "UPDATE questions SET stem=? WHERE question_id=?",
                (
                    row["stem"][len(prefix) :],
                    "psychology-cb26-u2-0025",
                ),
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

    before, after = update_config(EXCLUDED_QIDS)
    print(f"exclusions: {before} -> {after}")

    REPORT.parent.mkdir(parents=True, exist_ok=True)
    lines = [
        "# 图片选项拆分（2026-11-29）",
        "",
        f"- 数据库备份：`{backup.relative_to(ROOT)}`",
        f"- 图片选项题：{len(QUESTIONS)} 道 × 4 = {len(rows)} 张选项图",
        f"- 文本选项补全：{len(TEXT_OPTIONS)} 道",
        f"- 排除项：{before} → {after}",
        "",
        "| 题目 | 页面 | 正确项 | 选项资源 |",
        "|---|---:|---|---|",
    ]
    for question in QUESTIONS:
        files = ", ".join(
            f"`{row['path']}`" for row in rows if row["qid"] == question["qid"]
        )
        lines.append(
            f"| `{question['qid']}` | {question['page']} | {question['correct']} | {files} |"
        )
    lines.extend(
        [
            "",
            "正确选项的绿色背景是 PDF 页面层的标注，不在嵌入图片内；提取后背景为白色。",
            "脚本另外清除了少数残留的绿色像素。",
            "",
            "文本选项补全：",
            "",
        ]
    )
    for qid, options in TEXT_OPTIONS.items():
        lines.append(
            f"- `{qid}`: " + ", ".join(f"{k}={v}" for k, v in options.items())
        )
    REPORT.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"wrote {REPORT}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
