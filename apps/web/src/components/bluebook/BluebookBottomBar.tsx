"use client";

import { ChevronLeft, ChevronRight, LayoutGrid } from "lucide-react";

import styles from "./bluebook.module.css";

export function BluebookBottomBar({
  studentName,
  index,
  total,
  onOpenNavigator,
  onBack,
  onNext,
  onEndSection,
  disabled,
}: {
  studentName: string;
  index: number;
  total: number;
  onOpenNavigator: () => void;
  onBack: () => void;
  onNext: () => void;
  onEndSection: () => void;
  disabled?: boolean;
}) {
  const last = index >= total - 1;
  return (
    <footer className={styles.bottomBar}>
      <span className={styles.studentName} title={studentName}>
        {studentName}
      </span>

      <button
        type="button"
        className={styles.jumpButton}
        onClick={onOpenNavigator}
        aria-haspopup="dialog"
        aria-label={`Question ${index + 1} of ${total}. Open question navigator.`}
      >
        <LayoutGrid size={15} />
        <span>
          Question {index + 1} of {total}
        </span>
      </button>

      <div className={styles.navRight}>
        <button
          type="button"
          className={styles.navButton}
          onClick={onBack}
          disabled={disabled || index === 0}
          aria-label="Previous question"
        >
          <ChevronLeft size={15} style={{ verticalAlign: "-2px" }} /> Back
        </button>
        {last ? (
          <button
            type="button"
            className={styles.nextButton}
            onClick={onEndSection}
            disabled={disabled}
          >
            End Section
          </button>
        ) : (
          <button
            type="button"
            className={styles.nextButton}
            onClick={onNext}
            disabled={disabled}
          >
            Next <ChevronRight size={15} style={{ verticalAlign: "-2px" }} />
          </button>
        )}
      </div>
    </footer>
  );
}
