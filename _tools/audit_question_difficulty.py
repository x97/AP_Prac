#!/usr/bin/env python3
"""Audit the current 1-5 star difficulty ratings against a content rubric.

Reads a snapshot of question_stars + question_admin_notes (TSV) and the
active content release. It does not modify the app database.

Usage:
  .venv/bin/python _tools/audit_question_difficulty.py \
    --ratings data/exports/question_difficulty_current_20261130.tsv \
    --release data/releases/content-20261129-04
"""

from __future__ import annotations

import argparse
import csv
import json
import re
import sqlite3
import statistics
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_RATINGS = ROOT / "data" / "exports" / "question_difficulty_current_20261130.tsv"
DEFAULT_RELEASE = ROOT / "data" / "releases" / "content-20261129-04"
OUT_XLSX = ROOT / "data" / "exports" / "question_difficulty_audit_20261130.xlsx"
OUT_JSON = ROOT / "data" / "exports" / "question_difficulty_audit_20261130.json"

WORD_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9'’\-]*")
RESEARCH = re.compile(
    r"\b(study|studies|researcher|researchers|experiment|experimental|participants|"
    r"sample|sampling|variable|variables|correlation|correlational|survey|case study|"
    r"naturalistic|longitudinal|cross-sectional|random assignment|independent variable|"
    r"dependent variable|operational definition|validity|reliable|reliability|ethics|"
    r"ethical|irb|hypothesis|hypotheses|data|statistic|statistical|mean|median|mode|"
    r"standard deviation|distribution|graph|table)\b",
    re.I,
)
STATS = re.compile(
    r"\b(mean|median|mode|standard deviation|variance|range|correlation|correlational|"
    r"statistic|statistical|significance|distribution|percentile|z-score|graph|table|"
    r"data|variable|variables)\b",
    re.I,
)
SCENARIO = re.compile(
    r"\b(dr\.|researcher|researchers|study|studies|experiment|participants|students|"
    r"teacher|patient|child|children|man|woman|company|school|team|group|psychologist|"
    r"therapist|counselor)\b",
    re.I,
)
DEFINITION = re.compile(
    r"\b(refers to|is defined as|is called|best defined|best describes|"
    r"which of the following is the|the term|is the tendency|is best described as)\b",
    re.I,
)
IDENTIFY = re.compile(
    r"\b(labeled|indicated|represented|shown above|in the diagram|in the figure|"
    r"part of the|area marked|which part|which structure|identified by|marked)\b",
    re.I,
)
DATA = re.compile(
    r"\b(graph|table|data|results|distribution|correlation|mean|median|mode|range|"
    r"percentile|percent|rate|trend|according to|shown below)\b",
    re.I,
)
IDENTIFY_DESIGN = re.compile(
    r"\b(what|which)\b.*\b(type|kind|method|methodology|design|study|research)\b", re.I
)
EVALUATE = re.compile(
    r"\b(strength|weakness|limitation|advantage|disadvantage|ethical|ethics|validity|"
    r"reliable|reliability|conclusion|infer|cause-effect|causal|best explains|"
    r"most accurate|supported)\b",
    re.I,
)
CALC = re.compile(
    r"\b(calculate|difference|percent|percentile|mean|median|mode|range|correlation|"
    r"slope|trend|strongest|weakest|highest|lowest)\b",
    re.I,
)
INLINE_DATA = re.compile(
    r"(\b(table|data|graph)\b.*\b(below|above|shown)\b|\b\d+(\.\d+)?\s*(%|percent)\b|"
    r"\b\d+\s+\d+\s+\d+\b)",
    re.I,
)

FLAG_INFO = {
    "option_image_low": ("选项图被低估", "P1", "图示选项至少 3★；四图比较 4★"),
    "visual_low_nonident": ("图表/材料被低估", "P2", "按图表读取难度上调 1-2★"),
    "context_long_low": ("共享材料被忽略", "P2", "按完整 context 重评，通常 3-4★"),
    "chart_no_visual": ("图表标签缺少实际图表", "P1", "先补资源/改标签，再重评"),
    "research_identify_short_high": ("研究设计识别被高估", "P2", "识别设计通常 3★"),
    "chart_simple_high": ("简单图表读取被高估", "P2", "直接读数通常 3★"),
    "borderline_context": ("长材料边界题", "P3", "建议人工复核"),
    "five_option_low": ("5 选项格式未计分", "P3", "格式本身不自动加星，建议复核"),
}

# Manual triage of the 12 chart-template questions without a visual asset.
CHART_ISSUES = {
    "psychology-2022-mcq-018": "missing_asset",
    "psychology-barrons-2027-pt1-mcq-017": "inline_data",
    "psychology-barrons-2027-pt1-mcq-059": "inline_data",
    "psychology-barrons-2027-pt1-mcq-060": "inline_data",
    "psychology-barrons-2027-pt3-mcq-021": "missing_asset",
    "psychology-barrons-2027-pt3-mcq-046": "missing_asset",
    "psychology-barrons-2027-pt3-mcq-053": "missing_asset",
    "psychology-cb26-mock1-0036": "missing_asset",
    "psychology-cb26-u2-0098": "label_error",
    "psychology-cb26-u3-0161": "label_error",
    "psychology-cb26-u3-0183": "label_error",
    "psychology-cb26-u4-0200": "label_error",
}


def word_count(text: str | None) -> int:
    return len(WORD_RE.findall(text or ""))


def tokens(text: str) -> set[str]:
    stop = set(
        "the a an of to in on for with and or is are was were be been being that this "
        "these those it its as by from at which who whom whose what when where why how "
        "does do did not no all any some more most other such only also can could would "
        "should may might must than then there their they them he she his her you your we "
        "our i".split()
    )
    return {w.lower() for w in WORD_RE.findall(text or "") if w.lower() not in stop and len(w) > 2}


def jaccard(a: set[str], b: set[str]) -> float:
    return len(a & b) / len(a | b) if a and b else 0.0


def load_ratings(path: Path) -> dict[str, dict[str, Any]]:
    rows: dict[str, dict[str, Any]] = {}
    with path.open(encoding="utf-8") as fh:
        for line in fh:
            question_id, stars, note = line.rstrip("\n").split("\t", 2)
            rows[question_id] = {"stars": int(stars), "note": note}
    return rows


def read_questions(
    release: Path, ratings: dict[str, dict[str, Any]]
) -> list[dict[str, Any]]:
    exam = sqlite3.connect(release / "exam.db")
    exam.row_factory = sqlite3.Row
    knowledge = sqlite3.connect(release / "knowledge.db")
    knowledge.row_factory = sqlite3.Row
    papers = {
        row["paper_id"]: row["title"]
        for row in exam.execute("SELECT paper_id, title FROM papers")
    }
    items: list[dict[str, Any]] = []
    for question_id, rating in ratings.items():
        q = exam.execute(
            "SELECT stem, context, paper_id, number FROM questions WHERE question_id=?",
            (question_id,),
        ).fetchone()
        if not q:
            continue
        options = exam.execute(
            "SELECT content FROM options WHERE question_id=? ORDER BY label",
            (question_id,),
        ).fetchall()
        kinds = {
            row["kind"]
            for row in exam.execute(
                "SELECT DISTINCT kind FROM assets WHERE question_id=?", (question_id,)
            )
        }
        option_image = bool(
            exam.execute(
                "SELECT 1 FROM assets WHERE question_id=? AND option_label IS NOT NULL LIMIT 1",
                (question_id,),
            ).fetchone()
        )
        core = knowledge.execute(
            "SELECT COUNT(*) FROM question_concept_links WHERE question_id=? AND relation_type='core'",
            (question_id,),
        ).fetchone()[0]
        confusable = knowledge.execute(
            "SELECT COUNT(*) FROM question_concept_links WHERE question_id=? AND relation_type='confusable'",
            (question_id,),
        ).fetchone()[0]
        units = [
            row[0]
            for row in knowledge.execute(
                """
                SELECT DISTINCT c.ap_unit
                FROM question_concept_links l
                JOIN concept_clusters c ON c.cluster_id=l.concept_id
                WHERE l.question_id=? AND c.ap_unit IS NOT NULL
                """,
                (question_id,),
            )
        ]
        topics = [
            row[0]
            for row in knowledge.execute(
                """
                SELECT DISTINCT c.topic
                FROM question_concept_links l
                JOIN concept_clusters c ON c.cluster_id=l.concept_id
                WHERE l.question_id=? AND c.topic IS NOT NULL
                """,
                (question_id,),
            )
        ]
        option_lengths = [word_count(row["content"]) for row in options]
        option_sets = [tokens(row["content"]) for row in options if row["content"]]
        similarities = [
            jaccard(option_sets[i], option_sets[j])
            for i in range(len(option_sets))
            for j in range(i + 1, len(option_sets))
        ]
        stem = q["stem"] or ""
        context = q["context"] or ""
        text = f"{stem} {context}"
        stem_words = word_count(stem)
        context_words = word_count(context)
        total_words = stem_words + context_words
        visual = bool(kinds & {"figure", "table", "option"})
        items.append(
            {
                "question_id": question_id,
                "paper_id": q["paper_id"],
                "paper_title": papers.get(q["paper_id"], q["paper_id"]),
                "number": q["number"],
                "stem": stem,
                "context": context,
                "stars": rating["stars"],
                "note": rating["note"],
                "template": rating["note"].split("：", 1)[0],
                "options": len(options),
                "stem_words": stem_words,
                "context_words": context_words,
                "total_words": total_words,
                "visual": visual,
                "option_image": option_image,
                "kinds": sorted(kinds),
                "core": core,
                "confusable": confusable,
                "units": units,
                "topics": topics,
                "avg_option_words": round(statistics.mean(option_lengths), 1)
                if option_lengths
                else 0,
                "max_option_words": max(option_lengths) if option_lengths else 0,
                "option_similarity": round(max(similarities), 2) if similarities else 0,
                "research": bool(RESEARCH.search(text)),
                "stats": bool(STATS.search(text)),
                "scenario": bool(SCENARIO.search(stem)),
                "definition": bool(DEFINITION.search(stem)),
                "identify": bool(IDENTIFY.search(stem)),
                "data": bool(DATA.search(text)),
                "evaluate": bool(EVALUATE.search(text)),
                "calc": bool(CALC.search(text)),
                "inline_data": bool(INLINE_DATA.search(text)),
            }
        )
    exam.close()
    knowledge.close()
    return items


def add_flags(item: dict[str, Any]) -> None:
    flags: list[str] = []
    suggestions: list[int] = []
    stars = item["stars"]
    if item["option_image"] and stars <= 2:
        flags.append("option_image_low")
        suggestions.append(4 if item["calc"] else 3)
    if item["visual"] and stars <= 2:
        if not (item["identify"] and not item["data"]):
            flags.append("visual_low_nonident")
            suggested = 4 if item["data"] and item["total_words"] >= 50 else 3
            suggestions.append(suggested)
    if item["total_words"] >= 80 and stars <= 2:
        flags.append("context_long_low")
        suggestions.append(4 if item["stats"] or item["data"] else 3)
    if item["template"] == "综合推理·图表分析" and not item["visual"]:
        flags.append("chart_no_visual")
        issue = CHART_ISSUES.get(item["question_id"], "missing_asset")
        item["chart_issue"] = issue
        if issue == "label_error":
            suggestions.append(3)
    if (
        item["template"] in ("强干扰·研究方法辨析", "综合推理·研究设计判断")
        and IDENTIFY_DESIGN.search(f"{item['stem']} {item['context']}")
        and item["total_words"] < 100
        and stars >= 4
    ):
        flags.append("research_identify_short_high")
        suggestions.append(3)
    if (
        item["template"] == "综合推理·图表分析"
        and item["visual"]
        and not item["calc"]
        and item["total_words"] < 100
        and stars == 5
    ):
        flags.append("chart_simple_high")
        suggestions.append(3)
    if item["context_words"] >= 60 and stars == 3:
        flags.append("borderline_context")
    if item["options"] == 5 and stars <= 2:
        flags.append("five_option_low")
    item["flags"] = flags
    item["suggested"] = max(suggestions) if suggestions else None
    priorities = [FLAG_INFO[f][1] for f in flags if f in FLAG_INFO]
    item["priority"] = min(priorities) if priorities else ""
    labels = []
    for flag in flags:
        if flag == "chart_no_visual":
            labels.append(
                {
                    "missing_asset": "缺少图表资源",
                    "inline_data": "数据内嵌题干，标签可保留",
                    "label_error": "图表标签错误",
                }.get(item.get("chart_issue"), FLAG_INFO[flag][0])
            )
        elif flag in FLAG_INFO:
            labels.append(FLAG_INFO[flag][0])
    item["flag_text"] = "；".join(labels)


def counts(items: list[dict[str, Any]]) -> dict[str, Any]:
    flag_counts = Counter()
    for item in items:
        for flag in item["flags"]:
            flag_counts[flag] += 1
    flagged = [item for item in items if item["flags"]]
    high = [item for item in flagged if item["priority"] in ("P1", "P2")]
    return {
        "questions": len(items),
        "stars": dict(sorted(Counter(item["stars"] for item in items).items())),
        "templates": {
            key: dict(sorted(value.items()))
            for key, value in sorted(
                (
                    template,
                    Counter(item["stars"] for item in items if item["template"] == template),
                )
                for template in {item["template"] for item in items}
            )
        },
        "flag_counts": dict(flag_counts.most_common()),
        "flagged": len(flagged),
        "high_priority": len(high),
        "flagged_by_star": dict(sorted(Counter(item["stars"] for item in flagged).items())),
        "five_options": sum(1 for item in items if item["options"] == 5),
        "five_option_low": sum(
            1 for item in items if item["options"] == 5 and item["stars"] <= 2
        ),
        "visual_low": sum(
            1 for item in items if item["visual"] and item["stars"] <= 2
        ),
        "long_context_low": sum(
            1 for item in items if item["total_words"] >= 80 and item["stars"] <= 2
        ),
    }


def write_excel(items: list[dict[str, Any]], summary: dict[str, Any]) -> None:
    OUT_XLSX.parent.mkdir(parents=True, exist_ok=True)
    wb = Workbook()
    header_fill = PatternFill("solid", fgColor="DDEBF7")
    header_font = Font(bold=True)
    wrap = Alignment(wrap_text=True, vertical="top")

    def style(ws):
        for cell in ws[1]:
            cell.fill = header_fill
            cell.font = header_font
            cell.alignment = Alignment(wrap_text=True, vertical="center")
        ws.freeze_panes = "A2"
        ws.auto_filter.ref = ws.dimensions
        for column in ws.columns:
            width = min(60, max(10, max(len(str(c.value or "")) for c in column) + 2))
            ws.column_dimensions[get_column_letter(column[0].column)].width = width

    ws = wb.active
    ws.title = "审计汇总"
    rows = [
        ("题目总数", summary["questions"]),
        ("有审计标记", summary["flagged"]),
        ("P1/P2 重点复核", summary["high_priority"]),
        ("5 选项题", summary["five_options"]),
        ("5 选项且 1-2★", summary["five_option_low"]),
        ("图表题且 1-2★", summary["visual_low"]),
        ("长材料且 1-2★", summary["long_context_low"]),
        ("", ""),
        ("星级", "题数"),
    ]
    for star, count in summary["stars"].items():
        rows.append((f"{star}★", count))
    rows.append(("", ""))
    rows.append(("标记", "题数"))
    for flag, count in summary["flag_counts"].items():
        rows.append((FLAG_INFO.get(flag, (flag,))[0], count))
    for row in rows:
        ws.append(row)
    style(ws)

    ws = wb.create_sheet("重点复核")
    ws.append(
        [
            "优先级",
            "题目ID",
            "试卷",
            "题号",
            "当前星级",
            "建议星级（待复核）",
            "审计标记",
            "当前备注",
            "题干摘要",
            "选项数",
            "题干词数",
            "上下文词数",
            "视觉类型",
            "核心概念",
            "单元",
            "主题",
        ]
    )
    flagged = sorted(
        [item for item in items if item["flags"]],
        key=lambda item: (
            {"P1": 0, "P2": 1, "P3": 2}.get(item["priority"], 9),
            item["stars"],
            item["question_id"],
        ),
    )
    for item in flagged:
        ws.append(
            [
                item["priority"],
                item["question_id"],
                item["paper_title"],
                item["number"],
                item["stars"],
                item["suggested"] if item["suggested"] else "",
                item["flag_text"],
                item["note"],
                item["stem"][:300],
                item["options"],
                item["stem_words"],
                item["context_words"],
                "/".join(item["kinds"]),
                item["core"],
                ",".join(item["units"]),
                ",".join(item["topics"][:2]),
            ]
        )
    style(ws)
    for row in ws.iter_rows(min_row=2):
        for cell in row:
            cell.alignment = wrap

    ws = wb.create_sheet("全部题目")
    ws.append(
        [
            "题目ID",
            "试卷",
            "题号",
            "当前星级",
            "当前备注",
            "审计标记",
            "建议星级（待复核）",
            "题干摘要",
            "选项数",
            "题干词数",
            "上下文词数",
            "视觉类型",
            "选项图",
            "核心概念",
            "易混概念",
            "单元",
            "主题",
        ]
    )
    for item in sorted(items, key=lambda item: (item["paper_id"], item["number"])):
        ws.append(
            [
                item["question_id"],
                item["paper_title"],
                item["number"],
                item["stars"],
                item["note"],
                item["flag_text"],
                item["suggested"] if item["suggested"] else "",
                item["stem"][:300],
                item["options"],
                item["stem_words"],
                item["context_words"],
                "/".join(item["kinds"]),
                "Y" if item["option_image"] else "",
                item["core"],
                item["confusable"],
                ",".join(item["units"]),
                ",".join(item["topics"][:2]),
            ]
        )
    style(ws)
    for row in ws.iter_rows(min_row=2):
        for cell in row:
            cell.alignment = wrap

    ws = wb.create_sheet("模板分布")
    ws.append(["模板", "星级", "题数"])
    for template, stars in summary["templates"].items():
        for star, count in stars.items():
            ws.append([template, star, count])
    style(ws)

    wb.save(OUT_XLSX)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ratings", type=Path, default=DEFAULT_RATINGS)
    parser.add_argument("--release", type=Path, default=DEFAULT_RELEASE)
    args = parser.parse_args()

    ratings = load_ratings(args.ratings)
    items = read_questions(args.release, ratings)
    for item in items:
        add_flags(item)
    summary = counts(items)

    OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
    OUT_JSON.write_text(
        json.dumps({"summary": summary, "items": items}, ensure_ascii=False, indent=2)
        + "\n",
        encoding="utf-8",
    )
    write_excel(items, summary)
    print(f"questions={summary['questions']} flagged={summary['flagged']} high={summary['high_priority']}")
    print("flags", summary["flag_counts"])
    print(f"wrote {OUT_XLSX}")
    print(f"wrote {OUT_JSON}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
