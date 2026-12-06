"use client";

import { useEffect, useState, type RefObject } from "react";

import styles from "./bluebook.module.css";

const BAND_HEIGHT = 46;

export function BluebookLineReader({
  containerRef,
  enabled,
}: {
  containerRef: RefObject<HTMLDivElement | null>;
  enabled: boolean;
}) {
  const [y, setY] = useState<number | null>(null);

  useEffect(() => {
    if (!enabled) {
      setY(null);
      return;
    }
    const element = containerRef.current;
    if (!element) return;
    function onMove(event: MouseEvent) {
      const rect = element?.getBoundingClientRect();
      if (!rect) return;
      const next = event.clientY - rect.top;
      if (next < 0 || next > rect.height) {
        setY(null);
        return;
      }
      setY(next);
    }
    window.addEventListener("mousemove", onMove);
    return () => window.removeEventListener("mousemove", onMove);
  }, [containerRef, enabled]);

  if (!enabled || y === null) return null;

  const top = Math.max(0, y - BAND_HEIGHT / 2);
  const bottom = Math.max(0, y + BAND_HEIGHT / 2);

  return (
    <>
      <div
        className={styles.lineReaderShade}
        style={{ top: 0, height: top }}
        aria-hidden="true"
      />
      <div
        className={styles.lineReaderShade}
        style={{ top: bottom, bottom: 0 }}
        aria-hidden="true"
      />
    </>
  );
}
