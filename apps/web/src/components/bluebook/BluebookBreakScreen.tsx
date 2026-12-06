"use client";

import { Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { Paper } from "@/lib/types";

import styles from "./bluebook.module.css";
import { breakStorageKey } from "./bluebookTypes";
import { clearStorage, formatTime, readJson, writeJson } from "./bluebookUtils";

const BREAK_MS = 10 * 60_000;

export function BluebookBreakScreen({
  attemptId,
  paper,
  starting,
  error,
  onStart,
}: {
  attemptId: string;
  paper: Paper;
  starting: boolean;
  error: string | null;
  onStart: () => void;
}) {
  const [endAt, setEndAt] = useState<number | null>(null);
  const [remaining, setRemaining] = useState(BREAK_MS);
  const endAtRef = useRef<number | null>(null);

  useEffect(() => {
    const key = breakStorageKey(attemptId);
    const stored = readJson<unknown>(key, null);
    const now = Date.now();
    const next =
      typeof stored === "number" && Number.isFinite(stored)
        ? stored
        : now + BREAK_MS;
    if (next !== stored) writeJson(key, next);
    endAtRef.current = next;
    setEndAt(next);
    setRemaining(Math.max(0, next - now));
  }, [attemptId]);

  useEffect(() => {
    if (endAt === null) return;
    const tick = () => {
      const left = Math.max(0, (endAtRef.current || 0) - Date.now());
      setRemaining(left);
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [endAt]);

  const canResume = remaining <= 0;
  const sectionLabel = "Section II: Free Response";

  function start() {
    clearStorage(breakStorageKey(attemptId));
    onStart();
  }

  return (
    <div className={styles.root}>
      <header className={styles.topBar}>
        <div className={styles.topLeft}>
          <span className={styles.sectionTitle}>{sectionLabel}</span>
        </div>
      </header>
      <main className={styles.main}>
        <div className={styles.single} style={{ padding: "56px 24px" }}>
          <div className={styles.breakCard}>
            <div className={styles.introEyebrow}>Section I Complete</div>
            <h1 className={styles.breakTitle}>Take a Break</h1>
            <p className={styles.breakNote}>Do Not Close Your Device</p>
            <div className={styles.breakCountdown}>
              {formatTime(remaining)}
            </div>
            <p className={styles.breakSub}>
              The break ends automatically. You can begin Section II when the
              countdown reaches zero.
            </p>
            <p className={styles.breakSub} style={{ marginTop: 10 }}>
              Next: {paper.frq_count} free-response{" "}
              {paper.frq_count === 1 ? "question" : "questions"} in{" "}
              {paper.frq_minutes} minutes.
            </p>
            {error && (
              <div className={styles.errorBanner} style={{ marginTop: 20 }}>
                {error}
              </div>
            )}
            <div className={styles.breakFooter}>
              <button
                type="button"
                className={styles.primaryButton}
                onClick={start}
                disabled={!canResume || starting}
              >
                {starting ? (
                  <>
                    <Loader2
                      size={15}
                      className="animate-spin"
                      style={{ verticalAlign: "-3px", marginRight: 6 }}
                    />
                    Starting…
                  </>
                ) : (
                  "Resume Testing Now"
                )}
              </button>
              <button
                type="button"
                className={styles.textButton}
                onClick={start}
                disabled={starting}
              >
                Skip break (practice)
              </button>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
