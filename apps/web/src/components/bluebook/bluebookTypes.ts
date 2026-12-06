export type AnnotationColor = "yellow" | "blue" | "pink";

export type AnnotationField = "context" | "stem";

export type TextAnnotation = {
  id: string;
  field: AnnotationField;
  start: number;
  end: number;
  color: AnnotationColor | null;
  underline: boolean;
  note: string | null;
  createdAt: number;
};

export type PendingSelection = {
  field: AnnotationField;
  start: number;
  end: number;
};

export type LocalAnswer = {
  selected_label: string | null;
  flagged: boolean;
  frq_text: string;
};

export type Eliminations = Record<string, string[]>;

export const BB_STORAGE_VERSION = "v1";

export function annotationStorageKey(attemptId: string, questionId: string) {
  return `ap:bluebook:${BB_STORAGE_VERSION}:anno:${attemptId}:${questionId}`;
}

export function eliminationStorageKey(attemptId: string) {
  return `ap:bluebook:${BB_STORAGE_VERSION}:elim:${attemptId}`;
}

export function indexStorageKey(attemptId: string, section: string) {
  return `ap:bluebook:${BB_STORAGE_VERSION}:index:${attemptId}:${section}`;
}

export function breakStorageKey(attemptId: string) {
  return `ap:bluebook:${BB_STORAGE_VERSION}:break:${attemptId}`;
}
