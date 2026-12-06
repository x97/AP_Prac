"use client";

import { Trash2, Underline, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import styles from "./bluebook.module.css";
import type {
  AnnotationColor,
  PendingSelection,
  TextAnnotation,
} from "./bluebookTypes";

const SWATCHES: Array<{ color: AnnotationColor; className: string }> = [
  { color: "yellow", className: styles.swatchYellow },
  { color: "blue", className: styles.swatchBlue },
  { color: "pink", className: styles.swatchPink },
];

export function BluebookAnnotationMenu({
  pending,
  active,
  onApplyColor,
  onToggleUnderline,
  onSaveNote,
  onRemove,
  onClose,
}: {
  pending: PendingSelection | null;
  active: TextAnnotation | null;
  onApplyColor: (color: AnnotationColor) => void;
  onToggleUnderline: () => void;
  onSaveNote: (note: string) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const [note, setNote] = useState(active?.note || "");
  const signature = active
    ? `active:${active.id}`
    : pending
      ? `pending:${pending.field}:${pending.start}:${pending.end}`
      : "none";
  const signatureRef = useRef(signature);

  useEffect(() => {
    if (signatureRef.current !== signature) {
      signatureRef.current = signature;
      setNote(active?.note || "");
    }
  }, [active?.note, signature]);

  if (!pending && !active) return null;

  return (
    <div
      className={styles.annotationPopover}
      role="dialog"
      aria-label="Annotation options"
      onMouseDown={(event) => event.stopPropagation()}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <h2 className={styles.annotationTitle}>
          {active ? "Annotation" : "New annotation"}
        </h2>
        <button
          type="button"
          className={styles.iconButton}
          onClick={onClose}
          aria-label="Close annotation menu"
        >
          <X size={15} />
        </button>
      </div>

      <div className={styles.swatchRow}>
        {SWATCHES.map((swatch) => (
          <button
            key={swatch.color}
            type="button"
            className={`${styles.swatch} ${swatch.className} ${
              active?.color === swatch.color ? styles.swatchActive : ""
            }`}
            onClick={() => onApplyColor(swatch.color)}
            aria-label={`Highlight ${swatch.color}`}
            aria-pressed={active?.color === swatch.color}
            title={swatch.color}
          />
        ))}
        <button
          type="button"
          className={`${styles.annotationAction} ${
            active?.underline ? styles.annotationActionActive : ""
          }`}
          onClick={onToggleUnderline}
          aria-pressed={Boolean(active?.underline)}
        >
          <Underline size={13} /> Underline
        </button>
      </div>

      <label className={styles.noteLabel} htmlFor="bb-note-input">
        Note
      </label>
      <textarea
        id="bb-note-input"
        className={styles.noteArea}
        value={note}
        onChange={(event) => setNote(event.target.value.slice(0, 4000))}
        placeholder="Add a short note for this question"
      />
      <div className={styles.noteActions}>
        {active && (
          <button
            type="button"
            className={styles.annotationAction}
            onClick={onRemove}
          >
            <Trash2 size={13} /> Remove
          </button>
        )}
        <button
          type="button"
          className={styles.primaryButton}
          style={{ height: 30, padding: "0 14px", fontSize: 12.5 }}
          onClick={() => onSaveNote(note)}
        >
          Save note
        </button>
      </div>
    </div>
  );
}
