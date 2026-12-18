#!/usr/bin/env python3
"""Export every official flashcard to an Excel workbook.

The cards are exactly the rows used by the student flashcard pool: concepts
with a canonical knowledge point and a plain-English meaning or quoted
definition. Concepts listed in ``flashcard_exclusions`` (reviewed out-of-scope
cards, kept in the knowledge DB for links) are skipped. Review state and
per-user custom cards are not included.

Usage:
  .venv/bin/python _tools/export_flashcards_excel.py
  .venv/bin/python _tools/export_flashcards_excel.py \
    --db data/releases/active/knowledge.db --subject psychology
"""

from __future__ import annotations

import argparse
import json
import sqlite3
from collections import Counter
from datetime import datetime
from pathlib import Path
from typing import Any

from openpyxl import Workbook
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_DB = ROOT / "data" / "releases" / "active" / "knowledge.db"
DEFAULT_OUT_DIR = ROOT / "data" / "exports"

TIER_LABEL = {"core": "核心", "supporting": "支撑"}
EXTRA_UNIT_TITLES = {
    "0": "研究方法（Science Practices）",
    "EM": "Unit 5 心理与身体健康",
}

HEADER_FILL = PatternFill("solid", fgColor="1F3A68")
HEADER_FONT = Font(color="FFFFFF", bold=True, size=10)
BAND_FILL = PatternFill("solid", fgColor="F5F8FD")
THIN_LINE = Side(style="thin", color="D9DEE8")
BORDER = Border(left=THIN_LINE, right=THIN_LINE, top=THIN_LINE, bottom=THIN_LINE)

COLUMNS = [
    ("序号", 7),
    ("概念ID", 32),
    ("术语", 30),
    ("IPA", 28),
    ("星级", 7),
    ("权重", 9),
    ("层级", 9),
    ("Unit", 22),
    ("Topic", 30),
    ("简明释义", 60),
    ("原文定义", 80),
    ("来源知识点", 30),
    ("书名", 30),
    ("章节", 30),
    ("音频路径", 62),
]

WRAP_COLUMNS = {
    "术语",
    "IPA",
    "Unit",
    "Topic",
    "简明释义",
    "原文定义",
    "来源知识点",
    "书名",
    "章节",
    "音频路径",
}


def safe_text(value: Any, limit: int = 32000) -> str:
    if value is None:
        return ""
    text = ILLEGAL_CHARACTERS_RE.sub("", str(value))
    if len(text) > limit:
        text = text[: limit - 1] + "…"
    if text.startswith(("=", "+", "-", "@")):
        text = "'" + text
    return text


def stars(weight: float) -> int:
    if weight >= 75:
        return 5
    if weight >= 60:
        return 4
    if weight >= 45:
        return 3
    if weight >= 30:
        return 2
    return 1


def load_unit_titles(subject_id: str) -> dict[str, str]:
    titles = dict(EXTRA_UNIT_TITLES)
    path = ROOT / "config" / "practice_topics" / f"{subject_id}.json"
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return titles
    for unit in payload.get("units") or []:
        unit_id = str(unit.get("unit_id") or "").strip()
        if not unit_id:
            continue
        name = unit.get("title_zh") or unit.get("title_en") or ""
        if name.strip().lower().startswith("unit "):
            titles[unit_id] = name.strip()
        else:
            titles[unit_id] = f"Unit {unit_id} {name}".strip()
    return titles


def load_cards(db_path: Path, subject_id: str) -> list[dict[str, Any]]:
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    try:
        has_pronunciations = bool(
            conn.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' "
                "AND name='concept_pronunciations'"
            ).fetchone()
        )
        pronunciation_columns = (
            ", p.ipa, p.audio_path" if has_pronunciations else ", NULL AS ipa, NULL AS audio_path"
        )
        pronunciation_join = (
            "LEFT JOIN concept_pronunciations p ON p.cluster_id=c.cluster_id"
            if has_pronunciations
            else ""
        )
        has_exclusions = bool(
            conn.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' "
                "AND name='flashcard_exclusions'"
            ).fetchone()
        )
        exclusion_sql = (
            "AND NOT EXISTS (SELECT 1 FROM flashcard_exclusions e "
            "WHERE e.cluster_id=c.cluster_id)"
            if has_exclusions
            else ""
        )
        rows = conn.execute(
            f"""
            SELECT c.cluster_id, c.canonical_name, c.topic, c.ap_unit, c.weight,
                   c.weight_tier,
                   COALESCE(NULLIF(c.description, ''), k.plain_en) AS plain_en,
                   k.definition_quote, k.name AS kp_name,
                   s.heading AS section_heading, b.title AS book_title
                   {pronunciation_columns}
            FROM concept_clusters c
            JOIN knowledge_points k ON k.kp_id=c.canonical_kp_id
            LEFT JOIN sections s ON s.section_id=k.section_id
            LEFT JOIN books b ON b.book_id=k.book_id
            {pronunciation_join}
            WHERE c.subject_id=?
              AND c.canonical_kp_id IS NOT NULL
              AND TRIM(COALESCE(c.canonical_name, '')) != ''
              AND (
                TRIM(COALESCE(k.plain_en, '')) != ''
                OR TRIM(COALESCE(k.definition_quote, '')) != ''
              )
              {exclusion_sql}
            ORDER BY
              CASE c.ap_unit
                WHEN '0' THEN 0
                WHEN '1' THEN 1
                WHEN '2' THEN 2
                WHEN '3' THEN 3
                WHEN '4' THEN 4
                WHEN '5' THEN 5
                WHEN 'EM' THEN 6
                ELSE 7
              END,
              c.topic,
              c.weight DESC,
              c.canonical_name
            """,
            (subject_id,),
        ).fetchall()
        return [dict(row) for row in rows]
    finally:
        conn.close()


def card_back(card: dict[str, Any]) -> str:
    plain = str(card.get("plain_en") or "").strip()
    quote = str(card.get("definition_quote") or "").strip()
    if quote and quote != plain:
        return f"{plain}\n\n{quote}".strip()
    return plain


def style_sheet(sheet, columns: list[tuple[str, int]], wrap_columns: set[str]) -> None:
    for index, (label, width) in enumerate(columns, start=1):
        cell = sheet.cell(row=1, column=index)
        cell.fill = HEADER_FILL
        cell.font = HEADER_FONT
        cell.alignment = Alignment(horizontal="center", vertical="center")
        cell.border = BORDER
        sheet.column_dimensions[get_column_letter(index)].width = width
    sheet.row_dimensions[1].height = 28
    sheet.freeze_panes = "A2"
    sheet.auto_filter.ref = (
        f"A1:{get_column_letter(len(columns))}{sheet.max_row}"
    )

    for row_number in range(2, sheet.max_row + 1):
        for column_number, (label, _) in enumerate(columns, start=1):
            cell = sheet.cell(row=row_number, column=column_number)
            cell.border = BORDER
            cell.alignment = Alignment(
                vertical="top", wrap_text=label in wrap_columns
            )
            if row_number % 2 == 0:
                cell.fill = BAND_FILL


def build_workbook(
    cards: list[dict[str, Any]],
    db_path: Path,
    subject_id: str,
) -> Workbook:
    unit_titles = load_unit_titles(subject_id)
    workbook = Workbook()

    sheet = workbook.active
    sheet.title = "记忆卡片"
    sheet.sheet_properties.tabColor = "2F5BE8"
    sheet.append([label for label, _ in COLUMNS])
    for index, card in enumerate(cards, start=1):
        weight = float(card.get("weight") or 0)
        unit_id = str(card.get("ap_unit") or "")
        tier = str(card.get("weight_tier") or "")
        sheet.append(
            [
                index,
                safe_text(card.get("cluster_id")),
                safe_text(card.get("canonical_name")),
                safe_text(card.get("ipa")),
                stars(weight),
                round(weight, 2),
                TIER_LABEL.get(tier, tier),
                safe_text(unit_titles.get(unit_id, f"Unit {unit_id}".strip())),
                safe_text(card.get("topic")),
                safe_text(card.get("plain_en")),
                safe_text(card.get("definition_quote")),
                safe_text(card.get("kp_name")),
                safe_text(card.get("book_title")),
                safe_text(card.get("section_heading")),
                safe_text(card.get("audio_path")),
            ]
        )
    style_sheet(sheet, COLUMNS, WRAP_COLUMNS)

    faces = workbook.create_sheet("正反面")
    faces.sheet_properties.tabColor = "B45309"
    face_columns = [
        ("正面（术语）", 32),
        ("背面（释义 + 原文）", 100),
        ("IPA", 28),
        ("Unit", 22),
        ("Topic", 30),
        ("概念ID", 32),
    ]
    faces.append([label for label, _ in face_columns])
    for card in cards:
        unit_id = str(card.get("ap_unit") or "")
        faces.append(
            [
                safe_text(card.get("canonical_name")),
                safe_text(card_back(card)),
                safe_text(card.get("ipa")),
                safe_text(unit_titles.get(unit_id, f"Unit {unit_id}".strip())),
                safe_text(card.get("topic")),
                safe_text(card.get("cluster_id")),
            ]
        )
    style_sheet(faces, face_columns, {label for label, _ in face_columns})

    stats = workbook.create_sheet("统计")
    stats.sheet_properties.tabColor = "6B7280"
    stats.column_dimensions["A"].width = 26
    stats.column_dimensions["B"].width = 18

    stats["A1"] = "记忆卡片导出"
    stats["A1"].font = Font(size=16, bold=True, color="1F3A68")
    stats.merge_cells("A1:B1")

    by_unit = Counter(str(card.get("ap_unit") or "") for card in cards)
    by_tier = Counter(str(card.get("weight_tier") or "") for card in cards)
    with_ipa = sum(1 for card in cards if str(card.get("ipa") or "").strip())
    with_audio = sum(
        1 for card in cards if str(card.get("audio_path") or "").strip()
    )

    summary = [
        ("导出时间", datetime.now().strftime("%Y-%m-%d %H:%M:%S")),
        ("内容库", str(db_path)),
        ("科目", subject_id),
        ("卡片总数", len(cards)),
        ("有 IPA", with_ipa),
        ("有音频", with_audio),
        (
            "范围",
            "官方概念卡片（与学员闪卡池一致），不含学员自建 My Cards 和复习状态。",
        ),
    ]
    for row_index, (label, value) in enumerate(summary, start=3):
        stats.cell(row=row_index, column=1, value=label).font = Font(bold=True)
        cell = stats.cell(row=row_index, column=2, value=safe_text(value))
        cell.alignment = Alignment(vertical="top", wrap_text=True)

    start = len(summary) + 5
    stats.cell(row=start, column=1, value="按 Unit").font = Font(bold=True, size=12)
    stats.cell(row=start + 1, column=1, value="Unit").font = Font(bold=True)
    stats.cell(row=start + 1, column=2, value="卡片数").font = Font(bold=True)
    for offset, (unit_id, count) in enumerate(
        sorted(by_unit.items(), key=lambda item: (item[0] not in "012345", item[0])),
        start=2,
    ):
        stats.cell(
            row=start + offset,
            column=1,
            value=safe_text(unit_titles.get(unit_id, f"Unit {unit_id}".strip())),
        )
        stats.cell(row=start + offset, column=2, value=count)

    tier_start = start + len(by_unit) + 4
    stats.cell(row=tier_start, column=1, value="按层级").font = Font(bold=True, size=12)
    stats.cell(row=tier_start + 1, column=1, value="层级").font = Font(bold=True)
    stats.cell(row=tier_start + 1, column=2, value="卡片数").font = Font(bold=True)
    for offset, (tier, count) in enumerate(
        sorted(by_tier.items(), key=lambda item: item[0]), start=2
    ):
        stats.cell(
            row=tier_start + offset,
            column=1,
            value=safe_text(TIER_LABEL.get(tier, tier)),
        )
        stats.cell(row=tier_start + offset, column=2, value=count)

    workbook.properties.title = "AP Psychology 全部记忆卡片"
    workbook.properties.creator = "PsyPrac"
    workbook.properties.description = f"Exported from {db_path}"
    return workbook


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, default=DEFAULT_DB)
    parser.add_argument("--subject", default="psychology")
    parser.add_argument("--output", type=Path, default=None)
    args = parser.parse_args()

    db_path = args.db.resolve()
    if not db_path.exists():
        parser.error(f"database not found: {db_path}")
    cards = load_cards(db_path, args.subject)
    if not cards:
        parser.error(f"no flashcard concepts found for subject {args.subject}")

    output = args.output
    if output is None:
        DEFAULT_OUT_DIR.mkdir(parents=True, exist_ok=True)
        output = DEFAULT_OUT_DIR / f"flashcards_all_{datetime.now():%Y-%m-%d}.xlsx"
    output = output.resolve()
    output.parent.mkdir(parents=True, exist_ok=True)

    workbook = build_workbook(cards, db_path, args.subject)
    workbook.save(output)
    print(f"exported {len(cards)} flashcards to {output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
