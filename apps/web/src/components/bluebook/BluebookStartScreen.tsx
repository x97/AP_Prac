"use client";

import { Loader2 } from "lucide-react";

import type { Paper } from "@/lib/types";

import styles from "./bluebook.module.css";

export function BluebookStartScreen({
  paper,
  mode,
  frqForm,
  busy,
  error,
  onStart,
  onCancel,
}: {
  paper: Paper;
  mode: string;
  frqForm: string;
  busy: boolean;
  error: string | null;
  onStart: () => void;
  onCancel: () => void;
}) {
  const isFrqOnly = mode === "frq";
  const sectionLabel = isFrqOnly
    ? "Section II: Free Response"
    : "Section I: Multiple Choice";
  const count = isFrqOnly ? paper.frq_count : paper.mcq_count;
  const minutes = isFrqOnly ? paper.frq_minutes : paper.mcq_minutes;

  return (
    <div className={`${styles.root} ${styles.introScreen}`} role="dialog" aria-modal="true">
      <header className={styles.introHeader}>
        <span className={styles.introHeaderTitle}>{sectionLabel}</span>
        <button type="button" className={styles.cancelLink} onClick={onCancel}>
          Cancel
        </button>
      </header>

      <div className={styles.introBody}>
        <div className={styles.introCard}>
          <div className={styles.introEyebrow}>AP Psychology</div>
          <h1 className={styles.introTitle}>{sectionLabel}</h1>

          <div className={styles.introMeta}>
            <span>
              <strong>{count ?? 0}</strong>{" "}
              {isFrqOnly ? "free-response questions" : "multiple-choice questions"}
            </span>
            <span>
              <strong>{minutes ?? 0}</strong> minutes
            </span>
            {frqForm && <span>FRQ {frqForm}</span>}
          </div>

          <ul className={styles.directionsList}>
            {isFrqOnly ? (
              <>
                <li>
                  Read each prompt carefully. Type your response in the answer
                  box for each question.
                </li>
                <li>
                  Your work is saved automatically. You can move between
                  questions until the section ends.
                </li>
                <li>
                  Formatting does not affect scoring. Write clearly and label
                  each part of your response.
                </li>
                <li>
                  When the timer reaches zero, the section ends automatically
                  and your responses are submitted.
                </li>
              </>
            ) : (
              <>
                <li>
                  Choose the one best answer for each question. You can change
                  an answer at any time before the section ends.
                </li>
                <li>
                  Use <strong>Mark for Review</strong> to flag a question you
                  want to revisit, and open the question grid to jump around.
                </li>
                <li>
                  Select question text and choose <strong>Annotate</strong> to
                  highlight, underline, or add a note. Annotations stay with
                  that question only.
                </li>
                <li>
                  Drag the divider between the question and the answer choices
                  to adjust the panel widths.
                </li>
                <li>
                  You can cross out answer choices with the eliminate tool.
                  Cross-outs do not submit an answer.
                </li>
                {mode === "full" && (
                  <li>
                    After this section you will take a break, then continue to
                    Section II.
                  </li>
                )}
                <li>
                  When the timer reaches zero, the section ends automatically
                  and your answers are submitted.
                </li>
              </>
            )}
          </ul>

          {error && (
            <div className={styles.errorBanner} style={{ marginTop: 22 }}>
              {error}
            </div>
          )}

          <p className={styles.summaryLabel} style={{ marginTop: 22 }}>
            The section timer starts when you click{" "}
            {isFrqOnly ? "Start Section II" : "Start Section I"}.
          </p>
        </div>
      </div>

      <footer className={styles.introFooter}>
        <button
          type="button"
          className={styles.cancelLink}
          onClick={onCancel}
          style={{ marginRight: "auto" }}
        >
          Cancel
        </button>
        <button
          type="button"
          className={styles.primaryButton}
          onClick={onStart}
          disabled={busy}
        >
          {busy ? (
            <>
              <Loader2
                size={15}
                className="animate-spin"
                style={{ verticalAlign: "-3px", marginRight: 6 }}
              />
              Starting…
            </>
          ) : isFrqOnly ? (
            "Start Section II"
          ) : (
            "Start Section I"
          )}
        </button>
      </footer>
    </div>
  );
}
