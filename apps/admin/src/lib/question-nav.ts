export type QuestionsOrigin = {
  from: "questions";
  subjectId: string;
  source: string;
  unit: string;
  topic: string;
  section: string;
  hasVisual: string;
  q: string;
  offset: number;
};

export type PaperOrigin = {
  from: "paper";
  subjectId: string;
  paperId: string;
  paperSection: string;
};

export type QuestionOrigin = QuestionsOrigin | PaperOrigin;

const NAV_CACHE_PREFIX = "ap-admin-question-nav:";

export function originParams(origin: QuestionOrigin): URLSearchParams {
  const params = new URLSearchParams();
  params.set("subject", origin.subjectId);
  params.set("from", origin.from);
  if (origin.from === "questions") {
    params.set("source", origin.source);
    if (origin.unit) params.set("unit", origin.unit);
    if (origin.topic) params.set("topic", origin.topic);
    if (origin.section !== "all") params.set("section", origin.section);
    if (origin.hasVisual !== "all") params.set("has_visual", origin.hasVisual);
    if (origin.q) params.set("q", origin.q);
    if (origin.offset > 0) params.set("offset", String(origin.offset));
  } else {
    params.set("paper_id", origin.paperId);
    if (origin.paperSection !== "all") {
      params.set("paper_section", origin.paperSection);
    }
  }
  return params;
}

export function buildQuestionDetailHref(
  questionId: string,
  origin: QuestionOrigin,
): string {
  return `/content/questions/${encodeURIComponent(questionId)}?${originParams(origin).toString()}`;
}

export function buildReturnHref(origin: QuestionOrigin): string {
  if (origin.from === "questions") {
    const params = originParams(origin);
    params.delete("from");
    return `/content/questions?${params.toString()}`;
  }
  const params = new URLSearchParams();
  if (origin.paperSection !== "all") params.set("section", origin.paperSection);
  const query = params.toString();
  return `/content/papers/${encodeURIComponent(origin.paperId)}${query ? `?${query}` : ""}`;
}

export function buildPaperListHref(paperId: string, section: string): string {
  const params = new URLSearchParams();
  if (section !== "all") params.set("section", section);
  const query = params.toString();
  return `/content/papers/${encodeURIComponent(paperId)}${query ? `?${query}` : ""}`;
}

export function navCacheKey(origin: QuestionOrigin): string {
  const params = originParams(origin);
  params.delete("offset");
  return `${origin.from}:${params.toString()}`;
}

export function readCachedQuestionIds(origin: QuestionOrigin): string[] | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(
      `${NAV_CACHE_PREFIX}${navCacheKey(origin)}`,
    );
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.every((id) => typeof id === "string")
      ? parsed
      : null;
  } catch {
    return null;
  }
}

export function writeCachedQuestionIds(
  origin: QuestionOrigin,
  ids: string[],
): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(
      `${NAV_CACHE_PREFIX}${navCacheKey(origin)}`,
      JSON.stringify(ids),
    );
  } catch {
    // Navigation still works without the cache.
  }
}

export function parseQuestionOrigin(
  search: string,
  subjectFallback: string,
): QuestionOrigin | null {
  const params = new URLSearchParams(search);
  const from = params.get("from");
  const subjectId = params.get("subject") || subjectFallback;
  if (from === "questions") {
    const hasVisual = params.get("has_visual") || "all";
    return {
      from: "questions",
      subjectId,
      source: params.get("source") || "all",
      unit: params.get("unit") || "",
      topic: params.get("topic") || "",
      section: params.get("section") || "all",
      hasVisual: ["all", "yes", "no"].includes(hasVisual) ? hasVisual : "all",
      q: params.get("q") || "",
      offset: Math.max(0, Number(params.get("offset") || 0) || 0),
    };
  }
  if (from === "paper") {
    const paperId = params.get("paper_id");
    if (!paperId) return null;
    return {
      from: "paper",
      subjectId,
      paperId,
      paperSection: params.get("paper_section") || "all",
    };
  }
  return null;
}

export function questionsIdsPath(origin: QuestionsOrigin): string {
  const params = new URLSearchParams({
    subject: origin.subjectId,
    source: origin.source,
    max: "5000",
  });
  if (origin.unit) params.set("unit", origin.unit);
  if (origin.topic) params.set("topic", origin.topic);
  if (origin.section !== "all") params.set("section", origin.section);
  if (origin.hasVisual !== "all") params.set("has_visual", origin.hasVisual);
  if (origin.q) params.set("q", origin.q);
  return `/content/questions/ids?${params.toString()}`;
}

const SCROLL_CACHE_PREFIX = "ap-admin-return-scroll:";

export function rememberAdminScroll(returnHref: string): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(
      `${SCROLL_CACHE_PREFIX}${returnHref}`,
      String(window.scrollY),
    );
  } catch {
    // Scroll restoration is best-effort.
  }
}

export function restoreAdminScroll(returnHref: string): void {
  if (typeof window === "undefined") return;
  try {
    const raw = window.sessionStorage.getItem(
      `${SCROLL_CACHE_PREFIX}${returnHref}`,
    );
    if (!raw) return;
    window.sessionStorage.removeItem(`${SCROLL_CACHE_PREFIX}${returnHref}`);
    const top = Math.max(0, Number(raw) || 0);
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        window.scrollTo({ top, behavior: "auto" });
      });
    });
  } catch {
    // Scroll restoration is best-effort.
  }
}
