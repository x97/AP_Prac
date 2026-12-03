"use client";

import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { AdminModal } from "@/components/AdminModal";
import { apiGet, apiPost } from "@/lib/api";
import type {
  ClassPlanSchedulePreview,
  StudyPlanList,
} from "@/lib/types";

function pad(value: number) {
  return String(value).padStart(2, "0");
}

function isoDate(year: number, month: number, day: number) {
  return `${year}-${pad(month)}-${pad(day)}`;
}

function parseIso(value: string) {
  const parts = value.split("-").map(Number);
  return { year: parts[0], month: parts[1], day: parts[2] };
}

function todayIso() {
  const now = new Date();
  return isoDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

function addDaysIso(value: string, days: number) {
  const { year, month, day } = parseIso(value);
  const next = new Date(year, month - 1, day + days);
  return isoDate(next.getFullYear(), next.getMonth() + 1, next.getDate());
}

function monthCells(year: number, month: number) {
  const total = new Date(year, month, 0).getDate();
  const lead = (new Date(year, month - 1, 1).getDay() + 6) % 7;
  const cells: Array<{ key: string; day?: number; iso?: string }> = [];
  for (let index = 0; index < lead; index += 1) {
    cells.push({ key: `blank-${index}` });
  }
  for (let day = 1; day <= total; day += 1) {
    cells.push({ key: isoDate(year, month, day), day, iso: isoDate(year, month, day) });
  }
  while (cells.length % 7 !== 0) cells.push({ key: `tail-${cells.length}` });
  return cells;
}

export function ClassPlanAssignModal({
  open,
  classId,
  subjectId,
  onClose,
  onAssigned,
}: {
  open: boolean;
  classId: string;
  subjectId: string;
  onClose: () => void;
  onAssigned: () => void;
}) {
  const initialStart = todayIso();
  const [plans, setPlans] = useState<StudyPlanList | null>(null);
  const [planId, setPlanId] = useState("");
  const [startDate, setStartDate] = useState(initialStart);
  const [endDate, setEndDate] = useState(addDaysIso(initialStart, 29));
  const [selected, setSelected] = useState<string[]>([]);
  const [cursor, setCursor] = useState(() => {
    const { year, month } = parseIso(initialStart);
    return { year, month };
  });
  const [preview, setPreview] = useState<ClassPlanSchedulePreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setError(null);
    setSelected([]);
    setPreview(null);
    apiGet<StudyPlanList>(
      `/study-plans?subject=${encodeURIComponent(subjectId)}&status=active&limit=200&offset=0`,
    )
      .then((value) => {
        if (!alive) return;
        setPlans(value);
        if (!planId && value.plans[0]) setPlanId(value.plans[0].id);
      })
      .catch((e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [open, subjectId, planId]);

  useEffect(() => {
    if (selected.length === 0 || !planId) {
      setPreview(null);
      return;
    }
    let alive = true;
    const timer = setTimeout(() => {
      setPreviewLoading(true);
      apiPost<ClassPlanSchedulePreview>(
        `/classes/${encodeURIComponent(classId)}/plan-assignments/preview?subject=${encodeURIComponent(subjectId)}`,
        {
          plan_id: planId,
          start_date: startDate,
          end_date: endDate,
          study_dates: selected,
        },
      )
        .then((value) => alive && setPreview(value))
        .catch((e: Error) => {
          if (alive) {
            setPreview(null);
            setError(e.message);
          }
        })
        .finally(() => alive && setPreviewLoading(false));
    }, 250);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [classId, subjectId, planId, startDate, endDate, selected]);

  const cells = useMemo(
    () => monthCells(cursor.year, cursor.month),
    [cursor],
  );
  const countByDate = useMemo(() => {
    const map: Record<string, number> = {};
    (preview?.days || []).forEach((day) => {
      map[day.date] = day.item_count;
    });
    return map;
  }, [preview]);

  function toggleDate(value: string) {
    if (value < startDate || value > endDate) return;
    setSelected((prev) =>
      prev.includes(value)
        ? prev.filter((item) => item !== value)
        : [...prev, value].sort(),
    );
  }

  function shiftMonth(delta: number) {
    const index = cursor.year * 12 + cursor.month - 1 + delta;
    setCursor({ year: Math.floor(index / 12), month: (index % 12) + 1 });
  }

  async function submit() {
    if (saving || !planId || selected.length === 0) return;
    setSaving(true);
    setError(null);
    try {
      await apiPost(
        `/classes/${encodeURIComponent(classId)}/plan-assignments?subject=${encodeURIComponent(subjectId)}`,
        {
          plan_id: planId,
          start_date: startDate,
          end_date: endDate,
          study_dates: selected,
        },
      );
      onAssigned();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "分配失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <AdminModal open={open} onClose={onClose} title="给班级分配学习计划" wide>
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block text-[11.5px] text-[var(--muted)] sm:col-span-3">
            学习计划
            <select
              className="a-input mt-1"
              value={planId}
              onChange={(event) => setPlanId(event.target.value)}
            >
              <option value="">选择计划</option>
              {(plans?.plans || []).map((plan) => (
                <option key={plan.id} value={plan.id}>
                  {plan.title} · {plan.item_count} 项
                </option>
              ))}
            </select>
          </label>
          <label className="block text-[11.5px] text-[var(--muted)]">
            开始日期
            <input
              className="a-input mt-1"
              type="date"
              value={startDate}
              onChange={(event) => {
                const value = event.target.value;
                setStartDate(value);
                if (value) {
                  const next = parseIso(value);
                  setCursor({ year: next.year, month: next.month });
                }
                setSelected((prev) => prev.filter((item) => item >= value));
              }}
            />
          </label>
          <label className="block text-[11.5px] text-[var(--muted)]">
            结束日期
            <input
              className="a-input mt-1"
              type="date"
              value={endDate}
              onChange={(event) => {
                const value = event.target.value;
                setEndDate(value);
                setSelected((prev) => prev.filter((item) => item <= value));
              }}
            />
          </label>
          <div className="rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-[11.5px] text-[var(--muted)]">
            已选 <span className="font-semibold text-[var(--ink)]">{selected.length}</span> 天
            {preview && (
              <span>
                {" "}
                · {preview.total_items} 项 / {preview.total_questions} 题
              </span>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-[var(--line)] p-3">
          <div className="mb-2 flex items-center justify-between">
            <button type="button" className="a-btn a-btn-sm" onClick={() => shiftMonth(-1)}>
              <ChevronLeft size={14} />
            </button>
            <div className="text-[13px] font-semibold">
              {cursor.year} 年 {cursor.month} 月
            </div>
            <button type="button" className="a-btn a-btn-sm" onClick={() => shiftMonth(1)}>
              <ChevronRight size={14} />
            </button>
          </div>
          <div className="grid grid-cols-7 text-center text-[10.5px] text-[var(--faint)]">
            {["一", "二", "三", "四", "五", "六", "日"].map((label) => (
              <div key={label} className="py-1">
                {label}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1">
            {cells.map((cell) => {
              if (!cell.iso || !cell.day) {
                return <div key={cell.key} className="h-10" />;
              }
              const disabled = cell.iso < startDate || cell.iso > endDate;
              const active = selected.includes(cell.iso);
              return (
                <button
                  key={cell.key}
                  type="button"
                  disabled={disabled}
                  onClick={() => toggleDate(cell.iso!)}
                  className={[
                    "relative h-10 rounded-lg text-[12px] transition",
                    disabled
                      ? "cursor-not-allowed text-[var(--faint)] opacity-40"
                      : active
                        ? "bg-[var(--primary)] font-semibold text-white"
                        : "bg-[var(--bg)] text-[var(--ink)] hover:border hover:border-[var(--primary)]",
                  ].join(" ")}
                >
                  {cell.day}
                  {active && countByDate[cell.iso] ? (
                    <span className="absolute bottom-0.5 right-1 text-[9px] opacity-90">
                      {countByDate[cell.iso]}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
          {selected.length > 0 && (
            <div className="mt-2 text-[10.5px] text-[var(--faint)]">
              数字表示当天安排的学习项数量。
            </div>
          )}
        </div>

        {previewLoading && (
          <div className="flex items-center gap-2 text-[12px] text-[var(--muted)]">
            <Loader2 size={14} className="animate-spin" /> 正在计算分配…
          </div>
        )}
        {preview && (
          <div className="max-h-[180px] overflow-y-auto rounded-xl border border-[var(--line)] p-3 text-[11.5px]">
            {preview.days.map((day) => (
              <div key={day.date} className="flex items-center justify-between gap-3 py-0.5">
                <span className="font-mono text-[var(--muted)]">{day.date}</span>
                <span>
                  {day.item_count} 项
                  {day.items.length > 0 ? ` · ${day.items.map((item) => item.title).join("、")}` : ""}
                </span>
              </div>
            ))}
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-[#f6d5d2] bg-[var(--danger-soft)] px-3 py-2 text-[12px] text-[var(--danger)]">
            {error}
          </div>
        )}

        <div className="flex justify-end gap-2">
          <button type="button" className="a-btn" onClick={onClose} disabled={saving}>
            取消
          </button>
          <button
            type="button"
            className="a-btn a-btn-primary"
            disabled={saving || !planId || selected.length === 0}
            onClick={() => void submit()}
          >
            {saving ? <Loader2 size={14} className="animate-spin" /> : null}
            {saving ? "分配中…" : "确认分配"}
          </button>
        </div>
      </div>
    </AdminModal>
  );
}
