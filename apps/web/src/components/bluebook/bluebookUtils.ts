import type {
  AnnotationColor,
  AnnotationField,
  Eliminations,
  TextAnnotation,
} from "./bluebookTypes";
import {
  annotationStorageKey,
  eliminationStorageKey,
  indexStorageKey,
} from "./bluebookTypes";

export function formatTime(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
    : `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function writeJson(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // localStorage can be unavailable or full; the exam keeps working in memory.
  }
}

export function clearStorage(key: string) {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore storage failures.
  }
}

const COLORS: AnnotationColor[] = ["yellow", "blue", "pink"];

export function isAnnotationColor(value: unknown): value is AnnotationColor {
  return typeof value === "string" && COLORS.includes(value as AnnotationColor);
}

function isField(value: unknown): value is AnnotationField {
  return value === "context" || value === "stem";
}

export function loadAnnotations(
  attemptId: string,
  questionId: string,
  textByField: Record<AnnotationField, string>,
): TextAnnotation[] {
  const raw = readJson<unknown>(annotationStorageKey(attemptId, questionId), []);
  if (!Array.isArray(raw)) return [];
  const out: TextAnnotation[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const value = item as Record<string, unknown>;
    if (typeof value.id !== "string" || !isField(value.field)) continue;
    if (typeof value.start !== "number" || typeof value.end !== "number") continue;
    const text = textByField[value.field] || "";
    const start = Math.max(0, Math.floor(value.start));
    const end = Math.min(text.length, Math.floor(value.end));
    if (end <= start) continue;
    const color = isAnnotationColor(value.color) ? value.color : null;
    const underline = Boolean(value.underline);
    const note =
      typeof value.note === "string" && value.note.trim()
        ? value.note.slice(0, 4000)
        : null;
    if (!color && !underline && !note) continue;
    out.push({
      id: value.id,
      field: value.field,
      start,
      end,
      color,
      underline,
      note,
      createdAt:
        typeof value.createdAt === "number" ? value.createdAt : Date.now(),
    });
    if (out.length >= 200) break;
  }
  return out;
}

export function saveAnnotations(
  attemptId: string,
  questionId: string,
  annotations: TextAnnotation[],
) {
  writeJson(annotationStorageKey(attemptId, questionId), annotations);
}

export function loadEliminations(attemptId: string): Eliminations {
  const raw = readJson<unknown>(eliminationStorageKey(attemptId), {});
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Eliminations = {};
  for (const [questionId, labels] of Object.entries(
    raw as Record<string, unknown>,
  )) {
    if (!Array.isArray(labels)) continue;
    const clean = labels.filter(
      (label): label is string => typeof label === "string",
    );
    if (clean.length) out[questionId] = Array.from(new Set(clean));
  }
  return out;
}

export function saveEliminations(attemptId: string, value: Eliminations) {
  writeJson(eliminationStorageKey(attemptId), value);
}

export function loadSavedIndex(
  attemptId: string,
  section: string,
  total: number,
): number {
  const raw = readJson<unknown>(indexStorageKey(attemptId, section), 0);
  const n = typeof raw === "number" ? Math.floor(raw) : 0;
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(Math.max(0, n), Math.max(0, total - 1));
}

export function saveIndex(attemptId: string, section: string, index: number) {
  writeJson(indexStorageKey(attemptId, section), index);
}

export function offsetAt(
  root: HTMLElement,
  container: Node,
  offset: number,
): number | null {
  if (!root.contains(container)) return null;
  try {
    const probe = document.createRange();
    probe.selectNodeContents(root);
    probe.setEnd(container, offset);
    return probe.toString().length;
  } catch {
    return null;
  }
}

export function selectionOffsets(
  root: HTMLElement,
  range: Range,
): { start: number; end: number } | null {
  const start = offsetAt(root, range.startContainer, range.startOffset);
  const end = offsetAt(root, range.endContainer, range.endOffset);
  if (start === null || end === null || end <= start) return null;
  return { start, end };
}

export type AnnotationSegment = {
  start: number;
  end: number;
  text: string;
  color: AnnotationColor | null;
  underline: boolean;
  annotationIds: string[];
  endingAnnotations: TextAnnotation[];
};

/**
 * Split text into non-overlapping segments. If ranges overlap, the latest
 * annotation wins the background; underline and notes remain additive.
 */
export function buildAnnotationSegments(
  text: string,
  annotations: TextAnnotation[],
  field: AnnotationField,
): AnnotationSegment[] {
  const valid = annotations
    .filter(
      (a) =>
        a.field === field &&
        Number.isFinite(a.start) &&
        Number.isFinite(a.end) &&
        a.start >= 0 &&
        a.start < a.end,
    )
    .map((a) => ({ ...a, end: Math.min(a.end, text.length) }))
    .filter((a) => a.start < a.end)
    .sort((a, b) => a.start - b.start || a.end - b.end);

  if (!valid.length) {
    return [
      {
        start: 0,
        end: text.length,
        text,
        color: null,
        underline: false,
        annotationIds: [],
        endingAnnotations: [],
      },
    ];
  }

  const cuts = Array.from(
    new Set([0, text.length, ...valid.flatMap((a) => [a.start, a.end])]),
  )
    .filter((n) => n >= 0 && n <= text.length)
    .sort((a, b) => a - b);

  const segments: AnnotationSegment[] = [];
  for (let i = 0; i < cuts.length - 1; i += 1) {
    const start = cuts[i];
    const end = cuts[i + 1];
    if (end <= start) continue;
    const active = valid.filter((a) => a.start < end && a.end > start);
    const highlights = active
      .filter((a) => a.color)
      .sort(
        (a, b) =>
          b.createdAt - a.createdAt || a.id.localeCompare(b.id),
      );
    const endingAnnotations = active.filter((a) => a.end === end);
    segments.push({
      start,
      end,
      text: text.slice(start, end),
      color: highlights[0]?.color ?? null,
      underline: active.some((a) => a.underline),
      annotationIds: active.map((a) => a.id),
      endingAnnotations,
    });
  }
  return segments;
}

export function removeOverlapping(
  annotations: TextAnnotation[],
  field: AnnotationField,
  start: number,
  end: number,
): TextAnnotation[] {
  const out: TextAnnotation[] = [];
  for (const a of annotations) {
    if (a.field !== field || a.end <= start || a.start >= end) {
      out.push(a);
      continue;
    }
    if (a.start < start) {
      out.push({ ...a, id: nextAnnotationId(), end: start });
    }
    if (a.end > end) {
      out.push({ ...a, id: nextAnnotationId(), start: end });
    }
  }
  return out;
}

export function nextAnnotationId() {
  return `ann-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
}
