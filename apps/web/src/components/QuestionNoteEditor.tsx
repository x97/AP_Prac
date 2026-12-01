"use client";

import { Loader2, Save } from "lucide-react";
import { useEffect, useState } from "react";

import { apiPost } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import type { Note } from "@/lib/types";

export function QuestionNoteEditor({
  questionId,
  initialNote,
  onSaved,
}: {
  questionId: string;
  initialNote?: Note | null;
  onSaved?: (note: Note) => void;
}) {
  const { t } = useLanguage();
  const [draft, setDraft] = useState(initialNote?.content ?? "");
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Notes load asynchronously in the review list. Do not overwrite a draft
    // the user has already started typing while that request is in flight.
    if (!dirty) setDraft(initialNote?.content ?? "");
  }, [initialNote?.content, dirty]);

  async function save() {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const note = await apiPost<Note>("/me/notes", {
        target_type: "question",
        target_id: questionId,
        content: draft,
      });
      setSaved(true);
      setDirty(false);
      onSaved?.(note);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save note");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="card card-pad mt-2">
      <div className="flex items-center justify-between">
        <h3 className="text-[13px] font-semibold">{t("我的笔记")}</h3>
        {saved && <span className="text-[11px] text-[var(--success)]">{t("已保存")}</span>}
      </div>
      <textarea
        className="input mt-2 min-h-[92px] resize-y"
        placeholder={t("记下易错点、关键词或自己的理解…")}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          setDirty(true);
          setSaved(false);
        }}
        maxLength={20000}
      />
      {error && <div className="mt-2 text-[11.5px] text-[var(--danger)]">{error}</div>}
      <div className="flex items-center justify-between mt-2">
        <span className="text-[11px] faint">{t("按题目保存；可在笔记本中查看全部。")}</span>
        <button
          className="btn btn-sm"
          onClick={save}
          disabled={saving || !draft.trim()}
        >
          {saving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
          {t("保存")}
        </button>
      </div>
    </div>
  );
}
