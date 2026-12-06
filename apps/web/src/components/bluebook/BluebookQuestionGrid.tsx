"use client";

import { Flag } from "lucide-react";

import type { Question } from "@/lib/types";

import styles from "./bluebook.module.css";
import type { LocalAnswer } from "./bluebookTypes";
import { frqPlainText } from "./richText";

export function isAnswerComplete(
  answer: LocalAnswer | undefined,
  isFrq: boolean,
  draft?: string,
) {
  if (!answer && !draft) return false;
  if (isFrq) {
    return Boolean(frqPlainText(draft ?? answer?.frq_text ?? "").trim());
  }
  return Boolean(answer?.selected_label);
}

export function BluebookQuestionGrid({
  questions,
  index,
  answers,
  isFrq,
  currentDraft,
  onJump,
}: {
  questions: Question[];
  index: number;
  answers: Record<string, LocalAnswer>;
  isFrq: boolean;
  currentDraft?: string;
  onJump: (index: number) => void;
}) {
  return (
    <div>
      <div className={styles.grid} aria-label="Question status grid">
        {questions.map((question, questionIndex) => {
          const answer = answers[question.question_id];
          const done = isAnswerComplete(
            answer,
            isFrq,
            questionIndex === index ? currentDraft : undefined,
          );
          const flagged = Boolean(answer?.flagged);
          return (
            <button
              key={question.question_id}
              type="button"
              className={[
                styles.gridCell,
                done ? styles.gridCellAnswered : styles.gridCellUnanswered,
                questionIndex === index ? styles.gridCellCurrent : "",
              ]
                .filter(Boolean)
                .join(" ")}
              onClick={() => onJump(questionIndex)}
              aria-label={`Question ${questionIndex + 1}${
                done ? ", answered" : ", unanswered"
              }${flagged ? ", marked for review" : ""}`}
              aria-current={questionIndex === index ? "true" : undefined}
            >
              {questionIndex + 1}
              {flagged && (
                <span className={styles.gridCellFlag} aria-hidden="true">
                  <Flag size={10} fill="currentColor" />
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className={styles.legend}>
        <span className={styles.legendItem}>
          <span className={`${styles.legendSwatch} ${styles.legendAnswered}`} />
          Answered
        </span>
        <span className={styles.legendItem}>
          <span className={`${styles.legendSwatch} ${styles.legendUnanswered}`} />
          Unanswered
        </span>
        <span className={styles.legendItem}>
          <span className={styles.legendFlag}>
            <Flag size={14} fill="currentColor" />
          </span>
          For Review
        </span>
      </div>
    </div>
  );
}
