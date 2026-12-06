"use client";

import {
  AlertTriangle,
  Loader2,
  LogOut,
  Pause,
  Play,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { BluebookBreakScreen } from "@/components/bluebook/BluebookBreakScreen";
import { BluebookExamView } from "@/components/bluebook/BluebookExamView";
import type { LocalAnswer } from "@/components/bluebook/bluebookTypes";
import { loadSavedIndex, saveIndex } from "@/components/bluebook/bluebookUtils";
import { frqPlainText } from "@/components/bluebook/richText";
import { Modal } from "@/components/Modal";
import { apiGet, apiPatch, apiPost } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import type { AttemptAnswer, AttemptState, Paper } from "@/lib/types";

function formatTime(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
    : `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export default function ExamAttemptPage() {
  const { t } = useLanguage();
  const params = useParams<{ paperId: string; attemptId: string }>();
  const router = useRouter();
  const { paperId, attemptId } = params;

  const [data, setData] = useState<AttemptState | null>(null);
  const [paper, setPaper] = useState<Paper | null>(null);
  const [answers, setAnswers] = useState<Record<string, LocalAnswer>>({});
  const [index, setIndex] = useState(0);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [frqDraft, setFrqDraft] = useState("");
  const [frqSaved, setFrqSaved] = useState(false);
  const [startingFrq, setStartingFrq] = useState(false);
  const [paused, setPaused] = useState(false);
  const [pauseOpen, setPauseOpen] = useState(false);
  const [pauseBusy, setPauseBusy] = useState(false);
  const [leavePausing, setLeavePausing] = useState(false);
  const [leavePauseError, setLeavePauseError] = useState<string | null>(null);
  const [confirmAbandon, setConfirmAbandon] = useState(false);
  const [submitConfirmOpen, setSubmitConfirmOpen] = useState(false);
  const submittedRef = useRef(false);
  const pausedRef = useRef(false);
  const examActiveRef = useRef(false);
  const leavePauseSentRef = useRef(false);
  const guardPushedRef = useRef(false);
  const previousExistsRef = useRef(false);
  const ignorePopRef = useRef(false);
  const pauseInFlightRef = useRef(false);
  const autoTriedRef = useRef(false);
  const deadlineRef = useRef<number | null>(null);
  const frqTimer = useRef<number | null>(null);

  function mergeState(state: AttemptState) {
    setConfirmAbandon(false);
    setData(state);
    const map: Record<string, LocalAnswer> = {};
    state.answers.forEach((a: AttemptAnswer) => {
      map[a.question_id] = {
        selected_label: a.selected_label,
        flagged: a.flagged,
        frq_text: a.frq_text || "",
      };
    });
    setAnswers(map);
    setIndex(
      loadSavedIndex(
        state.attempt.id,
        state.section.name,
        state.questions.length,
      ),
    );
    if (state.attempt.status !== "in_progress") submittedRef.current = true;
    if (state.section.status === "active") autoTriedRef.current = false;
    const isPaused = Boolean(state.paused ?? state.section.paused);
    pausedRef.current = isPaused;
    examActiveRef.current =
      state.attempt.status === "in_progress" &&
      state.section.status === "active" &&
      !isPaused;
    setPaused(isPaused);
    if (isPaused) {
      deadlineRef.current = null;
      setRemaining(state.remaining_ms);
      setPauseOpen(true);
    } else {
      setPauseOpen(false);
      if (state.remaining_ms !== null) {
        deadlineRef.current = Date.now() + state.remaining_ms;
        setRemaining(state.remaining_ms);
      } else {
        deadlineRef.current = null;
        setRemaining(null);
      }
    }
  }

  useEffect(() => {
    if (!data) return;
    saveIndex(attemptId, data.section.name, index);
  }, [attemptId, data, index]);

  useEffect(() => {
    let alive = true;
    Promise.all([
      apiGet<AttemptState>(`/attempts/${attemptId}`),
      apiGet<Paper>(`/papers/${paperId}`),
    ])
      .then(([state, p]) => {
        if (!alive) return;
        setPaper(p);
        mergeState(state);
      })
      .catch((e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attemptId, paperId]);

  useEffect(() => {
    examActiveRef.current = Boolean(
      data &&
        data.attempt.status === "in_progress" &&
        data.section.status === "active" &&
        !pausedRef.current,
    );
  }, [data, paused]);

  const pushExamGuard = useCallback(() => {
    if (guardPushedRef.current) return;
    window.history.pushState(
      { ...(window.history.state || {}), __examGuard: attemptId },
      "",
      window.location.href,
    );
    guardPushedRef.current = true;
  }, [attemptId]);

  useEffect(() => {
    if (!data || paused) return;
    if (data.attempt.status !== "in_progress" || data.section.status !== "active") {
      return;
    }
    if (guardPushedRef.current) return;
    previousExistsRef.current = window.history.length > 1;
    pushExamGuard();
  }, [data, paused, pushExamGuard]);

  const leaveExam = useCallback(
    (path: string) => {
      const navigate = () => router.replace(path);
      if (!guardPushedRef.current) {
        navigate();
        return;
      }
      guardPushedRef.current = false;
      let done = false;
      function finish() {
        if (done) return;
        done = true;
        window.removeEventListener("popstate", onPop);
        navigate();
      }
      function onPop() {
        finish();
      }
      window.addEventListener("popstate", onPop);
      window.history.back();
      window.setTimeout(finish, 180);
    },
    [router],
  );

  const pauseForLeave = useCallback(async () => {
    if (pauseInFlightRef.current) {
      pushExamGuard();
      return;
    }
    if (!examActiveRef.current || pausedRef.current || submittedRef.current) return;
    pauseInFlightRef.current = true;
    setLeavePauseError(null);
    setLeavePausing(true);
    const loadingStartedAt = Date.now();
    const waitForLoading = async () => {
      const left = 1500 - (Date.now() - loadingStartedAt);
      if (left > 0) {
        await new Promise((resolve) => window.setTimeout(resolve, left));
      }
    };
    // Replace the popped guard with a new one while the request is in flight,
    // so repeated back presses cannot leave before the pause is acknowledged.
    pushExamGuard();
    try {
      const state = await apiPost<AttemptState>(`/attempts/${attemptId}/pause`, {});
      pausedRef.current = true;
      examActiveRef.current = false;
      setPaused(true);
      setRemaining(state.remaining_ms);
      await waitForLoading();
      if (previousExistsRef.current) {
        // Current stack: previous page, exam, guard. Remove the guard and the
        // duplicate exam entry, landing on the previous page.
        guardPushedRef.current = false;
        ignorePopRef.current = true;
        window.history.go(-2);
        window.setTimeout(() => {
          setLeavePausing(false);
          setPauseOpen(true);
        }, 1500);
      } else {
        // No previous page to return to: pop the guard and show the pause menu.
        guardPushedRef.current = false;
        ignorePopRef.current = true;
        window.history.back();
        setLeavePausing(false);
        setPauseOpen(true);
      }
    } catch (e) {
      await waitForLoading();
      setLeavePausing(false);
      setLeavePauseError(
        e instanceof Error ? e.message : t("暂停考试失败，请重试。"),
      );
      pushExamGuard();
    } finally {
      pauseInFlightRef.current = false;
    }
  }, [attemptId, pushExamGuard]);

  useEffect(() => {
    function onPopState() {
      if (ignorePopRef.current) {
        ignorePopRef.current = false;
        return;
      }
      const hadGuard = guardPushedRef.current;
      if (!hadGuard) return;
      guardPushedRef.current = false;
      if (pauseInFlightRef.current) {
        pushExamGuard();
        return;
      }
      if (pausedRef.current || submittedRef.current || !examActiveRef.current) {
        if (previousExistsRef.current) {
          ignorePopRef.current = true;
          window.history.back();
        } else if (pausedRef.current) {
          setPauseOpen(true);
        }
        return;
      }
      void pauseForLeave();
    }

    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [pauseForLeave, pushExamGuard]);

  useEffect(() => {
    function sendPauseOnLeave() {
      if (
        !examActiveRef.current ||
        pausedRef.current ||
        submittedRef.current ||
        leavePauseSentRef.current
      ) {
        return;
      }
      leavePauseSentRef.current = true;
      const path = `/api/v1/attempts/${encodeURIComponent(attemptId)}/pause`;
      let queued = false;
      try {
        const body = new Blob(["{}"], { type: "application/json" });
        queued = navigator.sendBeacon(path, body);
      } catch {
        queued = false;
      }
      if (!queued) {
        void fetch(path, {
          method: "POST",
          credentials: "include",
          keepalive: true,
        }).catch(() => undefined);
      }
    }

    function onPageShow(event: PageTransitionEvent) {
      // Returning through the browser back/forward cache must re-read the
      // server state so an auto-paused exam opens the paused menu.
      if (event.persisted) window.location.reload();
    }

    // Fallback for full document unloads (refresh/close) that do not go
    // through the guarded popstate path. The normal back path uses the
    // loading overlay and waits for the pause response.
    window.addEventListener("pagehide", sendPauseOnLeave);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.removeEventListener("pagehide", sendPauseOnLeave);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [attemptId]);

  useEffect(() => {
    if (deadlineRef.current === null || pausedRef.current) return;
    const tick = () => {
      if (pausedRef.current) return;
      const left = Math.max(0, (deadlineRef.current || 0) - Date.now());
      setRemaining(left);
      if (left <= 0 && !submittedRef.current && !autoTriedRef.current) {
        autoTriedRef.current = true;
        void submitSection(true);
      }
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.section.name, data?.section.status, data?.section.expires_at, paused]);

  const current = data?.questions[index];
  const currentId = current?.question_id;
  const sectionName = data?.attempt.current_section || "mcq";
  const isFrq = sectionName === "frq";

  useEffect(() => {
    if (!currentId) return;
    setFrqDraft(answers[currentId]?.frq_text || "");
    setFrqSaved(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentId]);

  function flushFrqDraft() {
    if (!isFrq || !current) return;
    if (frqTimer.current) window.clearTimeout(frqTimer.current);
    const questionId = current.question_id;
    setAnswers((prev) => ({
      ...prev,
      [questionId]: {
        ...(prev[questionId] || {
          selected_label: null,
          flagged: false,
          frq_text: "",
        }),
        frq_text: frqDraft,
      },
    }));
    void saveFrqText(frqDraft);
  }

  function prepareIndex(next: number) {
    if (!data) return;
    const clamped = Math.max(0, Math.min(data.questions.length - 1, next));
    if (isFrq && clamped !== index) {
      const nextQuestion = data.questions[clamped];
      setFrqDraft(
        answers[nextQuestion?.question_id]?.frq_text || "",
      );
      setFrqSaved(false);
    }
    setIndex(clamped);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function go(delta: number) {
    if (!data || pausedRef.current) return;
    flushFrqDraft();
    prepareIndex(index + delta);
  }

  function jumpTo(next: number) {
    if (!data || pausedRef.current) return;
    flushFrqDraft();
    prepareIndex(next);
  }

  async function select(label: string) {
    if (!current || isFrq || submittedRef.current || pausedRef.current) return;
    if (savingId) return;
    const before = answers[current.question_id] || {
      selected_label: null,
      flagged: false,
      frq_text: "",
    };
    setAnswers((prev) => ({
      ...prev,
      [current.question_id]: { ...before, selected_label: label },
    }));
    setSavingId(current.question_id);
    try {
      await apiPatch(`/attempts/${attemptId}/answers`, {
        answers: [{ question_id: current.question_id, selected_label: label }],
      });
    } catch (e) {
      setAnswers((prev) => ({ ...prev, [current.question_id]: before }));
      setError(e instanceof Error ? e.message : "Failed to save answer");
    } finally {
      setSavingId(null);
    }
  }

  async function saveFrqText(text: string) {
    if (!current || submittedRef.current) return;
    try {
      await apiPatch(`/attempts/${attemptId}/answers`, {
        answers: [{ question_id: current.question_id, frq_text: text }],
      });
      setAnswers((prev) => ({
        ...prev,
        [current.question_id]: {
          ...(prev[current.question_id] || { selected_label: null, flagged: false, frq_text: "" }),
          frq_text: text,
        },
      }));
      setFrqSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save response");
    }
  }

  function onFrqChange(text: string) {
    if (pausedRef.current) return;
    setFrqDraft(text);
    setFrqSaved(false);
    if (frqTimer.current) window.clearTimeout(frqTimer.current);
    frqTimer.current = window.setTimeout(() => {
      void saveFrqText(text);
    }, 800);
  }

  async function toggleFlag(questionId: string) {
    if (submittedRef.current || pausedRef.current) return;
    const before = answers[questionId] || {
      selected_label: null,
      flagged: false,
      frq_text: "",
    };
    const next = { ...before, flagged: !before.flagged };
    setAnswers((prev) => ({ ...prev, [questionId]: next }));
    try {
      await apiPatch(`/attempts/${attemptId}/answers`, {
        answers: [{ question_id: questionId, flagged: next.flagged }],
      });
    } catch (e) {
      setAnswers((prev) => ({ ...prev, [questionId]: before }));
      setError(e instanceof Error ? e.message : "Failed to update mark");
    }
  }

  async function pauseExam() {
    if (submittedRef.current || pauseBusy || savingId) return;
    if (pausedRef.current) {
      setPauseOpen(true);
      return;
    }
    setPauseBusy(true);
    setError(null);
    try {
      if (isFrq && current) {
        if (frqTimer.current) window.clearTimeout(frqTimer.current);
        await saveFrqText(frqDraft);
      }
      const state = await apiPost<AttemptState>(`/attempts/${attemptId}/pause`, {});
      mergeState(state);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to pause exam");
    } finally {
      setPauseBusy(false);
    }
  }

  async function resumeExam() {
    if (pauseBusy) return;
    setPauseBusy(true);
    setError(null);
    try {
      const state = await apiPost<AttemptState>(`/attempts/${attemptId}/resume`, {});
      mergeState(state);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to resume exam");
    } finally {
      setPauseBusy(false);
    }
  }

  async function saveForLater() {
    if (pauseBusy) return;
    setPauseBusy(true);
    setError(null);
    try {
      if (!pausedRef.current) {
        if (isFrq && current) {
          if (frqTimer.current) window.clearTimeout(frqTimer.current);
          await saveFrqText(frqDraft);
        }
        await apiPost<AttemptState>(`/attempts/${attemptId}/pause`, {});
        pausedRef.current = true;
      }
      leaveExam(`/exams/${paperId}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save exam for later");
      setPauseBusy(false);
    }
  }

  async function abandonExam() {
    if (pauseBusy) return;
    setPauseBusy(true);
    setError(null);
    try {
      await apiPost(`/attempts/${attemptId}/abandon`);
      submittedRef.current = true;
      leaveExam(`/exams/${paperId}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to abandon exam");
      setPauseBusy(false);
    }
  }

  async function startFrq() {
    setStartingFrq(true);
    setError(null);
    try {
      const state = await apiPost<AttemptState>(`/attempts/${attemptId}/sections/frq/start`, {});
      mergeState(state);
      setIndex(0);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to start Section II");
    } finally {
      setStartingFrq(false);
    }
  }

  async function submitSection(auto = false, confirmed = false) {
    if (!data || submitting || submittedRef.current || pausedRef.current) return;
    if (!auto && savingId) return;
    if (!auto && !confirmed) {
      setError(null);
      setSubmitConfirmOpen(true);
      return;
    }
    const section = data.section.name;
    setSubmitConfirmOpen(false);
    setSubmitting(true);
    setError(null);
    try {
      if (section === "frq" && current) {
        if (frqTimer.current) window.clearTimeout(frqTimer.current);
        await saveFrqText(frqDraft);
      }
      const res = await apiPost<{
        next_section?: string;
        status: string;
      }>(`/attempts/${attemptId}/sections/${section}/submit`, {});
      if (res.next_section === "frq") {
        const state = await apiGet<AttemptState>(`/attempts/${attemptId}`);
        mergeState(state);
        setIndex(0);
        setSubmitConfirmOpen(false);
        setSubmitting(false);
        return;
      }
      submittedRef.current = true;
      leaveExam(`/exams/${paperId}/attempt/${attemptId}/review`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to submit exam");
      submittedRef.current = false;
      autoTriedRef.current = false;
      setSubmitting(false);
    }
  }

  if (error && !data) {
    return (
      <div className="exam-wrap">
        <div className="feedback feedback-bad">{error}</div>
        <Link href={`/exams/${paperId}`} className="btn">
          Back to Paper
        </Link>
      </div>
    );
  }

  if (!data || !paper) {
    return (
      <div className="exam-wrap">
        <div className="skeleton h-96 w-full" />
      </div>
    );
  }

  const isSubmitted = ["submitted", "awaiting_self_grade", "graded", "abandoned"].includes(
    data.attempt.status,
  );
  const answeredCount = data.questions.filter((q) => {
    const a = answers[q.question_id];
    if (!isFrq) return Boolean(a?.selected_label);
    const text =
      q.question_id === current?.question_id ? frqDraft : a?.frq_text || "";
    return Boolean(frqPlainText(text).trim());
  }).length;

  // Transition page between MCQ and FRQ in full mode.
  if (isFrq && data.can_start && !isSubmitted) {
    return (
      <BluebookBreakScreen
        attemptId={attemptId}
        paper={paper}
        starting={startingFrq}
        error={error}
        onStart={startFrq}
      />
    );
  }

  if (isSubmitted) {
    return (
      <div className="exam-wrap" style={{ paddingTop: 40 }}>
        <div className="card card-pad">
          <div className="font-semibold">Exam Submitted</div>
          <div className="text-[12px] muted mt-1">
            Your answers are saved. Review explanations and self-grade FRQ.
          </div>
          <Link
            href={`/exams/${paperId}/attempt/${attemptId}/review`}
            className="btn btn-primary btn-sm mt-3"
          >
            View Review
          </Link>
        </div>
      </div>
    );
  }

  if (!current) {
    return (
      <div className="exam-wrap">
        <div className="card empty">No questions in this section.</div>
      </div>
    );
  }

  return (
    <>
      <BluebookExamView
        attemptId={attemptId}
        data={data}
        paper={paper}
        index={index}
        answers={answers}
        remaining={remaining}
        paused={paused}
        submitting={submitting}
        savingId={savingId}
        error={error}
        isFrq={isFrq}
        frqDraft={frqDraft}
        frqSaved={frqSaved}
        submitConfirmOpen={submitConfirmOpen}
        onSelect={select}
        onToggleFlag={toggleFlag}
        onGo={go}
        onJump={jumpTo}
        onFrqChange={onFrqChange}
        onPause={() => {
          setError(null);
          void pauseExam();
        }}
        onRequestSubmit={() => submitSection(false)}
        onConfirmSubmit={() => void submitSection(false, true)}
        onCloseSubmitConfirm={() => {
          setSubmitConfirmOpen(false);
          setError(null);
        }}
      />

      {leavePausing && (
        <div className="exam-grading-overlay" role="status" aria-live="assertive">
          <div className="exam-grading-card">
            <Loader2 size={30} className="animate-spin text-[var(--primary)]" />
            <div className="exam-grading-title">{t("正在暂停考试…")}</div>
            <p className="exam-grading-copy">
              {t("正在保存考试状态并冻结计时，暂停成功后会返回上一页。")}
            </p>
          </div>
        </div>
      )}

      <Modal
        open={Boolean(leavePauseError)}
        onClose={() => setLeavePauseError(null)}
        title={t("暂停失败")}
        narrow
        dismissible={false}
      >
        <p className="text-[13px] muted leading-6">{leavePauseError}</p>
        <p className="mt-2 text-[11.5px] faint leading-5">
          {t(
            "暂停请求没有成功，考试仍在计时。请重试；只有暂停成功后才会返回上一页。",
          )}
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            className="btn"
            onClick={() => setLeavePauseError(null)}
          >
            {t("继续考试")}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              setLeavePauseError(null);
              void pauseForLeave();
            }}
          >
            <Loader2 size={14} className={leavePausing ? "animate-spin" : ""} />
            {t("重试暂停")}
          </button>
        </div>
      </Modal>

      <Modal
        open={pauseOpen}
        onClose={() => setPauseOpen(false)}
        title={confirmAbandon ? "Abandon Exam?" : "Exam Paused"}
        narrow
        dismissible={false}
      >
        {confirmAbandon ? (
          <div>
            <div className="flex flex-col items-center text-center">
              <div className="grid h-12 w-12 place-items-center rounded-full bg-[var(--danger-soft)] text-[var(--danger)]">
                <AlertTriangle size={22} />
              </div>
              <p className="mt-3 max-w-[300px] text-[13px] muted leading-6">
                Your saved answers will stay available in review, but this
                attempt cannot be resumed.
              </p>
            </div>

            <div className="mt-4 rounded-xl border border-[var(--line)] bg-[var(--surface-2)] p-3.5 text-[12px]">
              <div className="flex items-center justify-between gap-3">
                <span className="muted">Time remaining</span>
                <span className="font-mono font-semibold">
                  {remaining === null ? "—" : formatTime(remaining)}
                </span>
              </div>
              <div className="mt-2 flex items-center justify-between gap-3">
                <span className="muted">Answered</span>
                <span className="font-mono font-semibold">
                  {answeredCount} / {data.questions.length}
                </span>
              </div>
            </div>

            {error && <div className="feedback feedback-bad mt-3">{error}</div>}

            <div className="mt-4 grid grid-cols-2 gap-2">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setError(null);
                  setConfirmAbandon(false);
                }}
                disabled={pauseBusy}
              >
                Keep Exam
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={abandonExam}
                disabled={pauseBusy}
              >
                {pauseBusy ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : (
                  <XCircle size={16} />
                )}
                Abandon
              </button>
            </div>
          </div>
        ) : (
          <>
            <p className="text-[13px] muted leading-6">
              The timer is stopped at{" "}
              <span className="font-mono font-semibold text-[var(--ink)]">
                {remaining === null ? "—" : formatTime(remaining)}
              </span>
              . Your saved answers will be here when you return.
            </p>
            {error && <div className="feedback feedback-bad mt-3">{error}</div>}
            <div className="mt-4 flex flex-col gap-2">
              <button
                type="button"
                className="btn justify-start text-left"
                onClick={saveForLater}
                disabled={pauseBusy}
              >
                <LogOut size={16} />
                <span>Save for Later</span>
                <span className="ml-auto text-[10.5px] faint">
                  Exit and keep this time
                </span>
              </button>
              <button
                type="button"
                className="btn justify-start text-left text-[var(--danger)]"
                onClick={() => {
                  setError(null);
                  setConfirmAbandon(true);
                }}
                disabled={pauseBusy}
              >
                <XCircle size={16} />
                <span>Abandon Exam</span>
                <span className="ml-auto text-[10.5px] faint">
                  End this attempt
                </span>
              </button>
              <button
                type="button"
                className="btn btn-primary justify-start text-left"
                onClick={resumeExam}
                disabled={pauseBusy}
              >
                {pauseBusy ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : (
                  <Play size={16} />
                )}
                <span>Continue Exam</span>
                <span className="ml-auto text-[10.5px] opacity-75">
                  Resume the timer
                </span>
              </button>
            </div>
            <p className="mt-3 text-[10.5px] faint leading-5">
              This menu stays open while the exam is paused. You can close the
              tab and return later; the timer stays frozen. Choose Continue
              Exam to resume it. Using the browser back button pauses the exam
              first, then returns to the previous page.
            </p>
          </>
        )}
      </Modal>
    </>
  );
}
