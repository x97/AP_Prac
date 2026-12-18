#!/usr/bin/env python3
"""Apply the reviewed flashcard workbook to the psychology knowledge DB.

The reviewed workbook (``flashcards_all_<date>_复核整理.xlsx``) contains:

- ``超纲复核 = 新增 · 本轮补充`` rows: new CED-based cards appended as ``psy-add-*``
- ``超纲复核 = 超纲 · ...`` rows: remove from the flashcard pool, but keep the
  concept, KP and all question/graph links intact
- ``超纲复核 = 边缘 · ...`` rows: keep in the pool and rewrite the student-facing
  meaning through ``concept_clusters.description``

Out-of-scope cards are recorded in the ``flashcard_exclusions`` table instead
of deleting concepts, so existing question links, knowledge-graph relations
and review history stay valid.

Usage:
  .venv/bin/python _tools/import_flashcard_review.py --dry-run
  .venv/bin/python _tools/import_flashcard_review.py \
    --excel "/Users/aa/Downloads/flashcards_all_2026-11-28_复核整理.xlsx"
"""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import sqlite3
from datetime import date, datetime
from pathlib import Path
from typing import Any

from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_DB = ROOT / "data/content/psychology/psychology_knowledge.db"
DEFAULT_EXCEL = Path("/Users/aa/Downloads/flashcards_all_2026-11-28_复核整理.xlsx")
DEFAULT_REPORT = (
    ROOT
    / "data/content/psychology/reports/knowledge/flashcard_review_2026-11-28.md"
)
DEFAULT_DIFF_XLSX = ROOT / "data/exports/flashcard_review_diff_2026-12-18.xlsx"

SUBJECT_ID = "psychology"
REVIEW_BATCH = "2026-11-28-review"
CED_BOOK_ID = "psychology-ced-2027"
CED_BOOK_TITLE = "AP Psychology CED 2027"
CED_BOOK_FAMILY = "psychology-ced-ap-psychology"

TIER_SETTINGS = {
    "核心": ("core", 55.0, "approved"),
    "支撑": ("supporting", 30.0, "supporting"),
}

CED_UNIT_TITLES = {
    "1": "Unit 1: Biological Bases of Behavior",
    "2": "Unit 2: Cognition",
    "4": "Unit 4: Social Psychology and Personality",
    "5": "Unit 5: Mental and Physical Health",
}

# Keep the term itself in scope while avoiding excluded details called out by
# the review (DNA mechanism / endocrine glands / gonads).
BORDERLINE_PLAIN_EN = {
    "psy-concept-d50722c8718248ec": (
        "units of heredity passed from parents to offspring"
    ),
    "psy-support-73f1642ef9b72e6e": (
        "chemical messengers that travel through the bloodstream and affect other tissues"
    ),
    "psy-support-470a51ece6ab50d5": (
        "physical features present at birth that are directly involved in reproduction"
    ),
}

EXCLUSIONS_SCHEMA = """
CREATE TABLE IF NOT EXISTS flashcard_exclusions (
    cluster_id   TEXT PRIMARY KEY
                 REFERENCES concept_clusters(cluster_id) ON DELETE CASCADE,
    category     TEXT NOT NULL,
    reason       TEXT NOT NULL,
    review_batch TEXT,
    created_at   TEXT NOT NULL
)
"""


def utcnow_iso() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


def sha256(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def norm_name(text: str) -> str:
    return " ".join(str(text or "").casefold().split())


def load_rows(path: Path) -> list[dict[str, Any]]:
    book = load_workbook(path, read_only=True, data_only=True)
    if "记忆卡片" not in book.sheetnames:
        raise SystemExit(f"missing sheet 记忆卡片 in {path}")
    sheet = book["记忆卡片"]
    iterator = sheet.iter_rows(values_only=True)
    headers = [str(value or "").strip() for value in next(iterator)]
    rows: list[dict[str, Any]] = []
    for raw in iterator:
        if not raw or all(value is None for value in raw):
            continue
        row = {
            headers[index]: ("" if value is None else str(value).strip())
            for index, value in enumerate(raw)
            if index < len(headers)
        }
        if row.get("概念ID"):
            rows.append(row)
    return rows


def review_flags(rows: list[dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
    grouped = {"added": [], "excluded": [], "borderline": [], "unchanged": []}
    for row in rows:
        flag = row.get("超纲复核", "").strip()
        if flag.startswith("新增"):
            grouped["added"].append(row)
        elif flag.startswith("超纲"):
            grouped["excluded"].append(row)
        elif flag.startswith("边缘"):
            grouped["borderline"].append(row)
        else:
            grouped["unchanged"].append(row)
    return grouped


def ensure_schema(conn: sqlite3.Connection) -> None:
    conn.execute(EXCLUSIONS_SCHEMA)


def ensure_ced_book(conn: sqlite3.Connection, today: str) -> None:
    if conn.execute(
        "SELECT 1 FROM books WHERE book_id=?", (CED_BOOK_ID,)
    ).fetchone():
        return
    conn.execute(
        """
        INSERT INTO books (
            book_id, subject_id, title, subtitle, authors, publisher, edition,
            year, isbn, language, book_type, target_exam, target_year,
            source_path, total_pages, pdf_printed_offset, ocr_used,
            classification_status, classification_evidence, created_at,
            book_family_id, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            CED_BOOK_ID,
            SUBJECT_ID,
            CED_BOOK_TITLE,
            "Course and Exam Description",
            "College Board",
            "College Board",
            "2027",
            2026,
            None,
            "en",
            "curriculum_framework",
            "AP Psychology",
            2027,
            "College Board AP Psychology Course and Exam Description (2027)",
            None,
            None,
            0,
            "confirmed",
            json.dumps(
                {
                    "source": "user-reviewed CED checklist",
                    "workbook": "flashcards_all_2026-11-28_复核整理.xlsx",
                },
                ensure_ascii=False,
            ),
            today,
            CED_BOOK_FAMILY,
            "active",
        ),
    )


def ensure_ced_sections(
    conn: sqlite3.Connection,
    rows: list[dict[str, Any]],
) -> dict[str, str]:
    """Create CED unit/topic sections and return topic -> section_id."""
    topics = sorted(
        {
            (row["Unit"], row["Topic"])
            for row in rows
            if row.get("Topic") and row.get("Unit")
        }
    )
    mapping: dict[str, str] = {}
    for unit_label, topic in topics:
        topic_code = topic.split()[0].strip(".")
        unit_id = topic_code.split(".")[0]
        unit_title = CED_UNIT_TITLES.get(unit_id, unit_label)
        unit_section_id = f"{CED_BOOK_ID}-u{unit_id}"
        if not conn.execute(
            "SELECT 1 FROM sections WHERE section_id=?", (unit_section_id,)
        ).fetchone():
            conn.execute(
                """
                INSERT INTO sections (
                    section_id, book_id, parent_id, level, heading,
                    heading_normalized, ordinal, path, is_leaf, excluded,
                    structure_confidence
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    unit_section_id,
                    CED_BOOK_ID,
                    None,
                    0,
                    unit_title,
                    unit_title.casefold(),
                    int(unit_id),
                    unit_title,
                    0,
                    0,
                    1.0,
                ),
            )
        topic_slug = topic_code.replace(".", "-")
        section_id = f"{CED_BOOK_ID}-u{unit_id}-t{topic_slug}"
        if not conn.execute(
            "SELECT 1 FROM sections WHERE section_id=?", (section_id,)
        ).fetchone():
            ordinal = int(topic_code.split(".")[1])
            path = f"{unit_title} > {topic}"
            conn.execute(
                """
                INSERT INTO sections (
                    section_id, book_id, parent_id, level, heading,
                    heading_normalized, ordinal, path, is_leaf, excluded,
                    structure_confidence
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    section_id,
                    CED_BOOK_ID,
                    unit_section_id,
                    1,
                    topic,
                    topic.casefold(),
                    ordinal,
                    path,
                    1,
                    0,
                    1.0,
                ),
            )
        mapping[topic] = section_id
    return mapping


def add_new_card(
    conn: sqlite3.Connection,
    row: dict[str, Any],
    section_id: str,
    today: str,
) -> dict[str, Any]:
    cluster_id = row["概念ID"].strip()
    name = row["术语"].strip()
    plain_en = row["简明释义"].strip()
    quote = row["原文定义"].strip()
    topic = row["Topic"].strip()
    unit_id = topic.split()[0].split(".")[0]
    tier_label = row.get("层级", "").strip()
    if tier_label not in TIER_SETTINGS:
        raise SystemExit(f"unknown tier for {name}: {tier_label!r}")
    weight_tier, weight, status = TIER_SETTINGS[tier_label]
    word_count = len(plain_en.split())
    if not 1 <= word_count <= 10:
        raise SystemExit(f"plain_en word count out of range for {name}: {word_count}")

    quote_hash = sha256(quote)
    kp_id = (
        f"{CED_BOOK_ID}-kp-"
        + hashlib.sha256(
            f"{section_id}|{norm_name(name)}|{quote_hash}".encode()
        ).hexdigest()[:16]
    )
    weight_reason = json.dumps(
        {
            "source": "ced_2027_review",
            "review_batch": REVIEW_BATCH,
            "tier": weight_tier,
            "note": "manual tier from reviewed workbook; weight default by tier",
        },
        ensure_ascii=False,
    )
    now = utcnow_iso()

    existing_concept = conn.execute(
        "SELECT canonical_name FROM concept_clusters WHERE cluster_id=?",
        (cluster_id,),
    ).fetchone()
    if existing_concept and existing_concept[0] != name:
        raise SystemExit(
            f"cluster id collision: {cluster_id} is {existing_concept[0]!r}, "
            f"workbook has {name!r}"
        )
    taken = conn.execute(
        "SELECT cluster_id FROM concept_clusters WHERE subject_id=? "
        "AND canonical_name=? AND cluster_id<>?",
        (SUBJECT_ID, name, cluster_id),
    ).fetchone()
    if taken:
        raise SystemExit(f"concept name already exists: {name} ({taken[0]})")

    # Insert the concept before its KP: knowledge_points.concept_cluster_id
    # references concept_clusters(cluster_id), while concept_clusters.
    # canonical_kp_id is a plain text pointer with no FK.
    if not existing_concept:
        conn.execute(
            """
            INSERT INTO concept_clusters (
                cluster_id, subject_id, canonical_name, canonical_kp_id,
                description, ap_unit, topic, status, weight, weight_tier,
                member_count
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                cluster_id,
                SUBJECT_ID,
                name,
                kp_id,
                None,
                unit_id,
                topic,
                status,
                weight,
                weight_tier,
                1,
            ),
        )

    if not conn.execute(
        "SELECT 1 FROM knowledge_points WHERE kp_id=?", (kp_id,)
    ).fetchone():
        conn.execute(
            """
            INSERT INTO knowledge_points (
                kp_id, book_id, section_id, subheading, name, name_normalized,
                definition_quote, definition_type, definition_language,
                source_page, source_char_start, source_char_end, quote_hash,
                plain_en, plain_word_count, confidence, status, duplicate_of,
                concept_cluster_id, covers_concepts, prompt_version, created_at,
                updated_at, weight, weight_tier, weight_reason
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                kp_id,
                CED_BOOK_ID,
                section_id,
                topic,
                name,
                norm_name(name),
                quote,
                "explicit",
                "en",
                None,
                None,
                None,
                quote_hash,
                plain_en,
                word_count,
                1.0,
                "approved",
                None,
                cluster_id,
                None,
                "ced-2027-review",
                today,
                now,
                weight,
                weight_tier,
                weight_reason,
            ),
        )
    conn.execute(
        """
        INSERT INTO concept_members (
            cluster_id, kp_id, relation, confidence, evidence
        ) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(cluster_id, kp_id) DO NOTHING
        """,
        (cluster_id, kp_id, "exact", 1.0, "CED 2027 canonical source"),
    )
    return {
        "cluster_id": cluster_id,
        "kp_id": kp_id,
        "term": name,
        "unit": unit_id,
        "topic": topic,
        "tier": weight_tier,
        "weight": weight,
        "plain_en": plain_en,
        "definition_quote": quote,
    }


def apply(
    db_path: Path,
    excel_path: Path,
    *,
    dry_run: bool = False,
    backup: bool = True,
) -> dict[str, Any]:
    rows = load_rows(excel_path)
    flags = review_flags(rows)
    today = date.today().isoformat()
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")

    if not dry_run and backup:
        backup_path = db_path.with_name(
            f"{db_path.name}.bak-{stamp}-before-flashcard-review-2026-11-28"
        )
        shutil.copy2(db_path, backup_path)
        print(f"backup: {backup_path}")

    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")

    existing_ids = {
        row["cluster_id"]
        for row in conn.execute(
            "SELECT cluster_id FROM concept_clusters WHERE subject_id=?",
            (SUBJECT_ID,),
        )
    }
    listed_ids = {row["概念ID"].strip() for row in rows}
    missing_from_workbook = sorted(existing_ids - listed_ids)
    unknown_in_workbook = sorted(
        row["概念ID"].strip()
        for row in rows
        if not row["概念ID"].strip().startswith("psy-add-")
        and row["概念ID"].strip() not in existing_ids
    )
    if missing_from_workbook:
        raise SystemExit(
            "local concepts missing from workbook: "
            + ", ".join(missing_from_workbook[:10])
        )
    if unknown_in_workbook:
        raise SystemExit(
            "workbook references unknown concepts: "
            + ", ".join(unknown_in_workbook[:10])
        )

    before = {
        "concepts": len(existing_ids),
        "kps": conn.execute(
            "SELECT COUNT(*) FROM knowledge_points"
        ).fetchone()[0],
    }

    if dry_run:
        print("dry-run; no changes written")
        print(f"rows: {len(rows)}")
        print(f"new cards: {len(flags['added'])}")
        print(f"out-of-scope cards to exclude: {len(flags['excluded'])}")
        print(f"borderline cards to rewrite: {len(flags['borderline'])}")
        em_count = conn.execute(
            "SELECT COUNT(*) FROM concept_clusters "
            "WHERE subject_id=? AND ap_unit='EM'",
            (SUBJECT_ID,),
        ).fetchone()[0]
        print(f"EM concepts to reclassify as Unit 5: {em_count}")
        for row in flags["added"]:
            print(
                "  +",
                row["概念ID"],
                row["术语"],
                "|",
                row["Unit"],
                "|",
                row["Topic"],
                "|",
                row["层级"],
            )
        for row in flags["excluded"]:
            print("  -", row["概念ID"], row["术语"], "|", row["超纲复核"])
        for row in flags["borderline"]:
            print("  ~", row["概念ID"], row["术语"], "|", row["超纲复核"])
        conn.close()
        return {
            "dry_run": True,
            "rows": len(rows),
            "added": flags["added"],
            "excluded": flags["excluded"],
            "borderline": flags["borderline"],
        }

    now = utcnow_iso()
    with conn:
        ensure_schema(conn)
        ensure_ced_book(conn, today)
        section_by_topic = ensure_ced_sections(conn, flags["added"])

        added_cards = [
            add_new_card(conn, row, section_by_topic[row["Topic"]], today)
            for row in flags["added"]
        ]

        excluded_ids: set[str] = set()
        for row in flags["excluded"]:
            cluster_id = row["概念ID"].strip()
            excluded_ids.add(cluster_id)
            flag = row["超纲复核"].strip()
            reason = flag.split("·", 1)[1].strip() if "·" in flag else flag
            conn.execute(
                """
                INSERT INTO flashcard_exclusions (
                    cluster_id, category, reason, review_batch, created_at
                ) VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(cluster_id) DO UPDATE SET
                    category=excluded.category,
                    reason=excluded.reason,
                    review_batch=excluded.review_batch,
                    created_at=excluded.created_at
                """,
                (cluster_id, "out_of_scope", reason, REVIEW_BATCH, now),
            )
        placeholders = ",".join("?" for _ in excluded_ids) or "''"
        conn.execute(
            f"DELETE FROM flashcard_exclusions "
            f"WHERE review_batch=? AND cluster_id NOT IN ({placeholders})",
            (REVIEW_BATCH, *sorted(excluded_ids)),
        )

        borderline_changes: list[dict[str, Any]] = []
        for row in flags["borderline"]:
            cluster_id = row["概念ID"].strip()
            new_plain = BORDERLINE_PLAIN_EN.get(cluster_id)
            if not new_plain:
                raise SystemExit(f"missing borderline rewrite for {cluster_id}")
            old = conn.execute(
                """
                SELECT COALESCE(NULLIF(c.description, ''), k.plain_en)
                FROM concept_clusters c
                JOIN knowledge_points k ON k.kp_id=c.canonical_kp_id
                WHERE c.cluster_id=?
                """,
                (cluster_id,),
            ).fetchone()
            conn.execute(
                "UPDATE concept_clusters SET description=? WHERE cluster_id=?",
                (new_plain, cluster_id),
            )
            borderline_changes.append(
                {
                    "cluster_id": cluster_id,
                    "term": row["术语"],
                    "flag": row["超纲复核"],
                    "old_plain_en": old[0] if old else "",
                    "new_plain_en": new_plain,
                }
            )

        em_rows = conn.execute(
            "SELECT cluster_id, canonical_name FROM concept_clusters "
            "WHERE subject_id=? AND ap_unit='EM' ORDER BY canonical_name",
            (SUBJECT_ID,),
        ).fetchall()
        conn.execute(
            "UPDATE concept_clusters SET ap_unit='5' "
            "WHERE subject_id=? AND ap_unit='EM'",
            (SUBJECT_ID,),
        )

    after = {
        "concepts": conn.execute(
            "SELECT COUNT(*) FROM concept_clusters WHERE subject_id=?",
            (SUBJECT_ID,),
        ).fetchone()[0],
        "kps": conn.execute(
            "SELECT COUNT(*) FROM knowledge_points"
        ).fetchone()[0],
        "exclusions": conn.execute(
            "SELECT COUNT(*) FROM flashcard_exclusions"
        ).fetchone()[0],
    }
    integrity = conn.execute("PRAGMA integrity_check").fetchone()[0]
    fk = conn.execute("PRAGMA foreign_key_check").fetchall()
    conn.close()
    if integrity != "ok" or fk:
        raise SystemExit(f"database check failed: integrity={integrity} fk={fk[:3]}")

    result = {
        "rows": len(rows),
        "before": before,
        "after": after,
        "added_cards": added_cards,
        "excluded_rows": flags["excluded"],
        "borderline_changes": borderline_changes,
        "em_reclassified": [dict(row) for row in em_rows],
    }
    return result


def write_report(
    result: dict[str, Any],
    excel_path: Path,
    report_path: Path,
    diff_xlsx: Path | None = None,
) -> None:
    report_path.parent.mkdir(parents=True, exist_ok=True)
    before = result["before"]
    after = result["after"]
    excluded_n = len(result["excluded_rows"])
    added_n = len(result["added_cards"])
    pool_before = before["concepts"]
    pool_after = pool_before - excluded_n + added_n

    lines: list[str] = []
    lines.append("# 记忆词卡复核整理（2026-11-28 工作表）\n")
    lines.append(f"- 来源表格：`{excel_path}`")
    lines.append("- 处理方式：原概念/KP/题目关联全部保留；超纲卡只移出记忆卡池。\n")
    lines.append("## 一、总体对比\n")
    lines.append("| 指标 | 原内容库 | 新词卡池 | 变化 |")
    lines.append("|---|---:|---:|---:|")
    lines.append(
        f"| 记忆词卡 | {pool_before} | {pool_after} | {pool_after - pool_before:+d} |"
    )
    lines.append(
        f"| 新增词卡 | — | {added_n} | +{added_n} |"
    )
    lines.append(
        f"| 移出词卡池（概念保留） | — | {excluded_n} | -{excluded_n} |"
    )
    lines.append(
        f"| 概念总数（含关联） | {before['concepts']} | {after['concepts']} | {after['concepts'] - before['concepts']:+d} |"
    )
    lines.append(
        f"| 原始知识点 KP | {before['kps']} | {after['kps']} | {after['kps'] - before['kps']:+d} |"
    )
    lines.append("")
    lines.append(
        f"结论：新增 {added_n} 张，移出词卡池 {excluded_n} 张，词卡池净变化 "
        f"{pool_after - pool_before:+d} 张（{pool_before} → {pool_after}）。"
        "被移出的概念及其 KP、题目关联、知识图谱关系均未删除。\n"
    )

    lines.append("## 二、新增词卡（21 张）\n")
    lines.append("| 概念ID | 术语 | Unit | Topic | 层级 | 权重 | 星级 | 简明释义 |")
    lines.append("|---|---|---|---|---|---:|---:|---|")
    for card in result["added_cards"]:
        stars = (
            5
            if card["weight"] >= 75
            else 4
            if card["weight"] >= 60
            else 3
            if card["weight"] >= 45
            else 2
            if card["weight"] >= 30
            else 1
        )
        lines.append(
            f"| `{card['cluster_id']}` | {card['term']} | Unit {card['unit']} | "
            f"{card['topic']} | {card['tier']} | {card['weight']:.1f} | {stars} | "
            f"{card['plain_en']} |"
        )
    lines.append("")

    lines.append("## 三、移出记忆卡池（33 张，概念不删除）\n")
    lines.append("| 概念ID | 术语 | 原因 |")
    lines.append("|---|---|---|")
    for row in result["excluded_rows"]:
        lines.append(
            f"| `{row['概念ID']}` | {row['术语']} | {row['超纲复核']} |"
        )
    lines.append("")

    lines.append("## 四、边缘卡保留并改写释义（3 张）\n")
    lines.append("| 概念ID | 术语 | 原简明释义 | 新简明释义 | 复核说明 |")
    lines.append("|---|---|---|---|---|")
    for change in result["borderline_changes"]:
        lines.append(
            f"| `{change['cluster_id']}` | {change['term']} | "
            f"{change['old_plain_en']} | {change['new_plain_en']} | "
            f"{change['flag']} |"
        )
    lines.append("")

    lines.append("## 五、数据修正\n")
    lines.append(
        "- 原 `ap_unit='EM'`（「研究方法（扩展）」）的 9 条 I/O 心理学概念改为 Unit 5，"
        "不再出现在研究方法的发卡池里："
    )
    for row in result["em_reclassified"]:
        lines.append(f"  - {row['canonical_name']} (`{row['cluster_id']}`)")
    lines.append(
        "- 导出脚本修正 Unit 标签重复前缀（原 `Unit 1 Unit 1 生物基础` → `Unit 1 生物基础`）。"
    )
    lines.append("")

    lines.append("## 六、与本地原词卡对比\n")
    lines.append(
        f"- 本地原词卡（导出表）共 {result['rows'] - added_n} 张：全部仍在工作表中，除 3 张"
        "边缘卡改写简明释义外，原有术语、原文定义、权重均未改动。"
    )
    lines.append(
        f"- 工作表比本地原词卡新增 {added_n} 张（`psy-add-*`）；"
        f"标为「超纲」{excluded_n} 张从词卡池移除；"
        "标为「边缘」3 张保留并改写简明释义。"
    )
    lines.append(
        "- 词卡池实际新增：见第二节；词卡池实际去掉：见第三节（概念仍保留在库中）。"
    )
    lines.append("")
    report_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"report: {report_path}")

    if diff_xlsx is not None:
        write_diff_workbook(result, diff_xlsx)


def write_diff_workbook(result: dict[str, Any], path: Path) -> None:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill

    header_fill = PatternFill("solid", fgColor="1F3A68")
    header_font = Font(color="FFFFFF", bold=True)

    def fill_sheet(sheet, headers: list[str], rows: list[list[Any]], widths: list[int]):
        sheet.append(headers)
        for cell in sheet[1]:
            cell.fill = header_fill
            cell.font = header_font
        for row in rows:
            sheet.append(row)
        for index, width in enumerate(widths, start=1):
            sheet.column_dimensions[sheet.cell(row=1, column=index).column_letter].width = width
        for row in sheet.iter_rows(min_row=2):
            for cell in row:
                cell.alignment = Alignment(vertical="top", wrap_text=True)
        sheet.freeze_panes = "A2"
        sheet.auto_filter.ref = sheet.dimensions

    workbook = Workbook()
    summary = workbook.active
    summary.title = "汇总"
    before = result["before"]
    after = result["after"]
    excluded_n = len(result["excluded_rows"])
    added_n = len(result["added_cards"])
    summary_rows = [
        ["原词卡数", before["concepts"]],
        ["新增词卡", added_n],
        ["移出词卡池（概念保留）", excluded_n],
        ["新词卡池", before["concepts"] - excluded_n + added_n],
        ["概念总数（处理前）", before["concepts"]],
        ["概念总数（处理后）", after["concepts"]],
        ["原始知识点 KP（处理前）", before["kps"]],
        ["原始知识点 KP（处理后）", after["kps"]],
    ]
    fill_sheet(summary, ["指标", "数值"], summary_rows, [32, 16])

    added = workbook.create_sheet("新增")
    fill_sheet(
        added,
        ["概念ID", "术语", "Unit", "Topic", "层级", "权重", "简明释义", "原文定义"],
        [
            [
                card["cluster_id"],
                card["term"],
                f"Unit {card['unit']}",
                card["topic"],
                card["tier"],
                card["weight"],
                card["plain_en"],
                card["definition_quote"],
            ]
            for card in result["added_cards"]
        ],
        [28, 28, 14, 36, 11, 8, 50, 60],
    )
    removed = workbook.create_sheet("移出词卡池")
    fill_sheet(
        removed,
        ["概念ID", "术语", "复核原因"],
        [
            [row["概念ID"], row["术语"], row["超纲复核"]]
            for row in result["excluded_rows"]
        ],
        [28, 34, 60],
    )
    borderline = workbook.create_sheet("边缘改写")
    fill_sheet(
        borderline,
        ["概念ID", "术语", "原简明释义", "新简明释义", "复核说明"],
        [
            [
                item["cluster_id"],
                item["term"],
                item["old_plain_en"],
                item["new_plain_en"],
                item["flag"],
            ]
            for item in result["borderline_changes"]
        ],
        [28, 28, 48, 48, 48],
    )
    path.parent.mkdir(parents=True, exist_ok=True)
    workbook.save(path)
    print(f"diff workbook: {path}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, default=DEFAULT_DB)
    parser.add_argument("--excel", type=Path, default=DEFAULT_EXCEL)
    parser.add_argument("--report", type=Path, default=DEFAULT_REPORT)
    parser.add_argument("--diff-xlsx", type=Path, default=DEFAULT_DIFF_XLSX)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--no-backup", action="store_true")
    args = parser.parse_args()

    if not args.db.exists():
        parser.error(f"database not found: {args.db}")
    if not args.excel.exists():
        parser.error(f"workbook not found: {args.excel}")

    result = apply(
        args.db, args.excel, dry_run=args.dry_run, backup=not args.no_backup
    )
    if args.dry_run:
        return 0

    print(
        f"concepts: {result['before']['concepts']} -> {result['after']['concepts']}"
    )
    print(f"kps: {result['before']['kps']} -> {result['after']['kps']}")
    print(f"added cards: {len(result['added_cards'])}")
    print(f"excluded from pool (kept): {len(result['excluded_rows'])}")
    print(f"borderline rewritten: {len(result['borderline_changes'])}")
    print(f"EM reclassified to Unit 5: {len(result['em_reclassified'])}")
    write_report(result, args.excel, args.report, args.diff_xlsx)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
