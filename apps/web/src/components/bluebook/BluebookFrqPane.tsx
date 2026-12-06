"use client";

import {
  Bold,
  CornerDownRight,
  Flag,
  Italic,
  Redo2,
  Scissors,
  Subscript,
  Superscript,
  Underline,
  Undo2,
  X,
  ClipboardPaste,
  Copy,
} from "lucide-react";
import {
  memo,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";

import type { Question } from "@/lib/types";

import styles from "./bluebook.module.css";
import { BluebookAnnotatedText } from "./BluebookAnnotatedText";
import type {
  PendingSelection,
  TextAnnotation,
} from "./bluebookTypes";
import { frqPlainText, sanitizeFrqHtml } from "./richText";

function FrqEditor({
  initialHtml,
  editorRef,
  onChange,
  onBlur,
  disabled,
}: {
  initialHtml: string;
  editorRef: RefObject<HTMLDivElement | null>;
  onChange: (html: string) => void;
  onBlur: () => void;
  disabled?: boolean;
}) {
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    // While the student is typing, never overwrite the live editor. When the
    // question or the loaded draft changes and the editor is not focused,
    // bring its content back in sync with the saved answer.
    if (document.activeElement === editor) return;
    const next = sanitizeFrqHtml(initialHtml);
    if (editor.innerHTML !== next) {
      editor.innerHTML = next;
    }
  }, [editorRef, initialHtml]);

  return (
    <div
      ref={editorRef}
      className={styles.frqEditor}
      contentEditable={!disabled}
      suppressContentEditableWarning
      role="textbox"
      aria-multiline="true"
      aria-label="Your response"
      aria-disabled={disabled}
      spellCheck={false}
      data-placeholder="Type your response here"
      lang="en"
      onInput={(event) => onChange(event.currentTarget.innerHTML)}
      onBlur={onBlur}
    />
  );
}

function ToolButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={styles.frqToolButton}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      aria-label={label}
      title={label}
    >
      {children}
    </button>
  );
}

export const BluebookFrqPane = memo(function BluebookFrqPane({
  question,
  index,
  flagged,
  disabled,
  html,
  saved,
  annotations,
  activeAnnotationId,
  onToggleFlag,
  onChange,
  onSelectionChange,
  onAnnotationClick,
  onNoteClick,
}: {
  question: Question;
  index: number;
  flagged: boolean;
  disabled?: boolean;
  html: string;
  saved: boolean;
  annotations: TextAnnotation[];
  activeAnnotationId: string | null;
  onToggleFlag: () => void;
  onChange: (html: string) => void;
  onSelectionChange: (selection: PendingSelection | null) => void;
  onAnnotationClick: (id: string) => void;
  onNoteClick: (id: string) => void;
}) {
  const editorRef = useRef<HTMLDivElement>(null);
  const [dirty, setDirty] = useState(false);
  const [previewImage, setPreviewImage] = useState<{
    url: string;
    alt: string;
  } | null>(null);

  useEffect(() => {
    if (saved) setDirty(false);
  }, [saved]);

  useEffect(() => {
    setDirty(false);
  }, [question.question_id]);

  const assets = (question.assets || []).filter(
    (asset) => !asset.option_label,
  );

  function exec(command: string) {
    if (disabled) return;
    const editor = editorRef.current;
    if (!editor) return;
    editor.focus();
    try {
      document.execCommand(command, false);
    } catch {
      // Some browsers block specific commands (notably paste).
    }
    onChange(editor.innerHTML);
  }

  const charCount = frqPlainText(html).length;

  return (
    <div className={styles.frqLayout}>
      <section className={styles.frqLeft} aria-label="Free-response prompt">
        <div className={styles.questionHead}>
          <span className={styles.questionNumber}>Question {index + 1}</span>
        </div>
        {(question.context || "").trim() && (
          <>
            <div className={styles.stimulusLabel}>Stimulus</div>
            <BluebookAnnotatedText
              text={question.context}
              field="context"
              annotations={annotations}
              activeAnnotationId={activeAnnotationId}
              onSelectionChange={onSelectionChange}
              onAnnotationClick={onAnnotationClick}
              onNoteClick={onNoteClick}
              className={styles.contextBlock}
              disabled={disabled}
            />
          </>
        )}
        <BluebookAnnotatedText
          text={question.stem || ""}
          field="stem"
          annotations={annotations}
          activeAnnotationId={activeAnnotationId}
          onSelectionChange={onSelectionChange}
          onAnnotationClick={onAnnotationClick}
          onNoteClick={onNoteClick}
          className={styles.frqPrompt}
          disabled={disabled}
        />
        {assets.length > 0 && (
          <div className={styles.frqAssets}>
            {assets.map((asset) => (
              <figure key={asset.asset_id} className={styles.figure}>
                {asset.title && (
                  <figcaption className={styles.figureCaption} lang="en">
                    {asset.title}
                  </figcaption>
                )}
                <button
                  type="button"
                  className={styles.imageButton}
                  onClick={() =>
                    setPreviewImage({
                      url: asset.url,
                      alt: asset.description || "Question material",
                    })
                  }
                  aria-label="Enlarge question image"
                >
                  <img
                    src={asset.url}
                    alt={asset.description || "Question material"}
                    loading="lazy"
                  />
                </button>
              </figure>
            ))}
          </div>
        )}
      </section>

      <div className={styles.divider} aria-hidden="true" style={{ cursor: "default" }} />

      <section className={styles.frqRight} aria-label="Your response">
        <div className={styles.questionHead} style={{ marginBottom: 8 }}>
          <span className={styles.questionNumber}>Answer</span>
          <button
            type="button"
            className={`${styles.flagButton} ${flagged ? styles.flagButtonActive : ""}`}
            onClick={onToggleFlag}
            disabled={disabled}
            aria-pressed={flagged}
          >
            <Flag size={14} fill={flagged ? "currentColor" : "none"} />
            {flagged ? "Marked for Review" : "Mark for Review"}
          </button>
        </div>

        <div className={styles.frqEditorWrap}>
          <div className={styles.frqToolbar} role="toolbar" aria-label="Formatting">
            <ToolButton label="Bold" onClick={() => exec("bold")}>
              <Bold size={14} />
            </ToolButton>
            <ToolButton label="Italic" onClick={() => exec("italic")}>
              <Italic size={14} />
            </ToolButton>
            <ToolButton label="Underline" onClick={() => exec("underline")}>
              <Underline size={14} />
            </ToolButton>
            <ToolButton label="Superscript" onClick={() => exec("superscript")}>
              <Superscript size={14} />
            </ToolButton>
            <ToolButton label="Subscript" onClick={() => exec("subscript")}>
              <Subscript size={14} />
            </ToolButton>
            <ToolButton label="Indent" onClick={() => exec("indent")}>
              <CornerDownRight size={14} />
            </ToolButton>
            <span className={styles.toolbarDivider} aria-hidden="true" />
            <ToolButton label="Cut" onClick={() => exec("cut")}>
              <Scissors size={14} />
            </ToolButton>
            <ToolButton label="Copy" onClick={() => exec("copy")}>
              <Copy size={14} />
            </ToolButton>
            <ToolButton label="Paste" onClick={() => exec("paste")}>
              <ClipboardPaste size={14} />
            </ToolButton>
            <span className={styles.toolbarDivider} aria-hidden="true" />
            <ToolButton label="Undo" onClick={() => exec("undo")}>
              <Undo2 size={14} />
            </ToolButton>
            <ToolButton label="Redo" onClick={() => exec("redo")}>
              <Redo2 size={14} />
            </ToolButton>
          </div>

          <FrqEditor
            key={question.question_id}
            initialHtml={html}
            editorRef={editorRef}
            onChange={(next) => {
              setDirty(true);
              onChange(next);
            }}
            onBlur={() => {
              if (editorRef.current) onChange(editorRef.current.innerHTML);
            }}
            disabled={disabled}
          />
        </div>

        <div className={styles.frqMeta}>
          <span>
            {dirty && !saved ? "Saving…" : "Saved"} · {charCount} characters
          </span>
          <span>Spelling is not checked · Formatting does not affect scoring</span>
        </div>
      </section>

      {previewImage && (
        <div className={styles.overlay} role="dialog" aria-modal="true">
          <header className={styles.overlayHeader}>
            <span className={styles.overlayTitle}>Question image</span>
            <button
              type="button"
              className={styles.overlayClose}
              onClick={() => setPreviewImage(null)}
            >
              <X size={16} style={{ verticalAlign: "-3px" }} /> Close
            </button>
          </header>
          <div className={styles.overlayBody} style={{ textAlign: "center" }}>
            <img
              src={previewImage.url}
              alt={previewImage.alt}
              style={{
                maxWidth: "100%",
                height: "auto",
                border: "1px solid var(--bb-line)",
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
});
