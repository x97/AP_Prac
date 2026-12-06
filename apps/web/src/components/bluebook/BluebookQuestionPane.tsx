"use client";

import { Flag, RotateCcw, Strikethrough, X } from "lucide-react";
import {
  memo,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";

import type { Question } from "@/lib/types";

import styles from "./bluebook.module.css";
import { BluebookAnnotatedText } from "./BluebookAnnotatedText";
import type {
  PendingSelection,
  TextAnnotation,
} from "./bluebookTypes";
import { readJson, writeJson } from "./bluebookUtils";

const MIN_SPLIT = 30;
const MAX_SPLIT = 70;
const SPLIT_KEY = "ap:bluebook:v1:split";

function QuestionImageOverlay({
  image,
  onClose,
}: {
  image: { url: string; alt: string };
  onClose: () => void;
}) {
  return (
    <div className={styles.overlay} role="dialog" aria-modal="true">
      <header className={styles.overlayHeader}>
        <span className={styles.overlayTitle}>Question image</span>
        <button type="button" className={styles.overlayClose} onClick={onClose}>
          <X size={16} style={{ verticalAlign: "-3px" }} /> Close
        </button>
      </header>
      <div className={styles.overlayBody} style={{ textAlign: "center" }}>
        <img
          src={image.url}
          alt={image.alt}
          style={{ maxWidth: "100%", height: "auto", border: "1px solid var(--bb-line)" }}
        />
      </div>
    </div>
  );
}

export const BluebookQuestionPane = memo(function BluebookQuestionPane({
  question,
  index,
  selectedLabel,
  flagged,
  disabled,
  annotations,
  activeAnnotationId,
  eliminated,
  eliminateMode,
  onToggleEliminateMode,
  onEliminate,
  onUndoEliminate,
  canUndoEliminate,
  onSelect,
  onToggleFlag,
  onSelectionChange,
  onAnnotationClick,
  onNoteClick,
}: {
  question: Question;
  index: number;
  selectedLabel: string | null | undefined;
  flagged: boolean;
  disabled?: boolean;
  annotations: TextAnnotation[];
  activeAnnotationId: string | null;
  eliminated: string[];
  eliminateMode: boolean;
  onToggleEliminateMode: () => void;
  onEliminate: (label: string) => void;
  onUndoEliminate: () => void;
  canUndoEliminate: boolean;
  onSelect: (label: string) => void;
  onToggleFlag: () => void;
  onSelectionChange: (selection: PendingSelection | null) => void;
  onAnnotationClick: (id: string) => void;
  onNoteClick: (id: string) => void;
}) {
  const [split, setSplit] = useState(50);
  const [previewImage, setPreviewImage] = useState<{
    url: string;
    alt: string;
  } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);

  useEffect(() => {
    const saved = readJson<unknown>(SPLIT_KEY, 50);
    if (typeof saved === "number" && Number.isFinite(saved)) {
      setSplit(Math.min(MAX_SPLIT, Math.max(MIN_SPLIT, saved)));
    }
  }, []);

  useEffect(() => {
    function onMove(event: PointerEvent) {
      if (!draggingRef.current) return;
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0) return;
      const percent = ((event.clientX - rect.left) / rect.width) * 100;
      setSplit(Math.min(MAX_SPLIT, Math.max(MIN_SPLIT, percent)));
    }
    function onUp() {
      if (!draggingRef.current) return;
      draggingRef.current = false;
      document.body.classList.remove("bb-resizing");
      writeJson(SPLIT_KEY, Math.round(split));
    }
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      document.body.classList.remove("bb-resizing");
    };
  }, [split]);

  const stemAssets = (question.assets || []).filter(
    (asset) => !asset.option_label,
  );
  const context = question.context || "";

  const questionHead = (
    <div className={styles.questionHead}>
      <span className={styles.questionNumber}>Question {index + 1}</span>
    </div>
  );

  const answerHead = (
    <div className={styles.answerHead}>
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
  );

  const optionsBlock = (
    <>
      <div className={styles.optionsToolbar}>
        {eliminateMode && (
          <span className={styles.optionsHint}>
            Click a choice to cross it out
          </span>
        )}
        <button
          type="button"
          className={`${styles.eliminateButton} ${
            eliminateMode ? styles.eliminateButtonActive : ""
          }`}
          onClick={onToggleEliminateMode}
          aria-pressed={eliminateMode}
          title="Cross out answer choices"
        >
          <Strikethrough size={14} /> Eliminate
        </button>
        <button
          type="button"
          className={styles.undoButton}
          onClick={onUndoEliminate}
          disabled={!canUndoEliminate}
        >
          <RotateCcw size={12} style={{ verticalAlign: "-2px", marginRight: 3 }} />
          Undo
        </button>
      </div>

      <div className={styles.optionList}>
        {question.options.map((option) => {
          const isSelected = option.label === selectedLabel;
          const isEliminated = eliminated.includes(option.label);
          const optionAssets = (question.assets || []).filter(
            (asset) => asset.option_label === option.label,
          );
          return (
            <div
              key={option.label}
              role="button"
              tabIndex={disabled ? -1 : 0}
              aria-disabled={disabled}
              aria-pressed={isSelected}
              aria-label={`Option ${option.label}${
                isEliminated ? ", crossed out" : ""
              }${isSelected ? ", selected" : ""}`}
              className={[
                styles.optionRow,
                isSelected ? styles.optionRowSelected : "",
                isEliminated ? styles.optionRowEliminated : "",
              ]
                .filter(Boolean)
                .join(" ")}
              onClick={() => {
                if (disabled) return;
                if (eliminateMode) {
                  onEliminate(option.label);
                } else {
                  onSelect(option.label);
                }
              }}
              onKeyDown={(event) => {
                if (disabled) return;
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  if (eliminateMode) onEliminate(option.label);
                  else onSelect(option.label);
                }
              }}
            >
              <span className={styles.optionLetter}>{option.label}</span>
              <span className={styles.optionText}>
                <span className="whitespace-pre-wrap" lang="en">
                  {option.content}
                </span>
                {optionAssets.length > 0 && (
                  <span style={{ display: "block", marginTop: 6 }}>
                    {optionAssets.map((asset) => (
                      <button
                        key={asset.asset_id}
                        type="button"
                        className={styles.imageButton}
                        style={{ marginTop: 6 }}
                        onClick={(event) => {
                          event.stopPropagation();
                          setPreviewImage({
                            url: asset.url,
                            alt: asset.description || `Option ${option.label}`,
                          });
                        }}
                        aria-label={`Enlarge option ${option.label} image`}
                      >
                        <img
                          src={asset.url}
                          alt={asset.description || `Option ${option.label}`}
                          className={styles.optionImage}
                        />
                      </button>
                    ))}
                  </span>
                )}
              </span>
            </div>
          );
        })}
      </div>
    </>
  );

  const questionStem = (
    <BluebookAnnotatedText
      text={question.stem || ""}
      field="stem"
      annotations={annotations}
      activeAnnotationId={activeAnnotationId}
      onSelectionChange={onSelectionChange}
      onAnnotationClick={onAnnotationClick}
      onNoteClick={onNoteClick}
      className={styles.stem}
      disabled={disabled}
    />
  );

  return (
    <div
      ref={containerRef}
      className={styles.split}
      style={{ "--bb-split": `${split}%` } as CSSProperties}
    >
      <section className={styles.pane} aria-label="Question">
        {questionHead}
        {context.trim() && (
          <>
            <div className={styles.stimulusLabel}>Stimulus</div>
            <BluebookAnnotatedText
              text={context}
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
        <div style={{ marginTop: context.trim() ? 18 : 0 }}>
          {questionStem}
        </div>
        {stemAssets.length > 0 && (
          <div className={styles.assets}>
            {stemAssets.map((asset) => (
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

      <div
        className={styles.divider}
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize question and answer panes"
        aria-valuemin={MIN_SPLIT}
        aria-valuemax={MAX_SPLIT}
        aria-valuenow={Math.round(split)}
        tabIndex={0}
        onPointerDown={(event: ReactPointerEvent<HTMLDivElement>) => {
          event.preventDefault();
          draggingRef.current = true;
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            event.preventDefault();
            setSplit((value) => {
              const next = Math.min(
                MAX_SPLIT,
                Math.max(
                  MIN_SPLIT,
                  value + (event.key === "ArrowRight" ? 2 : -2),
                ),
              );
              writeJson(SPLIT_KEY, Math.round(next));
              return next;
            });
          }
        }}
      >
        <span className={styles.dividerGrip} aria-hidden="true" />
      </div>

      <section
        className={`${styles.pane} ${styles.answerPane}`}
        aria-label="Answer options"
      >
        {answerHead}
        {optionsBlock}
      </section>

      {previewImage && (
        <QuestionImageOverlay
          image={previewImage}
          onClose={() => setPreviewImage(null)}
        />
      )}
    </div>
  );
});
