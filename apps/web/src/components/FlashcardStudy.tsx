"use client";

import {
  Check,
  Loader2,
  RotateCcw,
  Sparkles,
  Star,
  Volume2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { apiGet, apiPost } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import type { Flashcard, FlashcardDeck, FlashcardNext } from "@/lib/types";

const BATCH_SIZE = 12;
const RECENT_WINDOW = 13;
const AGAIN_DELAY_CARDS = 13;
const AGAIN_MAX_PER_DAY = 3;
const CONSOLIDATION_DELAY_CARDS = 20;

const UNIT_LABEL: Record<string, string> = {
  "0": "Research Methods",
  "1": "Unit 1",
  "2": "Unit 2",
  "3": "Unit 3",
  "4": "Unit 4",
  "5": "Unit 5",
  EM: "Research Methods",
};

function StarRow({ count, weight }: { count: number; weight: number }) {
  return (
    <span
      className="flashcard-stars"
      aria-label={`Importance ${count} of 5 stars`}
      title={`Concept weight ${weight.toFixed(1)}`}
    >
      {Array.from({ length: 5 }, (_, index) => {
        const filled = index < count;
        return (
          <Star
            key={index}
            size={13}
            strokeWidth={1.6}
            className={filled ? "filled" : ""}
            fill={filled ? "currentColor" : "none"}
          />
        );
      })}
    </span>
  );
}

export function FlashcardStudy({
  unit = "",
  minStars = 0,
  limit = 20,
  compact = false,
  showStats = true,
  showAllLink = true,
  custom = false,
  preview = false,
  continuous = false,
}: {
  unit?: string;
  minStars?: number;
  limit?: number;
  compact?: boolean;
  showStats?: boolean;
  showAllLink?: boolean;
  custom?: boolean;
  preview?: boolean;
  continuous?: boolean;
}) {
  const { t } = useLanguage();
  const [deck, setDeck] = useState<FlashcardDeck | null>(null);
  const [queue, setQueue] = useState<FlashcardNext | null>(null);
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [known, setKnown] = useState(0);
  const [again, setAgain] = useState(0);
  const [loading, setLoading] = useState(true);
  const [fetchingBatch, setFetchingBatch] = useState(false);
  const [stage, setStage] = useState<"review" | "new">("review");
  const [rating, setRating] = useState<"known" | "again" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [speechSupported, setSpeechSupported] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const voicesRef = useRef<SpeechSynthesisVoice[]>([]);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const recentIdsRef = useRef<string[]>([]);
  const deckRef = useRef<FlashcardDeck | null>(null);
  const queueRef = useRef<FlashcardNext | null>(null);
  const prefetchingRef = useRef(false);
  const prefetchPromiseRef = useRef<Promise<void> | null>(null);
  const prefetchTokenRef = useRef<object | null>(null);
  const generationRef = useRef(0);
  const deferredRef = useRef<
    Array<{ card: Flashcard; remaining: number; kind: "again" | "consolidation" }>
  >([]);
  const deferredIdsRef = useRef<Set<string>>(new Set());
  const consolidationIdsRef = useRef<Set<string>>(new Set());
  const againCountsRef = useRef<Map<string, number>>(new Map());
  const newPackSizeRef = useRef(50);

  const load = useCallback(async (resetSession = true, silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    if (!silent) setDeck(null);
    setIndex(0);
    setFlipped(false);
    generationRef.current += 1;
    prefetchingRef.current = false;
    prefetchPromiseRef.current = null;
    prefetchTokenRef.current = null;
    if (resetSession) {
      setKnown(0);
      setAgain(0);
      recentIdsRef.current = [];
      deferredRef.current = [];
      deferredIdsRef.current = new Set();
      consolidationIdsRef.current = new Set();
      againCountsRef.current = new Map();
      newPackSizeRef.current = 50;
      setStage("review");
    }
    try {
      if (continuous && !preview) {
        const qs = new URLSearchParams({
          limit: String(BATCH_SIZE),
          mode: "review",
        });
        if (!custom) {
          if (unit) qs.set("unit_id", unit);
          if (minStars > 0) qs.set("min_stars", String(minStars));
        }
        if (recentIdsRef.current.length) {
          qs.set("exclude", recentIdsRef.current.join(","));
        }
        const endpoint = custom ? "/flashcards/custom/next" : "/flashcards/next";
        const data = await apiGet<FlashcardNext>(`${endpoint}?${qs.toString()}`);
        const rawCards = data.cards?.length
          ? data.cards
          : data.card
            ? [data.card]
            : [];
        const cards = rawCards.filter(
          (item) => !deferredIdsRef.current.has(item.concept_id),
        );
        const nextDeck: FlashcardDeck = {
          cards,
          stats: {
            total: data.total,
            due: data.due,
            new: data.new_remaining,
            reviewed: data.reviewed_today,
          },
          ahead: false,
        };
        queueRef.current = data;
        deckRef.current = nextDeck;
        setQueue(data);
        setDeck(nextDeck);
        recentIdsRef.current = [
          ...recentIdsRef.current,
          ...cards.map((item) => item.concept_id),
        ].slice(-RECENT_WINDOW);
      } else {
        const qs = new URLSearchParams({ limit: String(limit) });
        if (!custom && !preview) {
          if (unit) qs.set("unit_id", unit);
          if (minStars > 0) qs.set("min_stars", String(minStars));
        }
        const endpoint = custom
          ? "/flashcards/custom/deck"
          : preview
            ? "/flashcards/preview"
            : "/flashcards";
        const data = await apiGet<FlashcardDeck>(`${endpoint}?${qs.toString()}`);
        deckRef.current = data;
        queueRef.current = null;
        setDeck(data);
        setQueue(null);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : t("加载卡片失败"));
      deckRef.current = null;
      queueRef.current = null;
      setDeck(null);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [unit, minStars, limit, custom, preview, continuous, t]);

  useEffect(() => {
    void load(true);
  }, [load]);

  const card = deck?.cards[index];
  const canContinueLearning =
    (queue?.new_remaining ?? 0) + (queue?.fallback_remaining ?? 0) > 0;
  const done = Boolean(deck && index >= deck.cards.length);
  const overdueDays = card?.next_due_at
    ? Math.max(
        0,
        Math.floor(
          (Date.now() - new Date(card.next_due_at).getTime()) / 86_400_000,
        ),
      )
    : 0;
  const canSpeak = Boolean(card?.audio_url) || speechSupported;

  useEffect(() => {
    if (typeof window === "undefined") return;
    const supported =
      "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;
    setSpeechSupported(supported);
    if (!supported) return;

    const synth = window.speechSynthesis;
    const updateVoices = () => {
      voicesRef.current = synth.getVoices();
    };
    updateVoices();
    synth.addEventListener("voiceschanged", updateVoices);
    return () => {
      synth.removeEventListener("voiceschanged", updateVoices);
      synth.cancel();
    };
  }, []);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    if (speechSupported) window.speechSynthesis.cancel();
    setSpeaking(false);
    return () => {
      if (audioRef.current) audioRef.current.pause();
      if (speechSupported) window.speechSynthesis.cancel();
    };
  }, [card?.concept_id, speechSupported]);

  function speakWithBrowser() {
    if (!card || !speechSupported) return;
    const synth = window.speechSynthesis;
    synth.cancel();
    const utterance = new SpeechSynthesisUtterance(card.term);
    utterance.lang = "en-US";
    utterance.rate = 0.9;
    utterance.pitch = 1;
    const voices = voicesRef.current.length
      ? voicesRef.current
      : synth.getVoices();
    const englishVoice =
      voices.find((voice) => /^en[-_]us/i.test(voice.lang)) ||
      voices.find((voice) => /^en/i.test(voice.lang));
    if (englishVoice) utterance.voice = englishVoice;
    setSpeaking(true);
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    synth.speak(utterance);
  }

  function speakTerm() {
    if (!card) return;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    if (speechSupported) window.speechSynthesis.cancel();

    if (card.audio_url) {
      const audio = new Audio(card.audio_url);
      audioRef.current = audio;
      audio.onended = () => setSpeaking(false);
      audio.onerror = () => {
        setSpeaking(false);
        speakWithBrowser();
      };
      setSpeaking(true);
      void audio.play().catch(() => {
        setSpeaking(false);
        speakWithBrowser();
      });
      return;
    }
    speakWithBrowser();
  }

  function toggleFlip() {
    setFlipped((value) => !value);
  }

  async function prefetchMore(fromIndex = index) {
    if (!continuous || preview || stage !== "review") return;
    if (prefetchingRef.current) return prefetchPromiseRef.current;
    const currentQueue = queueRef.current;
    if (!currentQueue || currentQueue.caught_up) return;
    const generation = generationRef.current;
    const token = {};
    prefetchTokenRef.current = token;
    prefetchingRef.current = true;
    const promise = (async () => {
      try {
        const qs = new URLSearchParams({
          limit: String(BATCH_SIZE),
          mode: "review",
        });
        if (!custom) {
          if (unit) qs.set("unit_id", unit);
          if (minStars > 0) qs.set("min_stars", String(minStars));
        }
        if (recentIdsRef.current.length) {
          qs.set("exclude", recentIdsRef.current.join(","));
        }
        const endpoint = custom ? "/flashcards/custom/next" : "/flashcards/next";
        const data = await apiGet<FlashcardNext>(`${endpoint}?${qs.toString()}`);
        if (generation !== generationRef.current) return;
        const cards = data.cards?.length
          ? data.cards
          : data.card
            ? [data.card]
            : [];
        const currentDeck = deckRef.current;
        const existing = new Set(
          (currentDeck?.cards || [])
            .slice(fromIndex)
            .map((item) => item.concept_id),
        );
        deferredIdsRef.current.forEach((id) => existing.add(id));
        const fresh = cards.filter((item) => !existing.has(item.concept_id));
        recentIdsRef.current = [
          ...recentIdsRef.current,
          ...cards.map((item) => item.concept_id),
        ].slice(-RECENT_WINDOW);
        queueRef.current = data;
        setQueue(data);
        if (currentDeck && fresh.length) {
          const nextDeck: FlashcardDeck = {
            ...currentDeck,
            cards: [...currentDeck.cards, ...fresh],
            stats: {
              total: data.total,
              due: data.due,
              new: data.new_remaining,
              reviewed: data.reviewed_today,
            },
          };
          deckRef.current = nextDeck;
          setDeck(nextDeck);
        }
      } catch {
        // Keep the current batch; the exhaustion fallback will retry.
      } finally {
        if (prefetchTokenRef.current === token) {
          prefetchingRef.current = false;
          prefetchPromiseRef.current = null;
          prefetchTokenRef.current = null;
        }
      }
    })();
    prefetchPromiseRef.current = promise;
    return promise;
  }

  async function startNewPack() {
    if (!continuous || preview || fetchingBatch) return;
    const limit = newPackSizeRef.current;
    setFetchingBatch(true);
    setError(null);
    const generation = generationRef.current + 1;
    generationRef.current = generation;
    prefetchingRef.current = false;
    prefetchPromiseRef.current = null;
    prefetchTokenRef.current = null;
    deferredRef.current = [];
    deferredIdsRef.current = new Set();
    try {
      const qs = new URLSearchParams({
        limit: String(limit),
        mode: "new",
      });
      if (!custom) {
        if (unit) qs.set("unit_id", unit);
        if (minStars > 0) qs.set("min_stars", String(minStars));
      }
      if (recentIdsRef.current.length) {
        qs.set("exclude", recentIdsRef.current.join(","));
      }
      const endpoint = custom ? "/flashcards/custom/next" : "/flashcards/next";
      const data = await apiGet<FlashcardNext>(`${endpoint}?${qs.toString()}`);
      if (generation !== generationRef.current) return;
      const rawCards = data.cards?.length
        ? data.cards
        : data.card
          ? [data.card]
          : [];
      const cards = rawCards.filter(
        (item) => !deferredIdsRef.current.has(item.concept_id),
      );
      recentIdsRef.current = [
        ...recentIdsRef.current,
        ...cards.map((item) => item.concept_id),
      ].slice(-RECENT_WINDOW);
      const nextDeck: FlashcardDeck = {
        cards,
        stats: {
          total: data.total,
          due: data.due,
          new: data.new_remaining,
          reviewed: data.reviewed_today,
        },
        ahead: false,
      };
      queueRef.current = data;
      deckRef.current = nextDeck;
      setQueue(data);
      setDeck(nextDeck);
      setIndex(0);
      setFlipped(false);
      setKnown(0);
      setAgain(0);
      setStage("new");
      newPackSizeRef.current = 20;
    } catch (e) {
      setError(e instanceof Error ? e.message : t("加载卡片失败"));
    } finally {
      setFetchingBatch(false);
    }
  }

  async function rate(value: "known" | "again") {
    if (!card || rating) return;
    setRating(value);
    setError(null);
    try {
      if (!preview) {
        const endpoint = custom
          ? `/flashcards/custom/${card.concept_id}/review`
          : `/flashcards/${card.concept_id}/review`;
        await apiPost(endpoint, { rating: value });
      }
      if (value === "known") setKnown((current) => current + 1);
      else setAgain((current) => current + 1);
      setFlipped(false);

      if (continuous && !preview) {
        const dueDeferred: Flashcard[] = [];
        const waiting: Array<{
          card: Flashcard;
          remaining: number;
          kind: "again" | "consolidation";
        }> = [];
        for (const item of deferredRef.current) {
          item.remaining -= 1;
          if (item.remaining <= 0) dueDeferred.push(item.card);
          else waiting.push(item);
        }
        deferredRef.current = waiting;
        dueDeferred.forEach((item) =>
          deferredIdsRef.current.delete(item.concept_id),
        );

        let currentDeck = deckRef.current;
        if (dueDeferred.length && currentDeck) {
          const dueIds = new Set(dueDeferred.map((item) => item.concept_id));
          const cards = currentDeck.cards.filter(
            (item, position) =>
              position <= index || !dueIds.has(item.concept_id),
          );
          cards.splice(Math.min(index + 1, cards.length), 0, ...dueDeferred);
          const nextDeck: FlashcardDeck = { ...currentDeck, cards };
          deckRef.current = nextDeck;
          setDeck(nextDeck);
          currentDeck = nextDeck;
          recentIdsRef.current = [
            ...recentIdsRef.current,
            ...dueDeferred.map((item) => item.concept_id),
          ].slice(-RECENT_WINDOW);
        }

        const isConsolidation = consolidationIdsRef.current.has(
          card.concept_id,
        );
        if (value === "again") {
          const nextCount =
            (againCountsRef.current.get(card.concept_id) || 0) + 1;
          againCountsRef.current.set(card.concept_id, nextCount);
          if (nextCount <= AGAIN_MAX_PER_DAY) {
            deferredRef.current = deferredRef.current.filter(
              (item) => item.card.concept_id !== card.concept_id,
            );
            deferredRef.current.push({
              card,
              remaining: AGAIN_DELAY_CARDS,
              kind: "again",
            });
            deferredIdsRef.current.add(card.concept_id);
          }
        } else if (!isConsolidation && card.seen_count === 0) {
          deferredRef.current = deferredRef.current.filter(
            (item) => item.card.concept_id !== card.concept_id,
          );
          deferredRef.current.push({
            card,
            remaining: CONSOLIDATION_DELAY_CARDS,
            kind: "consolidation",
          });
          deferredIdsRef.current.add(card.concept_id);
          consolidationIdsRef.current.add(card.concept_id);
        }

        currentDeck = deckRef.current;
        if (
          currentDeck &&
          index + 1 >= currentDeck.cards.length &&
          deferredRef.current.length
        ) {
          const flushCards = deferredRef.current.map((item) => item.card);
          deferredRef.current = [];
          flushCards.forEach((item) =>
            deferredIdsRef.current.delete(item.concept_id),
          );
          const flushIds = new Set(flushCards.map((item) => item.concept_id));
          const cards = currentDeck.cards.filter(
            (item, position) =>
              position <= index || !flushIds.has(item.concept_id),
          );
          cards.push(...flushCards);
          const nextDeck: FlashcardDeck = { ...currentDeck, cards };
          deckRef.current = nextDeck;
          setDeck(nextDeck);
          currentDeck = nextDeck;
          recentIdsRef.current = [
            ...recentIdsRef.current,
            ...flushCards.map((item) => item.concept_id),
          ].slice(-RECENT_WINDOW);
        }

        if (
          currentDeck &&
          index + 1 >= currentDeck.cards.length &&
          prefetchPromiseRef.current
        ) {
          await prefetchPromiseRef.current;
          currentDeck = deckRef.current;
        }

        if (currentDeck && index + 1 < currentDeck.cards.length) {
          const nextIndex = index + 1;
          setIndex(nextIndex);
          if (
            stage === "review" &&
            nextIndex >= currentDeck.cards.length - 2
          ) {
            void prefetchMore(nextIndex);
          }
        }
      } else {
        setIndex((current) => current + 1);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : t("保存卡片进度失败"));
    } finally {
      setRating(null);
    }
  }

  if (loading || fetchingBatch) {
    return (
      <div
        className={
          preview
            ? "skeleton h-[320px] w-full"
            : compact
              ? "skeleton h-[330px] w-full"
              : "skeleton h-[430px] w-full"
        }
      />
    );
  }

  if (error && !deck) {
    return <div className="feedback feedback-bad text-[12.5px]">{error}</div>;
  }

  if (continuous && stage === "review" && done) {
    return (
      <div className="card card-pad text-center">
        <div className="eyebrow">{t("复习完成")}</div>
        <h2 className="h1 text-[26px] mt-2">{t("今日到期复习已完成")}</h2>
        <p className="muted text-[13px] mt-2">
          {t("今日已复习 {reviewed} 张 · 本次 {session} 张", {
            reviewed: queue?.reviewed_today ?? 0,
            session: known + again,
          })}
        </p>
        {canContinueLearning ? (
          <p className="muted text-[12.5px] mt-2">
            {t("剩余可学习 {n} 张", {
              n:
                (queue?.new_remaining ?? 0) +
                (queue?.fallback_remaining ?? 0),
            })}
          </p>
        ) : null}
        <div className="flex flex-wrap justify-center gap-2 mt-5">
          {canContinueLearning ? (
            <button
              className="btn btn-primary"
              onClick={() => void startNewPack()}
            >
              <Sparkles size={15} /> {t(queue?.new_remaining ? "学习新卡" : "继续学习")}
            </button>
          ) : (
            <span className="pill">{t("全部卡片已学完")}</span>
          )}
          {showAllLink && (
            <Link href="/cards" className="btn">
              {t("全部卡片")}
            </Link>
          )}
        </div>
        {queue?.next_due_at && (
          <p className="muted text-[12.5px] mt-2">
            {t("后续到期卡片会在到时间后重新进入队列。")}
          </p>
        )}
      </div>
    );
  }

  if (continuous && stage === "new" && done) {
    return (
      <div className="card card-pad text-center">
        <div className="eyebrow">{t("本组新卡完成")}</div>
        <h2 className="h1 text-[26px] mt-2">{t("本组新卡完成")}</h2>
        <p className="muted text-[13px] mt-2">
          {t("本次新卡 {n} 张", { n: known + again })}
        </p>
        <div className="flex flex-wrap justify-center gap-2 mt-5">
          {canContinueLearning ? (
            <button
              className="btn btn-primary"
              onClick={() => void startNewPack()}
            >
              <Sparkles size={15} /> {t("继续学习")}
            </button>
          ) : (
            <span className="pill">{t("全部卡片已学完")}</span>
          )}
          {showAllLink && (
            <Link href="/cards" className="btn">
              {t("全部卡片")}
            </Link>
          )}
        </div>
      </div>
    );
  }

  if (!deck || deck.cards.length === 0) {
    return (
      <div className="card empty">
        <Sparkles size={26} className="mx-auto mb-2 text-[var(--faint)]" />
        {custom ? t("还没有创建任何卡片。") : t("当前筛选范围没有卡片。")}
      </div>
    );
  }

  if (done) {
    return (
      <div className="card card-pad text-center">
        <div className="eyebrow">{t("本组完成")}</div>
        <h2 className="h1 text-[26px] mt-2">{t("本组完成")}</h2>
        <p className="muted text-[13px] mt-2">
          {t("认识了 {known} 张 · 还不熟 {again} 张。没记住的卡片会更早再次出现。", {
            known,
            again,
          })}
        </p>
        <div className="flex flex-wrap justify-center gap-2 mt-5">
          <button className="btn btn-primary" onClick={() => void load(true)}>
            <RotateCcw size={15} /> {t("新一组")}
          </button>
          {showAllLink && (
            <Link href="/cards" className="btn">
              {t("全部卡片")}
            </Link>
          )}
        </div>
      </div>
    );
  }

  if (!card) return null;

  return (
    <div>
      {error && <div className="feedback feedback-bad text-[12.5px] mb-3">{error}</div>}

      {showStats && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] muted mb-3">
          <span>
            {continuous && queue
              ? stage === "new"
                ? t("本组剩余 {n} 张 · 可继续 {m} 张", {
                    n: Math.max(0, deck.cards.length - index),
                    m:
                      (queue.new_remaining ?? 0) +
                      (queue.fallback_remaining ?? 0),
                  })
                : t("待复习 {due} · 可学新卡 {new} 张", {
                    due: queue.due,
                    new:
                      (queue.new_remaining ?? 0) +
                      (queue.fallback_remaining ?? 0),
                  })
              : t("本组 {n} 张 · 共 {total} 张", {
                  n: deck.cards.length,
                  total: deck.stats.total,
                })}
          </span>
          <span>
            {continuous && queue
              ? t("今日已复习 {reviewed} 张 · 本次 {session} 张", {
                  reviewed: queue.reviewed_today,
                  session: known + again,
                })
              : t("待复习 {due} · 新卡 {new} · 已复习 {reviewed}", {
                  due: deck.stats.due,
                  new: deck.stats.new,
                  reviewed: deck.stats.reviewed,
                })}
          </span>
        </div>
      )}

      {!preview && !continuous && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] muted mb-2">
            <span>
              {index + 1} / {deck.cards.length}
            </span>
            <div className="flex items-center gap-2">
              <span>
                {t("认识了 {known} 张 · 还不熟 {again} 张", { known, again })}
              </span>
            </div>
          </div>
          <div className="progress mb-4">
            <i style={{ width: `${(index / deck.cards.length) * 100}%` }} />
          </div>
        </>
      )}

      {deck.ahead && (
        <div className="feedback text-[12px] mb-3">
          You are caught up for today. Showing the earliest upcoming cards.
        </div>
      )}

      <div className="flashcard-wrap">
        <button
          type="button"
          className={[
            "flashcard",
            compact ? "flashcard-compact" : "",
            flipped ? "flipped" : "",
          ].join(" ")}
          onClick={toggleFlip}
          aria-label={flipped ? t("显示术语") : t("显示释义")}
        >
          <div className="flashcard-inner">
            <div className="flashcard-face flashcard-front">
              {overdueDays > 0 && (
                <span className="badge badge-confusable mb-2">
                  {overdueDays} days overdue
                </span>
              )}
              <div
                className="eyebrow flashcard-origin"
                title={
                  custom
                    ? t("我的卡片")
                    : `${UNIT_LABEL[card.ap_unit || ""] || "AP Psychology"}${
                        card.topic ? ` · ${card.topic}` : ""
                      }`
                }
              >
                {custom ? t("我的卡片") : UNIT_LABEL[card.ap_unit || ""] || "AP Psychology"}
                {!custom && card.topic ? ` · ${card.topic}` : ""}
              </div>
              <div className="flashcard-term" lang="en">
                {card.term}
              </div>
              {card.ipa && (
                <div
                  className="flashcard-ipa"
                  lang="en"
                  aria-label={t("音标 {ipa}", { ipa: card.ipa })}
                  title={t("IPA 音标")}
                >
                  /{card.ipa}/
                </div>
              )}
              <div className="flashcard-hint">{t("点击翻面")}</div>
            </div>
            <div className="flashcard-face flashcard-back">
              <div className="flashcard-back-inner">
                <div className="flashcard-def" lang="en">
                  {card.definition || card.quote}
                </div>
                {card.definition && card.quote && (
                  <div className="flashcard-quote" lang="en">
                    {card.quote}
                  </div>
                )}
              </div>
            </div>
          </div>
        </button>

        <div className="flashcard-top-tools">
          {canSpeak && (
            <button
              type="button"
              className="flashcard-speak"
              onClick={speakTerm}
              disabled={speaking}
              aria-label={t("朗读术语")}
              title={t("朗读术语")}
            >
              {speaking ? (
                <Loader2 size={13} className="animate-spin" />
              ) : (
                <Volume2 size={13} />
              )}
              {t("朗读")}
            </button>
          )}
          {!custom && !flipped && <StarRow count={card.stars} weight={card.weight} />}
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3">
        <button
          className="btn"
          onClick={() => rate("again")}
          disabled={rating !== null}
        >
          {rating === "again" ? (
            <Loader2 size={15} className="animate-spin" />
          ) : (
            <X size={15} />
          )}
          Review Later
        </button>
        <button
          className="btn btn-primary"
          onClick={() => rate("known")}
          disabled={rating !== null}
        >
          {rating === "known" ? (
            <Loader2 size={15} className="animate-spin" />
          ) : (
            <Check size={15} />
          )}
          Already Know
        </button>
      </div>
      {!preview && (
        <p className="text-center text-[11px] faint mt-2">
          {t("点击卡片查看释义。可随时选择 Already Know 或 Review Later。")}
        </p>
      )}
    </div>
  );
}
