"use client";

import {
  Battery,
  Check,
  Highlighter,
  Loader2,
  MoreHorizontal,
  Pause,
} from "lucide-react";
import { useEffect, useState } from "react";

import styles from "./bluebook.module.css";
import { formatTime } from "./bluebookUtils";

type BatteryLike = {
  level: number;
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener: (type: string, listener: () => void) => void;
};

export type SaveState = "idle" | "saving" | "saved" | "error";

export function BluebookTopBar({
  sectionLabel,
  remaining,
  timerHidden,
  onToggleTimer,
  onDirections,
  onAnnotate,
  onOpenMore,
  onPause,
  moreOpen,
  annotateActive,
  sectionActive,
  paused,
  saveState,
}: {
  sectionLabel: string;
  remaining: number | null;
  timerHidden: boolean;
  onToggleTimer: () => void;
  onDirections: () => void;
  onAnnotate: () => void;
  onOpenMore: () => void;
  onPause: () => void;
  moreOpen: boolean;
  annotateActive: boolean;
  sectionActive: boolean;
  paused: boolean;
  saveState: SaveState;
}) {
  const [battery, setBattery] = useState<number | null>(null);

  useEffect(() => {
    const nav = navigator as Navigator & {
      getBattery?: () => Promise<BatteryLike>;
    };
    if (typeof nav.getBattery !== "function") return;
    let alive = true;
    let batteryManager: BatteryLike | null = null;
    const update = () => {
      if (alive && batteryManager) {
        setBattery(Math.round(batteryManager.level * 100));
      }
    };
    nav
      .getBattery()
      .then((manager) => {
        if (!alive) return;
        batteryManager = manager;
        update();
        manager.addEventListener("levelchange", update);
        manager.addEventListener("chargingchange", update);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      if (batteryManager) {
        batteryManager.removeEventListener("levelchange", update);
        batteryManager.removeEventListener("chargingchange", update);
      }
    };
  }, []);

  const timerVisible =
    remaining !== null && (!timerHidden || remaining <= 5 * 60_000);
  const timerClass =
    remaining !== null && remaining <= 60_000
      ? styles.timerDanger
      : remaining !== null && remaining <= 5 * 60_000
        ? styles.timerWarn
        : "";
  const canHide = remaining === null || remaining > 5 * 60_000;

  return (
    <header className={styles.topBar}>
      <div className={styles.topLeft}>
        <span className={styles.sectionTitle}>{sectionLabel}</span>
        <button
          type="button"
          className={styles.toolButton}
          onClick={onDirections}
          aria-haspopup="dialog"
        >
          Directions
        </button>
      </div>

      <div className={styles.topRight}>
        {saveState === "saving" && (
          <span className={styles.saveStatus} aria-live="polite">
            <Loader2 size={13} className="animate-spin" /> Saving…
          </span>
        )}
        {saveState === "saved" && (
          <span className={styles.saveStatus} aria-live="polite">
            <Check size={13} /> Saved
          </span>
        )}
        {saveState === "error" && (
          <span className={`${styles.saveStatus} ${styles.saveError}`}>
            Save failed
          </span>
        )}
        {battery !== null && (
          <span className={styles.battery} title="Device battery">
            <Battery size={14} /> {battery}%
          </span>
        )}
        {remaining !== null && (
          <span className={styles.timerGroup}>
            {timerVisible ? (
              <>
                <span
                  className={`${styles.timer} ${timerClass}`}
                  role="timer"
                  aria-label={`${formatTime(remaining)} remaining`}
                >
                  {formatTime(remaining)}
                </span>
                <button
                  type="button"
                  className={styles.hideButton}
                  onClick={onToggleTimer}
                  disabled={!canHide}
                  title={canHide ? "Hide timer" : "Timer stays visible in the last 5 minutes"}
                >
                  Hide
                </button>
              </>
            ) : (
              <button
                type="button"
                className={styles.hideButton}
                onClick={onToggleTimer}
              >
                Show
              </button>
            )}
          </span>
        )}
        <button
          type="button"
          className={`${styles.toolButton} ${annotateActive ? styles.iconButtonActive : ""}`}
          onMouseDown={(event) => event.preventDefault()}
          onClick={onAnnotate}
          aria-pressed={annotateActive}
          aria-label="Annotate selected text"
          title="Annotate"
        >
          <Highlighter size={16} />
          <span>Annotate</span>
        </button>
        <button
          type="button"
          className={`${styles.iconButton} ${moreOpen ? styles.iconButtonActive : ""}`}
          onClick={onOpenMore}
          aria-haspopup="menu"
          aria-expanded={moreOpen}
          aria-label="More options"
          title="More"
        >
          <MoreHorizontal size={18} />
        </button>
        {sectionActive && (
          <button
            type="button"
            className={styles.iconButton}
            onClick={onPause}
            aria-label={paused ? "Paused" : "Pause exam"}
            title={paused ? "Paused" : "Pause exam"}
            disabled={paused}
          >
            <Pause size={16} />
          </button>
        )}
      </div>
    </header>
  );
}
