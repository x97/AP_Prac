"use client";

import { AlertTriangle, X } from "lucide-react";

import type { Question } from "@/lib/types";

import styles from "./bluebook.module.css";
import type { LocalAnswer } from "./bluebookTypes";
import { isAnswerComplete, BluebookQuestionGrid } from "./BluebookQuestionGrid";

export function BluebookReviewScreen({
  open,
  sectionLabel,
  questions,
  index,
  answers,
  isFrq,
  currentDraft,
  onJump,
  onClose,
  onRequestSubmit,
}: {
  open: boolean;
  sectionLabel: string;
  questions: Question[];
  index: number;
  answers: Record<string, LocalAnswer>;
  isFrq: boolean;
  currentDraft?: string;
  onJump: (index: number) => void;
  onClose: () => void;
  onRequestSubmit: () => void;
}) {
  if (!open) return null;

  let answered = 0;
  let flagged = 0;
  questions.forEach((question, questionIndex) => {
    const answer = answers[question.question_id];
    if (
      isAnswerComplete(
        answer,
        isFrq,
        questionIndex === index ? currentDraft : undefined,
      )
    ) {
      answered += 1;
    }
    if (answer?.flagged) flagged += 1;
  });
  const unanswered = questions.length - answered;

  return (
    <div className={styles.overlay} role="dialog" aria-modal="true" aria-label="Check your work">
      <header className={styles.overlayHeader}>
        <div>
          <div className={styles.overlayTitle}>Check Your Work</div>
          <div className={styles.summaryLabel}>{sectionLabel}</div>
        </div>
        <button
          type="button"
          className={styles.overlayClose}
          onClick={onClose}
          aria-label="Go back to questions"
        >
          <X size={16} style={{ verticalAlign: "-3px" }} /> Back to Questions
        </button>
      </header>

      <div className={styles.overlayBody}>
        <div className={styles.overlayInner}>
          <div className={styles.summaryRow}>
            <span className={styles.summaryStat}>
              <span className={styles.summaryValue}>{answered}</span>
              <span className={styles.summaryLabel}>Answered</span>
            </span>
            <span className={styles.summaryStat}>
              <span className={styles.summaryValue}>{unanswered}</span>
              <span className={styles.summaryLabel}>Unanswered</span>
            </span>
            <span className={styles.summaryStat}>
              <span className={styles.summaryValue}>{flagged}</span>
              <span className={styles.summaryLabel}>For Review</span>
            </span>
          </div>

          <BluebookQuestionGrid
            questions={questions}
            index={index}
            answers={answers}
            isFrq={isFrq}
            currentDraft={currentDraft}
            onJump={(next) => {
              onJump(next);
              onClose();
            }}
          />

          {unanswered > 0 && (
            <div className={styles.dialogWarning} style={{ marginTop: 24 }}>
              <AlertTriangle size={15} style={{ flex: "none", marginTop: 2 }} />
              <span>
                {unanswered} {isFrq ? "response" : "question"}
                {unanswered === 1 ? " is" : "s are"} unanswered.{" "}
                {isFrq
                  ? "Empty responses receive no credit."
                  : "Unanswered questions are scored incorrect."}
              </span>
            </div>
          )}
        </div>
      </div>

      <footer className={styles.overlayFooter}>
        <button type="button" className={styles.textButton} onClick={onClose}>
          Back to Questions
        </button>
        <button
          type="button"
          className={styles.primaryButton}
          onClick={onRequestSubmit}
        >
          Submit Section
        </button>
      </footer>
    </div>
  );
}
