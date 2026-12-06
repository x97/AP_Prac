"use client";

import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Loader2,
  Pause,
  ScanLine,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { ReportQuestionModal } from "@/components/ReportQuestionModal";
import { useMe } from "@/hooks/useMe";
import type { AttemptState, Paper, Question } from "@/lib/types";

import { BluebookAnnotationMenu } from "./BluebookAnnotationMenu";
import { BluebookBottomBar } from "./BluebookBottomBar";
import { BluebookDialog } from "./BluebookDialog";
import { BluebookFrqPane } from "./BluebookFrqPane";
import { BluebookLineReader } from "./BluebookLineReader";
import { BluebookNavigator } from "./BluebookNavigator";
import { BluebookQuestionPane } from "./BluebookQuestionPane";
import { BluebookReviewScreen } from "./BluebookReviewScreen";
import { BluebookTopBar, type SaveState } from "./BluebookTopBar";
import styles from "./bluebook.module.css";
import type {
  AnnotationColor,
  Eliminations,
  LocalAnswer,
  PendingSelection,
  TextAnnotation,
} from "./bluebookTypes";
import {
  formatTime,
  loadAnnotations,
  loadEliminations,
  nextAnnotationId,
  removeOverlapping,
  saveAnnotations,
  saveEliminations,
} from "./bluebookUtils";
import { frqPlainText } from "./richText";

const MC_KEYBOARD_SHORTCUTS = "← → move · A–E select · Option/Alt+M mark";

function countsFor(
  questions: Question[],
  answers: Record<string, LocalAnswer>,
  isFrq: boolean,
  currentIndex: number,
  currentDraft: string,
) {
  let answered = 0;
  let flagged = 0;
  questions.forEach((question, questionIndex) => {
    const answer = answers[question.question_id];
    const text =
      isFrq && questionIndex === currentIndex
        ? currentDraft
        : answer?.frq_text || "";
    const done = isFrq
      ? Boolean(frqPlainText(text).trim())
      : Boolean(answer?.selected_label);
    if (done) answered += 1;
    if (answer?.flagged) flagged += 1;
  });
  return { answered, flagged, unanswered: questions.length - answered };
}

export function BluebookExamView({
  attemptId,
  data,
  paper,
  index,
  answers,
  remaining,
  paused,
  submitting,
  savingId,
  error,
  isFrq,
  frqDraft,
  frqSaved,
  submitConfirmOpen,
  onSelect,
  onToggleFlag,
  onGo,
  onJump,
  onFrqChange,
  onPause,
  onRequestSubmit,
  onConfirmSubmit,
  onCloseSubmitConfirm,
}: {
  attemptId: string;
  data: AttemptState;
  paper: Paper;
  index: number;
  answers: Record<string, LocalAnswer>;
  remaining: number | null;
  paused: boolean;
  submitting: boolean;
  savingId: string | null;
  error: string | null;
  isFrq: boolean;
  frqDraft: string;
  frqSaved: boolean;
  submitConfirmOpen: boolean;
  onSelect: (label: string) => void;
  onToggleFlag: (questionId: string) => void;
  onGo: (delta: number) => void;
  onJump: (index: number) => void;
  onFrqChange: (html: string) => void;
  onPause: () => void;
  onRequestSubmit: () => void;
  onConfirmSubmit: () => void;
  onCloseSubmitConfirm: () => void;
}) {
  const current = data.questions[index];
  const { user } = useMe();
  const studentName = user?.nickname || "Student";

  const [timerHidden, setTimerHidden] = useState(false);
  const [directionsOpen, setDirectionsOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [lineReader, setLineReader] = useState(false);
  const [navigatorOpen, setNavigatorOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [annotationMenuOpen, setAnnotationMenuOpen] = useState(false);
  const [pendingSelection, setPendingSelection] =
    useState<PendingSelection | null>(null);
  const [activeAnnotationId, setActiveAnnotationId] = useState<string | null>(
    null,
  );
  const [annotations, setAnnotations] = useState<TextAnnotation[]>([]);
  const [eliminations, setEliminations] = useState<Eliminations>({});
  const [eliminationUndo, setEliminationUndo] = useState<string[][]>([]);
  const [eliminateMode, setEliminateMode] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const mainRef = useRef<HTMLDivElement>(null);
  const toastTimerRef = useRef<number | null>(null);
  const bucketRef = useRef(0);

  const sectionLabel = isFrq
    ? "Section II: Free Response"
    : "Section I: Multiple Choice";
  const sectionActive = data.section.status === "active";
  const disabled = paused || submitting || data.section.status !== "active";
  const currentId = current?.question_id;
  const currentAnswer = currentId ? answers[currentId] : undefined;
  const currentEliminated = (currentId && eliminations[currentId]) || [];

  const counts = countsFor(
    data.questions,
    answers,
    isFrq,
    index,
    frqDraft,
  );

  const showToast = useCallback((message: string, ms = 5000) => {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), ms);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    setEliminations(loadEliminations(attemptId));
  }, [attemptId]);

  useEffect(() => {
    if (!current || !currentId) {
      setAnnotations([]);
      return;
    }
    setAnnotations(
      loadAnnotations(attemptId, currentId, {
        context: current.context || "",
        stem: current.stem || "",
      }),
    );
    setActiveAnnotationId(null);
    setPendingSelection(null);
    setAnnotationMenuOpen(false);
    setEliminationUndo([]);
  }, [attemptId, current, currentId]);

  useEffect(() => {
    setTimerHidden(false);
    bucketRef.current = 0;
  }, [data.section.name]);

  const bucket =
    remaining === null
      ? 0
      : remaining <= 60_000
        ? 2
        : remaining <= 5 * 60_000
          ? 1
          : 0;

  useEffect(() => {
    if (bucket > bucketRef.current) {
      setTimerHidden(false);
      if (bucket === 1) showToast("5 minutes remaining");
      if (bucket === 2) showToast("1 minute remaining");
    }
    bucketRef.current = bucket;
  }, [bucket, showToast]);

  const commitAnnotations = useCallback(
    (next: TextAnnotation[]) => {
      if (!currentId) return;
      setAnnotations(next);
      saveAnnotations(attemptId, currentId, next);
    },
    [attemptId, currentId],
  );

  const commitEliminations = useCallback(
    (next: Eliminations) => {
      setEliminations(next);
      saveEliminations(attemptId, next);
    },
    [attemptId],
  );

  const activeAnnotation =
    annotations.find((annotation) => annotation.id === activeAnnotationId) ||
    null;

  const selectOption = useCallback(
    (label: string) => {
      if (disabled || !currentId) return;
      setPendingSelection(null);
      setAnnotationMenuOpen(false);
      onSelect(label);
      const list = eliminations[currentId] || [];
      if (list.includes(label)) {
        commitEliminations({
          ...eliminations,
          [currentId]: list.filter((item) => item !== label),
        });
      }
    },
    [commitEliminations, currentId, disabled, eliminations, onSelect],
  );

  const toggleEliminate = useCallback(
    (label: string) => {
      if (disabled || !currentId) return;
      setPendingSelection(null);
      setAnnotationMenuOpen(false);
      if (currentAnswer?.selected_label === label) {
        showToast("Change your answer before crossing it out");
        return;
      }
      const list = eliminations[currentId] || [];
      if (!list.includes(label)) {
        setEliminationUndo((previous) => [
          ...previous.slice(-19),
          list,
        ]);
      }
      const nextList = list.includes(label)
        ? list.filter((item) => item !== label)
        : [...list, label];
      commitEliminations({ ...eliminations, [currentId]: nextList });
    },
    [
      commitEliminations,
      currentAnswer?.selected_label,
      currentId,
      disabled,
      eliminations,
      showToast,
    ],
  );

  const undoEliminate = useCallback(() => {
    if (!currentId || eliminationUndo.length === 0) return;
    const previousList = eliminationUndo[eliminationUndo.length - 1];
    commitEliminations({ ...eliminations, [currentId]: previousList });
    setEliminationUndo(eliminationUndo.slice(0, -1));
  }, [commitEliminations, currentId, eliminationUndo, eliminations]);

  const createAnnotation = useCallback(
    (partial: Partial<TextAnnotation>) => {
      if (!pendingSelection) return;
      const base: TextAnnotation = {
        id: nextAnnotationId(),
        field: pendingSelection.field,
        start: pendingSelection.start,
        end: pendingSelection.end,
        color: null,
        underline: false,
        note: null,
        createdAt: Date.now(),
        ...partial,
      };
      const cleaned = removeOverlapping(
        annotations,
        base.field,
        base.start,
        base.end,
      );
      commitAnnotations([...cleaned, base]);
      setActiveAnnotationId(base.id);
      setPendingSelection(null);
      window.getSelection()?.removeAllRanges();
    },
    [annotations, commitAnnotations, pendingSelection],
  );

  const applyColor = useCallback(
    (color: AnnotationColor) => {
      if (activeAnnotation) {
        const nextColor =
          activeAnnotation.color === color ? null : color;
        const next = annotations
          .map((annotation) =>
            annotation.id === activeAnnotation.id
              ? { ...annotation, color: nextColor }
              : annotation,
          )
          .filter(
            (annotation) =>
              annotation.id !== activeAnnotation.id ||
              annotation.color ||
              annotation.underline ||
              annotation.note,
          );
        commitAnnotations(next);
        if (!next.some((annotation) => annotation.id === activeAnnotation.id)) {
          setActiveAnnotationId(null);
          setAnnotationMenuOpen(false);
        }
        return;
      }
      if (pendingSelection) {
        createAnnotation({ color });
        return;
      }
      showToast("Make a selection first.");
    },
    [
      activeAnnotation,
      annotations,
      commitAnnotations,
      createAnnotation,
      pendingSelection,
      showToast,
    ],
  );

  const toggleUnderline = useCallback(() => {
    if (activeAnnotation) {
      commitAnnotations(
        annotations.map((annotation) =>
          annotation.id === activeAnnotation.id
            ? { ...annotation, underline: !annotation.underline }
            : annotation,
        ),
      );
      return;
    }
    if (pendingSelection) {
      createAnnotation({ underline: true });
      return;
    }
    showToast("Make a selection first.");
  }, [
    activeAnnotation,
    annotations,
    commitAnnotations,
    createAnnotation,
    pendingSelection,
    showToast,
  ]);

  const saveNote = useCallback(
    (note: string) => {
      const trimmed = note.trim();
      if (activeAnnotation) {
        commitAnnotations(
          annotations.map((annotation) =>
            annotation.id === activeAnnotation.id
              ? { ...annotation, note: trimmed || null }
              : annotation,
          ),
        );
        return;
      }
      if (pendingSelection) {
        if (!trimmed) {
          showToast("Type a note first.");
          return;
        }
        createAnnotation({ note: trimmed });
        return;
      }
      showToast("Make a selection first.");
    },
    [
      activeAnnotation,
      annotations,
      commitAnnotations,
      createAnnotation,
      pendingSelection,
      showToast,
    ],
  );

  const removeActiveAnnotation = useCallback(() => {
    if (!activeAnnotation) return;
    commitAnnotations(
      annotations.filter(
        (annotation) => annotation.id !== activeAnnotation.id,
      ),
    );
    setActiveAnnotationId(null);
    setAnnotationMenuOpen(false);
  }, [activeAnnotation, annotations, commitAnnotations]);

  const handleAnnotateClick = useCallback(() => {
    if (activeAnnotationId || pendingSelection) {
      setAnnotationMenuOpen(true);
      return;
    }
    showToast("Make a selection first.");
  }, [activeAnnotationId, pendingSelection, showToast]);

  const handleSelectionChange = useCallback(
    (selection: PendingSelection | null) => {
      setPendingSelection(selection);
      if (selection) {
        setActiveAnnotationId(null);
        setAnnotationMenuOpen(false);
      }
    },
    [],
  );

  const handleAnnotationClick = useCallback((id: string) => {
    setActiveAnnotationId(id);
    setPendingSelection(null);
    setAnnotationMenuOpen(true);
  }, []);

  const jumpTo = useCallback(
    (next: number) => {
      setNavigatorOpen(false);
      setReviewOpen(false);
      setAnnotationMenuOpen(false);
      setPendingSelection(null);
      onJump(next);
    },
    [onJump],
  );

  const go = useCallback(
    (delta: number) => {
      setAnnotationMenuOpen(false);
      setPendingSelection(null);
      onGo(delta);
    },
    [onGo],
  );

  const toggleFlag = useCallback(() => {
    if (!currentId || disabled) return;
    setAnnotationMenuOpen(false);
    setPendingSelection(null);
    onToggleFlag(currentId);
  }, [currentId, disabled, onToggleFlag]);

  const openReview = useCallback(() => {
    if (disabled) return;
    setAnnotationMenuOpen(false);
    setPendingSelection(null);
    setNavigatorOpen(false);
    setReviewOpen(true);
  }, [disabled]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!current) return;
      if (event.key === "Escape") {
        if (submitConfirmOpen) return;
        if (moreOpen) setMoreOpen(false);
        if (annotationMenuOpen) setAnnotationMenuOpen(false);
        if (directionsOpen) setDirectionsOpen(false);
        if (navigatorOpen) setNavigatorOpen(false);
        if (reviewOpen) setReviewOpen(false);
        return;
      }
      if (
        disabled ||
        navigatorOpen ||
        reviewOpen ||
        directionsOpen ||
        submitConfirmOpen ||
        moreOpen ||
        annotationMenuOpen
      ) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable ||
          target.getAttribute("data-bb-shortcuts") === "off")
      ) {
        return;
      }
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed) return;

      if (event.altKey && event.code === "KeyM") {
        event.preventDefault();
        onToggleFlag(current.question_id);
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;

      if (event.key === "ArrowLeft") {
        event.preventDefault();
        onGo(-1);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        onGo(1);
      } else if (!isFrq && /^[A-Ea-e]$/.test(event.key)) {
        const label = event.key.toUpperCase();
        if (current.options.some((option) => option.label === label)) {
          event.preventDefault();
          selectOption(label);
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    annotationMenuOpen,
    current,
    current.question_id,
    disabled,
    directionsOpen,
    isFrq,
    moreOpen,
    navigatorOpen,
    onGo,
    onToggleFlag,
    reviewOpen,
    selectOption,
    submitConfirmOpen,
  ]);

  if (!current) return null;

  const saveState: SaveState = savingId ? "saving" : "idle";
  const submitLabel = isFrq
    ? "Submit Section II"
    : data.attempt.mode === "full"
      ? "Submit Section I"
      : "Submit Exam";
  const unansweredLabel = isFrq ? "responses" : "questions";

  const directionsContent = isFrq ? (
    <>
      <p className={styles.dialogText}>
        {paper.frq_count ?? 0} free-response questions ·{" "}
        {paper.frq_minutes ?? 0} minutes
      </p>
      <ul className={styles.directionsList} style={{ fontSize: 14 }}>
        <li>Read each prompt carefully before you begin typing.</li>
        <li>
          Type your response in the answer box. Your work is saved
          automatically.
        </li>
        <li>
          You can move between questions and edit your responses until the
          section ends.
        </li>
        <li>Spelling is not checked. Formatting does not affect scoring.</li>
        <li>
          When time expires, the section ends automatically and your responses
          are submitted.
        </li>
      </ul>
    </>
  ) : (
    <>
      <p className={styles.dialogText}>
        {paper.mcq_count ?? 0} multiple-choice questions ·{" "}
        {paper.mcq_minutes ?? 0} minutes
      </p>
      <ul className={styles.directionsList} style={{ fontSize: 14 }}>
        <li>Choose the one best answer for each question.</li>
        <li>
          You can move between questions and change an answer until the section
          ends.
        </li>
        <li>
          Use Mark for Review to flag questions, and open the question grid to
          jump back to them.
        </li>
        <li>
          Drag the divider between the question and the answer choices to
          adjust the panel widths.
        </li>
        <li>
          Select text and choose Annotate to highlight, underline, or add a
          note.
        </li>
        <li>
          When time expires, the section ends automatically and your answers are
          submitted.
        </li>
      </ul>
    </>
  );

  return (
    <div className={styles.root}>
      <BluebookTopBar
        sectionLabel={sectionLabel}
        remaining={remaining}
        timerHidden={timerHidden}
        onToggleTimer={() => setTimerHidden((value) => !value)}
        onDirections={() => setDirectionsOpen(true)}
        onAnnotate={handleAnnotateClick}
        onOpenMore={() => {
          setAnnotationMenuOpen(false);
          setPendingSelection(null);
          setMoreOpen((value) => !value);
        }}
        onPause={onPause}
        moreOpen={moreOpen}
        annotateActive={annotationMenuOpen}
        sectionActive={sectionActive}
        paused={paused}
        saveState={saveState}
      />

      <div className={styles.main} ref={mainRef}>
        <BluebookLineReader containerRef={mainRef} enabled={lineReader} />
        {isFrq ? (
          <BluebookFrqPane
            question={current}
            index={index}
            flagged={Boolean(currentAnswer?.flagged)}
            disabled={disabled}
            html={frqDraft}
            saved={frqSaved}
            annotations={annotations}
            activeAnnotationId={activeAnnotationId}
            onToggleFlag={toggleFlag}
            onChange={onFrqChange}
            onSelectionChange={handleSelectionChange}
            onAnnotationClick={handleAnnotationClick}
            onNoteClick={handleAnnotationClick}
          />
        ) : (
          <BluebookQuestionPane
            question={current}
            index={index}
            selectedLabel={currentAnswer?.selected_label}
            flagged={Boolean(currentAnswer?.flagged)}
            disabled={disabled}
            annotations={annotations}
            activeAnnotationId={activeAnnotationId}
            eliminated={currentEliminated}
            eliminateMode={eliminateMode}
            onToggleEliminateMode={() => setEliminateMode((value) => !value)}
            onEliminate={toggleEliminate}
            onUndoEliminate={undoEliminate}
            canUndoEliminate={eliminationUndo.length > 0}
            onSelect={selectOption}
            onToggleFlag={toggleFlag}
            onSelectionChange={handleSelectionChange}
            onAnnotationClick={handleAnnotationClick}
            onNoteClick={handleAnnotationClick}
          />
        )}
      </div>

      <BluebookBottomBar
        studentName={studentName}
        index={index}
        total={data.questions.length}
        onOpenNavigator={() => {
          setMoreOpen(false);
          setAnnotationMenuOpen(false);
          setPendingSelection(null);
          setNavigatorOpen(true);
        }}
        onBack={() => go(-1)}
        onNext={() => go(1)}
        onEndSection={openReview}
        disabled={disabled}
      />

      <BluebookNavigator
        open={navigatorOpen}
        sectionLabel={sectionLabel}
        questions={data.questions}
        index={index}
        answers={answers}
        isFrq={isFrq}
        currentDraft={frqDraft}
        onJump={jumpTo}
        onClose={() => setNavigatorOpen(false)}
      />

      <BluebookReviewScreen
        open={reviewOpen}
        sectionLabel={sectionLabel}
        questions={data.questions}
        index={index}
        answers={answers}
        isFrq={isFrq}
        currentDraft={frqDraft}
        onJump={jumpTo}
        onClose={() => setReviewOpen(false)}
        onRequestSubmit={onRequestSubmit}
      />

      {moreOpen && (
        <>
          <div
            className={styles.moreBackdrop}
            onMouseDown={() => setMoreOpen(false)}
          />
          <div className={styles.moreMenu} role="menu" aria-label="More options">
            <button
              type="button"
              className={`${styles.moreItem} ${
                lineReader ? styles.moreItemActive : ""
              }`}
              onClick={() => setLineReader((value) => !value)}
              role="menuitemcheckbox"
              aria-checked={lineReader}
            >
              <ScanLine size={15} /> Line Reader
              {lineReader && <Check size={14} style={{ marginLeft: "auto" }} />}
            </button>
            <div className={styles.moreDivider} />
            <div className={styles.moreLabel}>Question</div>
            <button
              type="button"
              className={styles.moreItem}
              onClick={() => {
                setMoreOpen(false);
                setReportOpen(true);
              }}
            >
              <AlertTriangle size={15} /> Report an issue
            </button>
            {annotations.length > 0 && (
              <button
                type="button"
                className={styles.moreItem}
                onClick={() => {
                  setAnnotationMenuOpen(false);
                  setActiveAnnotationId(null);
                  setPendingSelection(null);
                  commitAnnotations([]);
                  setMoreOpen(false);
                }}
              >
                <Trash2 size={15} /> Clear annotations
              </button>
            )}
            <div className={styles.moreDivider} />
            <button
              type="button"
              className={styles.moreItem}
              onClick={() => {
                setMoreOpen(false);
                onPause();
              }}
            >
              <Pause size={15} /> Pause Exam
            </button>
            <div className={styles.moreHint}>
              Zoom: ⌘+ / ⌘− (Ctrl + / −)
              <br />
              Keyboard:{" "}
              {isFrq ? "← → move between responses" : MC_KEYBOARD_SHORTCUTS}
            </div>
          </div>
        </>
      )}

      {annotationMenuOpen && (
        <BluebookAnnotationMenu
          pending={pendingSelection}
          active={activeAnnotation}
          onApplyColor={applyColor}
          onToggleUnderline={toggleUnderline}
          onSaveNote={saveNote}
          onRemove={removeActiveAnnotation}
          onClose={() => setAnnotationMenuOpen(false)}
        />
      )}

      <BluebookDialog
        open={directionsOpen}
        title="Directions"
        onClose={() => setDirectionsOpen(false)}
      >
        {directionsContent}
        <div className={styles.dialogActions}>
          <button
            type="button"
            className={styles.secondaryButton}
            onClick={() => setDirectionsOpen(false)}
          >
            Close
          </button>
        </div>
      </BluebookDialog>

      <BluebookDialog
        open={submitConfirmOpen}
        title={`${submitLabel}?`}
        onClose={onCloseSubmitConfirm}
        dismissible={!submitting}
      >
        <p className={styles.dialogText}>
          {isFrq
            ? "Submit your responses and continue to rubric self-grading?"
            : "Once submitted, this section cannot be changed."}
        </p>

        <div className={styles.dialogStats}>
          <div className={styles.dialogStat}>
            <span className={styles.dialogStatLabel}>Answered</span>
            <span className={styles.dialogStatValue}>
              {counts.answered} / {data.questions.length}
            </span>
          </div>
          <div className={styles.dialogStat}>
            <span className={styles.dialogStatLabel}>Unanswered</span>
            <span className={styles.dialogStatValue}>{counts.unanswered}</span>
          </div>
          <div className={styles.dialogStat}>
            <span className={styles.dialogStatLabel}>Marked for Review</span>
            <span className={styles.dialogStatValue}>{counts.flagged}</span>
          </div>
          <div className={styles.dialogStat}>
            <span className={styles.dialogStatLabel}>Time remaining</span>
            <span className={styles.dialogStatValue}>
              {remaining === null ? "—" : formatTime(remaining)}
            </span>
          </div>
        </div>

        {counts.unanswered > 0 ? (
          <div className={styles.dialogWarning}>
            <AlertTriangle size={15} style={{ flex: "none", marginTop: 2 }} />
            <span>
              {counts.unanswered} {unansweredLabel} unanswered. Empty responses
              receive no credit.
            </span>
          </div>
        ) : (
          <div className={styles.dialogSuccess}>
            <CheckCircle2 size={15} /> All {unansweredLabel} answered.
          </div>
        )}

        <div className={styles.dialogActions}>
          <button
            type="button"
            className={styles.secondaryButton}
            onClick={onCloseSubmitConfirm}
            disabled={submitting}
          >
            Keep Working
          </button>
          <button
            type="button"
            className={styles.primaryButton}
            onClick={onConfirmSubmit}
            disabled={submitting}
          >
            {submitting ? (
              <Loader2
                size={15}
                className="animate-spin"
                style={{ verticalAlign: "-3px", marginRight: 6 }}
              />
            ) : null}
            {submitLabel}
          </button>
        </div>
      </BluebookDialog>

      <ReportQuestionModal
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        questionId={current.question_id}
        attemptId={attemptId}
        selectedLabel={currentAnswer?.selected_label}
        onReported={() => undefined}
      />

      {submitting && (
        <div className={styles.submittingOverlay} role="status" aria-live="assertive">
          <div className={styles.submittingCard}>
            <Loader2 size={22} className="animate-spin" />
            <span style={{ marginLeft: 10 }}>
              {isFrq ? "Submitting responses…" : "Submitting section…"}
            </span>
          </div>
        </div>
      )}

      {error && <div className={styles.floatingError}>{error}</div>}
      {toast && <div className={styles.toast}>{toast}</div>}
    </div>
  );
}
