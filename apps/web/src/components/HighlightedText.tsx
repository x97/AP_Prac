"use client";

import { Trash2 } from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import type { AnnotationColor, TextAnnotation } from "@/components/bluebook/bluebookTypes";
import {
  buildAnnotationSegments,
  nextAnnotationId,
  readJson,
  removeOverlapping,
  selectionOffsets,
  writeJson,
} from "@/components/bluebook/bluebookUtils";

const COLORS: Array<{ color: AnnotationColor; hex: string; label: string }> = [
  { color: "yellow", hex: "#fff59d", label: "Highlight yellow" },
  { color: "blue", hex: "#b3e5fc", label: "Highlight blue" },
  { color: "pink", hex: "#f8bbd0", label: "Highlight pink" },
];

const HEX: Record<AnnotationColor, string> = {
  yellow: "#fff59d",
  blue: "#b3e5fc",
  pink: "#f8bbd0",
};

type Highlight = {
  id: string;
  start: number;
  end: number;
  color: AnnotationColor;
};

type Toolbar = {
  start: number;
  end: number;
  left: number;
  top: number;
  existing: boolean;
};

function toolbarPosition(rect: DOMRect): { left: number; top: number } {
  const width = 168;
  const left = Math.min(
    window.innerWidth - width - 8,
    Math.max(8, rect.left + rect.width / 2 - width / 2),
  );
  const top =
    rect.top > 56
      ? rect.top - 46
      : Math.min(window.innerHeight - 48, rect.bottom + 8);
  return { left, top };
}

function loadHighlights(key: string, textLength: number): Highlight[] {
  const raw = readJson<unknown>(key, null);
  const items =
    raw && typeof raw === "object" && Array.isArray((raw as { items?: unknown }).items)
      ? (raw as { items: unknown[] }).items
      : [];
  const out: Highlight[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const value = item as Record<string, unknown>;
    if (typeof value.id !== "string") continue;
    if (typeof value.start !== "number" || typeof value.end !== "number") continue;
    if (value.color !== "yellow" && value.color !== "blue" && value.color !== "pink") {
      continue;
    }
    const start = Math.max(0, Math.floor(value.start));
    const end = Math.min(textLength, Math.floor(value.end));
    if (end <= start) continue;
    out.push({ id: value.id, start, end, color: value.color });
  }
  return out.sort((a, b) => a.start - b.start || a.end - b.end);
}

export function HighlightedText({
  text,
  storageKey,
  className,
}: {
  text: string;
  storageKey: string;
  className?: string;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const [highlights, setHighlights] = useState<Highlight[]>([]);
  const [toolbar, setToolbar] = useState<Toolbar | null>(null);

  useEffect(() => {
    setHighlights(loadHighlights(storageKey, text.length));
    setToolbar(null);
    window.getSelection()?.removeAllRanges();
  }, [storageKey, text.length]);

  const segments = useMemo(() => {
    const annotations: TextAnnotation[] = highlights.map((highlight) => ({
      id: highlight.id,
      field: "stem",
      start: highlight.start,
      end: highlight.end,
      color: highlight.color,
      underline: false,
      note: null,
      createdAt: 0,
    }));
    return buildAnnotationSegments(text, annotations, "stem");
  }, [highlights, text]);

  const persist = useCallback(
    (items: Highlight[]) => {
      setHighlights(items);
      writeJson(storageKey, { v: 1, items });
    },
    [storageKey],
  );

  const hideToolbar = useCallback(() => setToolbar(null), []);

  const captureSelection = useCallback(() => {
    const root = rootRef.current;
    if (!root) return;
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      setToolbar(null);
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
      setToolbar(null);
      return;
    }
    const selected = text.slice(offsets.start, offsets.end);
    if (!selected.trim()) {
      setToolbar(null);
      return;
    }
    const rect = range.getBoundingClientRect();
    setToolbar({
      ...toolbarPosition(rect),
      start: offsets.start,
      end: offsets.end,
      existing: false,
    });
  }, [text]);

  function applyColor(color: AnnotationColor) {
    if (!toolbar) return;
    const { start, end } = toolbar;
    const trimmed = removeOverlapping(
      highlights.map((highlight) => ({
        ...highlight,
        field: "stem" as const,
        underline: false,
        note: null,
        createdAt: 0,
      })),
      "stem",
      start,
      end,
    ).map((annotation) => ({
      id: annotation.id,
      start: annotation.start,
      end: annotation.end,
      color: annotation.color as AnnotationColor,
    }));
    const next = [
      ...trimmed,
      { id: nextAnnotationId(), start, end, color },
    ].sort((a, b) => a.start - b.start || a.end - b.end);
    persist(next);
    setToolbar(null);
    window.getSelection()?.removeAllRanges();
  }

  function openExisting(highlight: Highlight, rect: DOMRect) {
    setToolbar({
      ...toolbarPosition(rect),
      start: highlight.start,
      end: highlight.end,
      existing: true,
    });
  }

  function removeAt(start: number, end: number) {
    persist(
      highlights.filter(
        (highlight) => highlight.end <= start || highlight.start >= end,
      ),
    );
    setToolbar(null);
  }

  useEffect(() => {
    if (!toolbar) return;
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node | null;
      if (target && toolbarRef.current?.contains(target)) return;
      setToolbar(null);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setToolbar(null);
    }
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", hideToolbar, true);
    window.addEventListener("resize", hideToolbar);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", hideToolbar, true);
      window.removeEventListener("resize", hideToolbar);
    };
  }, [hideToolbar, toolbar]);

  return (
    <>
      <div
        ref={rootRef}
        className={className}
        onMouseUp={captureSelection}
        onKeyUp={captureSelection}
        onTouchEnd={captureSelection}
        lang="en"
      >
        {segments.map((segment) => (
          <span key={segment.start}>
            {segment.color ? (
              <mark
                className="rounded-[2px] px-px"
                style={{
                  backgroundColor: HEX[segment.color],
                  color: "#1b1b1b",
                }}
                title="Click to change or remove highlight"
                onClick={(event) => {
                  const highlight = highlights.find(
                    (item) => item.start === segment.start && item.end === segment.end,
                  );
                  if (!highlight) return;
                  openExisting(
                    highlight,
                    event.currentTarget.getBoundingClientRect(),
                  );
                }}
              >
                {segment.text}
              </mark>
            ) : (
              segment.text
            )}
          </span>
        ))}
      </div>

      {toolbar && (
        <div
          ref={toolbarRef}
          className="fixed z-[80] flex items-center gap-2 rounded-full border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1.5 shadow-lg"
          style={{ left: toolbar.left, top: toolbar.top }}
          onMouseDown={(event) => event.preventDefault()}
          role="toolbar"
          aria-label="Highlight"
        >
          {COLORS.map((item) => (
            <button
              key={item.color}
              type="button"
              className="h-6 w-6 rounded-full border border-black/10 transition hover:scale-110"
              style={{ backgroundColor: item.hex }}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => applyColor(item.color)}
              aria-label={item.label}
              title={item.label}
            />
          ))}
          {toolbar.existing && (
            <button
              type="button"
              className="ml-1 grid h-6 w-6 place-items-center rounded-full text-[var(--muted)] transition hover:bg-[var(--surface-2)] hover:text-[var(--danger)]"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => removeAt(toolbar.start, toolbar.end)}
              aria-label="Remove highlight"
              title="Remove highlight"
            >
              <Trash2 size={14} />
            </button>
          )}
        </div>
      )}
    </>
  );
}
