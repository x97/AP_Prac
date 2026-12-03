"use client";

import { Loader2, MapPin } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { apiGet, apiPut } from "@/lib/api";
import type { QuestionDetail, StudyTaxonomy } from "@/lib/types";

export function QuestionPlacementEditor({
  question,
  subjectId,
  canEdit,
  onUpdated,
}: {
  question: QuestionDetail;
  subjectId: string;
  canEdit: boolean;
  onUpdated: () => void;
}) {
  const placement = question.placement;
  const primary = placement?.topics.find((item) => item.is_primary) || placement?.topics[0];
  const [taxonomy, setTaxonomy] = useState<StudyTaxonomy | null>(null);
  const [unit, setUnit] = useState(primary?.unit_id || placement?.unit_ids[0] || "");
  const [topic, setTopic] = useState(primary?.topic_id || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    apiGet<StudyTaxonomy>(`/content/taxonomy?subject=${encodeURIComponent(subjectId)}`)
      .then((value) => alive && setTaxonomy(value))
      .catch(() => alive && setTaxonomy(null));
    return () => {
      alive = false;
    };
  }, [subjectId]);

  useEffect(() => {
    const next = placement?.topics.find((item) => item.is_primary) || placement?.topics[0];
    setUnit(next?.unit_id || placement?.unit_ids[0] || "");
    setTopic(next?.topic_id || "");
  }, [question.question_id, placement]);

  const topics = useMemo(
    () =>
      taxonomy?.topics.filter((item) => !unit || item.unit_id === unit) ||
      [],
    [taxonomy, unit],
  );

  if (!placement) return null;

  async function save() {
    if (!unit || !topic || saving) return;
    setSaving(true);
    setError(null);
    try {
      await apiPut(
        `/content/questions/${encodeURIComponent(question.question_id)}/placement?subject=${encodeURIComponent(subjectId)}`,
        { unit_id: unit, topic_id: topic },
      );
      onUpdated();
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mt-4 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[12px] font-medium">
          <MapPin size={14} className="text-[var(--primary)]" />
          所属单元 / 章节
        </div>
        {placement.editable && canEdit && (
          <button
            type="button"
            className="a-btn a-btn-sm a-btn-primary"
            disabled={saving || !unit || !topic}
            onClick={() => void save()}
          >
            {saving ? <Loader2 size={13} className="animate-spin" /> : null}
            {saving ? "保存中…" : "保存归属"}
          </button>
        )}
      </div>

      {!placement.editable ? (
        <div className="mt-2 text-[12px] text-[var(--muted)]">
          该题暂不属于单元练习，不能调整单元/章节。
        </div>
      ) : (
        <>
          {placement.unit_ids.length > 1 && (
            <div className="mt-2 rounded-lg border border-[#f4dfc4] bg-[var(--accent-soft)] px-3 py-2 text-[11.5px] text-[var(--accent)]">
              当前属于 Unit {placement.unit_ids.join("、")}。保存后只保留目标单元，其他单元归属会移除。
            </div>
          )}
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="block text-[11.5px] text-[var(--muted)]">
              Unit
              <select
                className="a-input mt-1"
                value={unit}
                disabled={!canEdit}
                onChange={(event) => {
                  setUnit(event.target.value);
                  setTopic("");
                }}
              >
                <option value="">选择 Unit</option>
                {(taxonomy?.units || []).map((item) => (
                  <option key={item.unit_id} value={item.unit_id}>
                    Unit {item.unit_id} · {item.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-[11.5px] text-[var(--muted)]">
              章节
              <select
                className="a-input mt-1"
                value={topic}
                disabled={!canEdit || !unit}
                onChange={(event) => setTopic(event.target.value)}
              >
                <option value="">选择章节</option>
                {topics.map((item) => (
                  <option key={item.topic_id} value={item.topic_id}>
                    {item.code} · {item.title_zh || item.title_en}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {error && (
            <div className="mt-2 rounded-lg border border-[#f6d5d2] bg-[var(--danger-soft)] px-3 py-2 text-[12px] text-[var(--danger)]">
              {error}
            </div>
          )}
        </>
      )}
    </div>
  );
}
