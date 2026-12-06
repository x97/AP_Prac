"use client";

import { X } from "lucide-react";

import type { Question } from "@/lib/types";

import styles from "./bluebook.module.css";
import type { LocalAnswer } from "./bluebookTypes";
import { isAnswerComplete, BluebookQuestionGrid } from "./BluebookQuestionGrid";

export function BluebookNavigator({
  open,
  sectionLabel,
  questions,
  index,
  answers,
  isFrq,
  currentDraft,
  onJump,
  onClose,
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

  return (
    <div className={styles.overlay} role="dialog" aria-modal="true" aria-label="Question navigator">
      <header className={styles.overlayHeader}>
        <div>
          <div className={styles.overlayTitle}>Question Navigator</div>
          <div className={styles.summaryLabel}>{sectionLabel}</div>
        </div>
        <button
          type="button"
          className={styles.overlayClose}
          onClick={onClose}
          aria-label="Close question navigator"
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
              <span className={styles.summaryValue}>
                {questions.length - answered}
              </span>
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
        </div>
      </div>
    </div>
  );
}
