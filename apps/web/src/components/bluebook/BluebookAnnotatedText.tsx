"use client";

import { StickyNote } from "lucide-react";
import { useCallback, useMemo, useRef } from "react";

import styles from "./bluebook.module.css";
import type {
  AnnotationField,
  PendingSelection,
  TextAnnotation,
} from "./bluebookTypes";
import { buildAnnotationSegments, selectionOffsets } from "./bluebookUtils";

export function BluebookAnnotatedText({
  text,
  field,
  annotations,
  activeAnnotationId,
  onSelectionChange,
  onAnnotationClick,
  onNoteClick,
  className,
  disabled,
}: {
  text: string;
  field: AnnotationField;
  annotations: TextAnnotation[];
  activeAnnotationId: string | null;
  onSelectionChange: (selection: PendingSelection | null) => void;
  onAnnotationClick: (id: string) => void;
  onNoteClick: (id: string) => void;
  className?: string;
  disabled?: boolean;
}) {
  const rootRef = useRef<HTMLDivElement>(null);

  const byId = useMemo(() => {
    const map = new Map<string, TextAnnotation>();
    annotations.forEach((annotation) => map.set(annotation.id, annotation));
    return map;
  }, [annotations]);

  const segments = useMemo(
    () => buildAnnotationSegments(text, annotations, field),
    [text, annotations, field],
  );

  const captureSelection = useCallback(() => {
    if (disabled) return;
    const root = rootRef.current;
    if (!root) return;
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      onSelectionChange(null);
      return;
    }
    const range = selection.getRangeAt(0);
    if (
      !root.contains(range.startContainer) ||
      !root.contains(range.endContainer)
    ) {
      return;
    }
    const offsets = selectionOffsets(root, range);
    if (!offsets) {
      onSelectionChange(null);
      return;
    }
    const selectedText = text.slice(offsets.start, offsets.end);
    if (!selectedText.trim()) {
      onSelectionChange(null);
      return;
    }
    onSelectionChange({ field, start: offsets.start, end: offsets.end });
  }, [disabled, field, onSelectionChange, text]);

  return (
    <div
      ref={rootRef}
      className={`${styles.annotationText} ${className || ""}`}
      onMouseUp={captureSelection}
      onKeyUp={captureSelection}
      onTouchEnd={captureSelection}
      data-bb-annotation-root={field}
      lang="en"
    >
      {segments.map((segment) => {
        const active = segment.annotationIds
          .map((id) => byId.get(id))
          .filter((item): item is TextAnnotation => Boolean(item))
          .sort(
            (a, b) =>
              b.createdAt - a.createdAt || a.id.localeCompare(b.id),
          );
        const clickTarget = active[0];
        const isActive = segment.annotationIds.includes(
          activeAnnotationId || "",
        );
        const noteMarkers = segment.endingAnnotations.filter(
          (annotation) => annotation.note,
        );
        const classNames = [
          segment.color === "yellow" ? styles.markYellow : "",
          segment.color === "blue" ? styles.markBlue : "",
          segment.color === "pink" ? styles.markPink : "",
          segment.underline ? styles.underlined : "",
          active.length ? styles.annotationClickable : "",
          isActive ? styles.annotationActive : "",
        ]
          .filter(Boolean)
          .join(" ");

        return (
          <span key={`${field}-${segment.start}`}>
            {clickTarget ? (
              <span
                className={classNames}
                data-annotation-id={clickTarget.id}
                onClick={(event) => {
                  event.stopPropagation();
                  onAnnotationClick(clickTarget.id);
                }}
              >
                {segment.text}
              </span>
            ) : (
              <span className={classNames}>{segment.text}</span>
            )}
            {noteMarkers.map((annotation) => (
              <button
                key={annotation.id}
                type="button"
                className={styles.noteMarker}
                onClick={(event) => {
                  event.stopPropagation();
                  onNoteClick(annotation.id);
                }}
                aria-label="Open note"
                title={annotation.note || "Note"}
              >
                <StickyNote size={10} aria-hidden="true" />
              </button>
            ))}
          </span>
        );
      })}
    </div>
  );
}
