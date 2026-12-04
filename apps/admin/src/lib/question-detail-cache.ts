import { apiGet } from "./api";
import type { QuestionDetail } from "./types";

const detailCache = new Map<string, QuestionDetail>();
const inflight = new Map<string, Promise<QuestionDetail>>();

function key(questionId: string, subjectId: string) {
  return `${subjectId}:${questionId}`;
}

export function getCachedQuestion(
  questionId: string,
  subjectId: string,
): QuestionDetail | null {
  return detailCache.get(key(questionId, subjectId)) || null;
}

export function setCachedQuestion(
  question: QuestionDetail,
  subjectId: string,
): void {
  detailCache.set(key(question.question_id, subjectId), question);
}

export function invalidateCachedQuestion(
  questionId: string,
  subjectId: string,
): void {
  detailCache.delete(key(questionId, subjectId));
}

export function loadQuestion(
  questionId: string,
  subjectId: string,
): Promise<QuestionDetail> {
  const cacheKey = key(questionId, subjectId);
  const cached = detailCache.get(cacheKey);
  if (cached) return Promise.resolve(cached);
  const pending = inflight.get(cacheKey);
  if (pending) return pending;

  const request = apiGet<QuestionDetail>(
    `/content/questions/${encodeURIComponent(questionId)}?subject=${encodeURIComponent(subjectId)}`,
  )
    .then((question) => {
      detailCache.set(cacheKey, question);
      return question;
    })
    .finally(() => {
      inflight.delete(cacheKey);
    });
  inflight.set(cacheKey, request);
  return request;
}

export function prefetchQuestion(questionId: string, subjectId: string): void {
  void loadQuestion(questionId, subjectId).catch(() => {
    // Prefetch failures should not affect the current page.
  });
}
