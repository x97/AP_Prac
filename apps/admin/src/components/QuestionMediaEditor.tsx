"use client";

import { Image as ImageIcon, Loader2, Trash2, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { apiDelete, apiPut, apiUpload } from "@/lib/api";
import type { QuestionAsset, QuestionDetail } from "@/lib/types";

type Role = "figure" | "table";

const ROLE_META: Record<Role, { label: string; purpose: string; hint: string }> = {
  figure: {
    label: "主图",
    purpose: "question_figure",
    hint: "题目的主图 / 图表；替换后会隐藏该题原有的其他主图。",
  },
  table: {
    label: "数据表格图",
    purpose: "question_table",
    hint: "题目的数据表格图；替换后会隐藏该题原有的其他表格图。",
  },
};

function assetUrl(asset: QuestionAsset) {
  return asset.url || `/${asset.path}`;
}

function RoleCard({
  role,
  question,
  subjectId,
  canEdit,
  onUpdated,
}: {
  role: Role;
  question: QuestionDetail;
  subjectId: string;
  canEdit: boolean;
  onUpdated: () => void;
}) {
  const meta = ROLE_META[role];
  const override = question.media_overrides?.[role] || null;
  const assets = question.assets.filter(
    (asset) => !asset.option_label && asset.kind === role,
  );
  const current = assets[0] || null;
  const [title, setTitle] = useState(override?.title || current?.title || "");
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setTitle(override?.title || current?.title || "");
    setFile(null);
    setError(null);
  }, [question.question_id, override?.path, override?.title, current?.path, current?.title]);

  async function save() {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      let path = override?.path || current?.path || "";
      if (file) {
        const form = new FormData();
        form.append("file", file);
        form.append("purpose", meta.purpose);
        form.append("subject", subjectId);
        const uploaded = await apiUpload<{ path: string }>("/media", form);
        path = uploaded.path;
      }
      if (!path) {
        setError("请先选择图片");
        setSaving(false);
        return;
      }
      await apiPut(
        `/content/questions/${encodeURIComponent(question.question_id)}/media/${role}?subject=${encodeURIComponent(subjectId)}`,
        { path, title: title.trim() || null },
      );
      setFile(null);
      if (inputRef.current) inputRef.current.value = "";
      onUpdated();
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  async function removeOverride() {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      await apiDelete(
        `/content/questions/${encodeURIComponent(question.question_id)}/media/${role}?subject=${encodeURIComponent(subjectId)}`,
      );
      onUpdated();
    } catch (e) {
      setError(e instanceof Error ? e.message : "移除失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="rounded-xl border border-[var(--line)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[12px] font-medium">
          <ImageIcon size={14} className="text-[var(--primary)]" />
          {meta.label}
          {override ? (
            <span className="a-badge a-badge-primary">Admin 覆盖</span>
          ) : current ? (
            <span className="a-badge">内容库</span>
          ) : (
            <span className="a-badge">未设置</span>
          )}
        </div>
        <div className="text-[10.5px] text-[var(--faint)]">
          {assets.length > 1 ? `当前内容库有 ${assets.length} 张` : ""}
        </div>
      </div>

      <div className="mt-3 flex flex-col gap-3 sm:flex-row">
        <div className="grid min-h-[120px] flex-1 place-items-center rounded-xl border border-dashed border-[var(--line)] bg-[var(--bg)] p-3">
          {file ? (
            <div className="text-[12px] text-[var(--muted)]">
              已选择：{file.name}
            </div>
          ) : current ? (
            <a href={assetUrl(current)} target="_blank" rel="noreferrer">
              <img
                src={assetUrl(current)}
                alt={current.title || meta.label}
                className="max-h-[220px] max-w-full rounded-lg bg-white object-contain"
              />
            </a>
          ) : (
            <div className="text-[12px] text-[var(--faint)]">暂无图片</div>
          )}
        </div>
        <div className="w-full space-y-2 sm:w-[240px]">
          <label className="block text-[11.5px] text-[var(--muted)]">
            图片标题
            <input
              className="a-input mt-1"
              value={title}
              maxLength={200}
              disabled={!canEdit}
              placeholder="例如：实验组与对照组结果"
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
          <input
            ref={inputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(event) => setFile(event.target.files?.[0] || null)}
          />
          <div className="flex flex-wrap gap-2">
            {canEdit && (
              <>
                <button
                  type="button"
                  className="a-btn a-btn-sm"
                  disabled={saving}
                  onClick={() => inputRef.current?.click()}
                >
                  <Upload size={13} /> 选择图片
                </button>
                <button
                  type="button"
                  className="a-btn a-btn-sm a-btn-primary"
                  disabled={saving || (!file && !current && !override)}
                  onClick={() => void save()}
                >
                  {saving ? <Loader2 size={13} className="animate-spin" /> : null}
                  {saving ? "保存中…" : file ? "上传并保存" : "保存标题"}
                </button>
                {override && (
                  <button
                    type="button"
                    className="a-btn a-btn-sm"
                    disabled={saving}
                    onClick={() => void removeOverride()}
                  >
                    <Trash2 size={13} /> 移除覆盖
                  </button>
                )}
              </>
            )}
          </div>
          <div className="text-[10.5px] leading-5 text-[var(--faint)]">
            {meta.hint}
          </div>
          {error && (
            <div className="rounded-lg border border-[#f6d5d2] bg-[var(--danger-soft)] px-3 py-2 text-[11.5px] text-[var(--danger)]">
              {error}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function QuestionMediaEditor({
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
  return (
    <div className="mt-4 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-4">
      <div className="mb-3 text-[12px] font-medium">题目图片</div>
      <div className="space-y-3">
        <RoleCard
          role="figure"
          question={question}
          subjectId={subjectId}
          canEdit={canEdit}
          onUpdated={onUpdated}
        />
        <RoleCard
          role="table"
          question={question}
          subjectId={subjectId}
          canEdit={canEdit}
          onUpdated={onUpdated}
        />
      </div>
    </div>
  );
}
