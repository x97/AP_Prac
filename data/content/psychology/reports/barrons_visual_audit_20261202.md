# Barron's 2027 visual audit — 2026-12-02

Scope: Barron's 2027 Practice Tests 1–3 (`psychology-barrons-2027-pt1/2/3`).

## Result

- Removed all 62 whole-page screenshots (`assets.kind = 'page'`) from the three practice tests.
- Added 54 question-level visuals for 48 questions:
  - 18 figures (graphs, scatterplots, distributions)
  - 28 tables (including three tables stitched across page breaks)
  - 8 option images (four graph choices for pt2 q24; four graph choices for pt3 q4)
- Attached the shared visual to every question in each scenario rather than only the first question.
- Stitched split tables so no rows are lost:
  - pt2 q1–2: pp. 496–497
  - pt2 q9–12: pp. 499–500
  - pt1 q56–58: pp. 452–453
- Added missing visuals that the old page attachments did not cover:
  - pt2 q22: Girl Scout / supervisor evaluation graph (p. 504)
  - pt2 q24: four arousal–performance answer graphs (p. 505)
  - pt3 q46: criticism/praise mile-run graph (p. 578)
  - pt3 q52–54: anxiety/attention scatterplot (p. 580)
- Removed page-only attachments from questions that do not use a visual (e.g. pt1 q14–16, pt2 q44/q71, pt3 q5/q64/q75).
- Restored missing scenario text for pt2 q22 and pt3 q45–46.

## Verification

- Barron's practice tests now contain 56 assets: 18 figure, 30 table, 8 option; zero `page` assets.
- All asset files exist; no duplicate asset IDs or foreign-key violations.
- Release `content-20261202-03` built and validated:
  `OK: release valid (5 expected duplicate-number warnings)`.
- Remaining whole-page assets elsewhere: 18 in the 2018/2019 real exams, not part of this audit.
