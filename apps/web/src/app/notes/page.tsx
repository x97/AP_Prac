"use client";

import {
  BookOpen,
  Loader2,
  NotebookPen,
  Save,
  Search,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { ConceptTags } from "@/components/ConceptTags";
import { Modal } from "@/components/Modal";
import { QuestionSourceLine } from "@/components/QuestionSourceLine";
import { QuestionView } from "@/components/QuestionView";
import { apiDelete, apiGet, apiPatch } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import type { Feedback, Note } from "@/lib/types";

export default function NotesPage() {
  const { t } = useLanguage();
  const [items, setItems] = useState<Note[] | null>(null);
  const [q, setQ] = useState("");
  const [noteType, setNoteType] = useState<"all" | "question" | "concept">("all");
  const [error, setError] = useState<string | null>(null);
  const [openNote, setOpenNote] = useState<Note | null>(null);
  const [detail, setDetail] = useState<Feedback | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [savingNote, setSavingNote] = useState(false);
  const [noteSaved, setNoteSaved] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);
  const [editNote, setEditNote] = useState<Note | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  useEffect(() => {
    apiGet<Note[]>("/me/notes?limit=200")
      .then(setItems)
      .catch((e: Error) => setError(e.message));
  }, []);

  const filtered = useMemo(() => {
    if (!items) return null;
    const scoped =
      noteType === "all"
        ? items
        : items.filter((note) => note.target_type === noteType);
    const term = q.trim().toLowerCase();
    if (!term) return scoped;
    return scoped.filter(
      (n) =>
        n.content.toLowerCase().includes(term) ||
        (n.question?.stem || "").toLowerCase().includes(term) ||
        (n.concept?.term || "").toLowerCase().includes(term) ||
        (n.concept?.definition || "").toLowerCase().includes(term),
    );
  }, [items, q, noteType]);

  const typeCounts = useMemo(() => {
    const counts = { question: 0, concept: 0 };
    (items || []).forEach((note) => {
      if (note.target_type === "question") counts.question += 1;
      if (note.target_type === "concept") counts.concept += 1;
    });
    return counts;
  }, [items]);

  async function remove(id: string) {
    if (!window.confirm(t("删除这条笔记？删除后无法恢复。"))) return;
    try {
      await apiDelete(`/me/notes/${id}`);
      setItems((prev) => (prev ? prev.filter((n) => n.id !== id) : prev));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to delete note");
    }
  }

  async function openQuestion(note: Note) {
    if (!note.question) return;
    setOpenNote(note);
    setNoteDraft(note.content);
    setNoteSaved(false);
    setNoteError(null);
    setDetail(null);
    setDetailError(null);
    setDetailLoading(true);
    try {
      const data = await apiGet<Feedback>(
        `/me/questions/${note.question.question_id}`,
      );
      setDetail(data);
    } catch (e) {
      setDetailError(e instanceof Error ? e.message : "Failed to load question");
    } finally {
      setDetailLoading(false);
    }
  }

  function closeQuestion() {
    setOpenNote(null);
    setDetail(null);
    setDetailError(null);
    setNoteSaved(false);
    setNoteError(null);
  }

  function openConceptNote(note: Note) {
    if (note.question) {
      void openQuestion(note);
      return;
    }
    setEditNote(note);
    setEditDraft(note.content);
    setEditError(null);
  }

  function closeConceptNote() {
    if (editSaving) return;
    setEditNote(null);
    setEditDraft("");
    setEditError(null);
  }

  async function saveConceptNote() {
    if (!editNote || editSaving) return;
    const content = editDraft.trim();
    setEditSaving(true);
    setEditError(null);
    try {
      if (!content) {
        await apiDelete(`/me/notes/${editNote.id}`);
        setItems((prev) => (prev ? prev.filter((item) => item.id !== editNote.id) : prev));
      } else {
        const updated = await apiPatch<{
          id: string;
          content: string;
          updated_at: string;
        }>(`/me/notes/${editNote.id}`, { content });
        setItems((prev) =>
          prev
            ? prev.map((item) =>
                item.id === editNote.id
                  ? { ...item, content: updated.content, updated_at: updated.updated_at }
                  : item,
              )
            : prev,
        );
      }
      setEditNote(null);
      setEditDraft("");
    } catch (e) {
      setEditError(e instanceof Error ? e.message : "Failed to save note");
    } finally {
      setEditSaving(false);
    }
  }

  async function saveOpenNote() {
    if (!openNote || savingNote) return;
    setSavingNote(true);
    setNoteError(null);
    try {
      const updated = await apiPatch<{
        id: string;
        content: string;
        updated_at: string;
      }>(`/me/notes/${openNote.id}`, { content: noteDraft });
      setItems((prev) =>
        prev
          ? prev.map((item) =>
              item.id === openNote.id
                ? {
                    ...item,
                    content: updated.content,
                    updated_at: updated.updated_at,
                  }
                : item,
            )
          : prev,
      );
      setOpenNote((prev) =>
        prev
          ? {
              ...prev,
              content: updated.content,
              updated_at: updated.updated_at,
            }
          : prev,
      );
      setNoteSaved(true);
    } catch (e) {
      setNoteError(e instanceof Error ? e.message : "Failed to save note");
    } finally {
      setSavingNote(false);
    }
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <div className="eyebrow">Notebook</div>
          <h1 className="h1">Notebook</h1>
          <p className="muted text-[13px] mt-2">
            View question notes and word-card notes here. Question notes open the original question and explanation directly.
          </p>
        </div>
      </div>

      <div className="relative mb-3 max-w-md">
        <Search
          size={15}
          className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--faint)]"
        />
        <input
          className="input pl-9"
          placeholder="Search notes, questions, or word cards…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>

      <div className="mb-4 flex flex-wrap gap-2">
        {[
          { key: "all" as const, label: "All" },
          { key: "question" as const, label: "Question notes" },
          { key: "concept" as const, label: "Word-card notes" },
        ].map((option) => (
          <button
            key={option.key}
            className={
              noteType === option.key ? "btn btn-sm btn-primary" : "btn btn-sm"
            }
            onClick={() => setNoteType(option.key)}
          >
            {option.label}
            {option.key === "question" && ` (${typeCounts.question})`}
            {option.key === "concept" && ` (${typeCounts.concept})`}
          </button>
        ))}
      </div>

      {error && <div className="feedback feedback-bad mb-4">{error}</div>}
      {!filtered && <div className="skeleton h-56 w-full" />}
      {filtered && filtered.length === 0 && (
        <div className="card empty">
          <NotebookPen size={26} className="mx-auto mb-2 text-[var(--faint)]" />
          {noteType === "all"
            ? "No notes yet. Write one under a question in practice, or under a word card in the mini program."
            : `No ${noteType === "question" ? "question" : "word-card"} notes${
                q.trim() ? " match your search" : ""
              }.`}
        </div>
      )}

      <div className="grid gap-3 md:grid-cols-2">
        {filtered?.map((note) => (
          <div key={note.id} className="card card-pad flex flex-col">
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="badge">
                  {note.question
                    ? `Q${note.question.display_number}`
                    : note.concept
                      ? "Card"
                      : note.target_type}
                </span>
                <div className="text-[11px] faint mt-1">
                  {new Date(note.updated_at).toLocaleString("zh-CN")}
                </div>
                <QuestionSourceLine
                  question={note.question}
                  className="text-[11px] muted mt-1.5 max-w-[300px] leading-4"
                />
              </div>
              <button
                className="btn btn-ghost btn-sm"
                onClick={() => remove(note.id)}
                title="Delete note"
              >
                <Trash2 size={14} />
              </button>
            </div>
            {note.question?.stem && (
              <div className="mt-2 text-[12px] muted line-clamp-2" lang="en">
                {note.question.stem}
              </div>
            )}
            {note.concept && (
              <div className="mt-2">
                <div className="text-[13px] font-medium">{note.concept.term}</div>
                {note.concept.definition && (
                  <div className="mt-1 text-[12px] muted line-clamp-2" lang="en">
                    {note.concept.definition}
                  </div>
                )}
              </div>
            )}
            <button
              type="button"
              className="mt-3 w-full min-h-[72px] rounded-xl bg-[var(--primary-soft)] px-3 py-2 text-left text-[14px] whitespace-pre-wrap leading-6 line-clamp-2"
              onClick={() => openConceptNote(note)}
              title="Open note"
            >
              {note.content}
            </button>
            {note.question && (
              <div className="mt-auto pt-3 flex justify-end">
                <button
                  className="btn btn-sm btn-ghost"
                  onClick={() => openQuestion(note)}
                >
                  <BookOpen size={13} /> View Question, Answer & Explanation
                </button>
              </div>
            )}
          </div>
        ))}
      </div>

      <Modal
        open={Boolean(openNote)}
        onClose={closeQuestion}
        title={
          openNote?.question
            ? `Question Review · Q${openNote.question.display_number}`
            : "Question Review"
        }
        wide
      >
        {detailLoading && (
          <div className="skeleton h-64 w-full" />
        )}
        {detailError && (
          <div className="feedback feedback-bad text-[13px]">{detailError}</div>
        )}
        {detail && (
          <>
            <QuestionSourceLine
              question={openNote?.question}
              className="text-[11.5px] muted mb-2 leading-4"
            />
            {detail.concepts && detail.concepts.length > 0 && (
              <div className="card card-pad mb-3">
                <div className="text-[11px] faint mb-2">
                  Related Concepts (click for details)
                </div>
                <ConceptTags concepts={detail.concepts} limit={12} />
              </div>
            )}
            <QuestionView
              question={{
                ...detail,
                answered_at: new Date().toISOString(),
                selected_label: null,
                is_correct: false,
                feedback: detail,
              }}
              onSelect={() => undefined}
              disabled
              resultLabel="Question Review"
              resultTone="neutral"
            />
          </>
        )}
        {!detailLoading && !detail && !detailError && (
          <div className="empty py-6 text-[12px]">
            <Loader2 size={16} className="animate-spin mx-auto" />
          </div>
        )}
        {openNote && (
          <div className="card card-pad mt-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] faint">My Notes (editable)</div>
              {noteSaved && (
                <span className="text-[11px] text-[var(--success)]">Saved</span>
              )}
            </div>
            <textarea
              className="input mt-2 min-h-[140px] resize-y leading-6"
              value={noteDraft}
              onChange={(event) => {
                setNoteDraft(event.target.value);
                setNoteSaved(false);
              }}
              maxLength={20000}
              placeholder="Note the tricky part, key terms, or your own understanding…"
            />
            {noteError && (
              <div className="feedback feedback-bad mt-2 text-[12px]">
                {noteError}
              </div>
            )}
            <div className="mt-2 flex items-center justify-between gap-2">
              <span className="text-[10.5px] faint">
                {noteDraft.length} / 20000
              </span>
              <button
                className="btn btn-primary btn-sm"
                onClick={saveOpenNote}
                disabled={
                  savingNote ||
                  !openNote ||
                  noteDraft === openNote.content
                }
              >
                {savingNote ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : (
                  <Save size={13} />
                )}
                Save Note
              </button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(editNote)}
        onClose={closeConceptNote}
        title={editNote?.concept?.term || "Note"}
        narrow
      >
        {editNote?.concept?.definition && (
          <p className="muted text-[13px] leading-6 mb-3" lang="en">
            {editNote.concept.definition}
          </p>
        )}
        {editNote?.concept?.quote && (
          <p className="faint text-[12px] leading-5 mb-3" lang="en">
            {editNote.concept.quote}
          </p>
        )}
        <textarea
          className="input min-h-[160px] resize-y leading-6"
          value={editDraft}
          onChange={(event) => {
            setEditDraft(event.target.value);
            setEditError(null);
          }}
          maxLength={20000}
          placeholder="Note the tricky part, key terms, or your own understanding…"
        />
        {editError && (
          <div className="feedback feedback-bad mt-2 text-[12px]">{editError}</div>
        )}
        <div className="mt-3 flex items-center justify-between gap-2">
          <span className="text-[10.5px] faint">{editDraft.length} / 20000</span>
          <div className="flex gap-2">
            <button className="btn btn-sm" onClick={closeConceptNote} disabled={editSaving}>
              Cancel
            </button>
            <button
              className="btn btn-primary btn-sm"
              onClick={saveConceptNote}
              disabled={editSaving || !editNote || editDraft === editNote.content}
            >
              {editSaving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
              Save Note
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
