"use client";

import { ArrowLeft, ChevronRight, Loader2, Search, Star } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Modal } from "@/components/Modal";
import { apiGet } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import type {
  FlashcardSearchResponse,
  FlashcardSearchResult,
} from "@/lib/types";

const UNIT_LABEL: Record<string, string> = {
  "0": "Research Methods",
  "1": "Unit 1",
  "2": "Unit 2",
  "3": "Unit 3",
  "4": "Unit 4",
  "5": "Unit 5",
  EM: "Research Methods",
};

function cardMeta(card: FlashcardSearchResult) {
  if (card.source === "custom") return "";
  const unit = UNIT_LABEL[card.ap_unit || ""] || card.ap_unit || "";
  return [unit, card.topic].filter(Boolean).join(" · ");
}

function ResultStars({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span className="search-result-stars" title={`Importance ${count} of 5 stars`}>
      <Star size={10} strokeWidth={1.8} fill="currentColor" />
      {count}
    </span>
  );
}

export function FlashcardSearch() {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [triggerValue, setTriggerValue] = useState("");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<FlashcardSearchResult[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<FlashcardSearchResult | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const requestRef = useRef(0);

  function openSearch(initial = "") {
    setTriggerValue(initial);
    setQuery(initial);
    setResults(null);
    setHasMore(false);
    setError(null);
    setSelected(null);
    setOpen(true);
  }

  function closeSearch() {
    setOpen(false);
    setTriggerValue("");
    setSelected(null);
    setResults(null);
    setHasMore(false);
    setError(null);
    setQuery("");
  }

  useEffect(() => {
    if (!open || selected) return;
    const timer = window.setTimeout(() => {
      const input = inputRef.current;
      if (!input) return;
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }, 60);
    return () => window.clearTimeout(timer);
  }, [open, selected]);

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (!trimmed) {
      requestRef.current += 1;
      setResults(null);
      setHasMore(false);
      setError(null);
      setLoading(false);
      return;
    }
    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    setLoading(true);
    setError(null);
    const timer = window.setTimeout(() => {
      apiGet<FlashcardSearchResponse>(
        `/flashcards/search?q=${encodeURIComponent(trimmed)}&limit=20`,
      )
        .then((data) => {
          if (requestRef.current !== requestId) return;
          setResults(data.cards);
          setHasMore(data.has_more);
        })
        .catch((e: Error) => {
          if (requestRef.current !== requestId) return;
          setResults(null);
          setHasMore(false);
          setError(e.message || t("搜索卡片失败"));
        })
        .finally(() => {
          if (requestRef.current === requestId) setLoading(false);
        });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [open, query, t]);

  return (
    <>
      <div className="cards-search">
        <Search size={14} className="cards-search-icon" aria-hidden="true" />
        <input
          className="cards-search-input"
          type="search"
          placeholder={t("搜索卡片")}
          aria-label={t("搜索卡片")}
          value={triggerValue}
          onChange={(event) => {
            const value = event.target.value;
            setTriggerValue(value);
            setQuery(value);
            setSelected(null);
            setOpen(true);
          }}
          onClick={() => {
            if (!open) openSearch(triggerValue);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              openSearch(triggerValue);
            }
          }}
        />
      </div>

      <Modal
        open={open}
        onClose={closeSearch}
        title={selected ? t("卡片详情") : t("搜索卡片")}
        wide
      >
        {selected ? (
          <div>
            <button
              type="button"
              className="btn btn-ghost btn-sm -ml-1 mb-3"
              onClick={() => setSelected(null)}
            >
              <ArrowLeft size={14} /> {t("返回搜索结果")}
            </button>

            <div className="flex flex-wrap items-center gap-2">
              <span className="badge">
                {selected.source === "custom" ? t("我的卡片") : t("官方卡片")}
              </span>
              {cardMeta(selected) && (
                <span className="text-[11px] faint">{cardMeta(selected)}</span>
              )}
              {selected.source === "official" && (
                <span className="badge">
                  <Star size={10} strokeWidth={1.8} fill="currentColor" />
                  {selected.stars}/5
                </span>
              )}
            </div>

            <h3 className="search-detail-term mt-3" lang="en">
              {selected.term}
            </h3>
            {selected.ipa && (
              <div className="mt-1 text-[12px] faint" lang="en">
                /{selected.ipa}/
              </div>
            )}

            <div className="search-detail-def" lang="en">
              {selected.definition || selected.quote || "—"}
            </div>
            {selected.definition && selected.quote && (
              <blockquote className="search-detail-quote" lang="en">
                {selected.quote}
              </blockquote>
            )}

            {selected.source === "official" &&
              (selected.book_title || selected.section_heading) && (
                <div className="search-detail-source">
                  {[selected.book_title, selected.section_heading]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
              )}
          </div>
        ) : (
          <>
            <div className="search-field">
              <Search size={15} className="search-field-icon" aria-hidden="true" />
              <input
                ref={inputRef}
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t("输入术语或关键词")}
                aria-label={t("输入术语或关键词")}
                maxLength={120}
                lang="en"
              />
              {loading && <Loader2 size={15} className="animate-spin faint" />}
            </div>

            {error && (
              <div className="feedback feedback-bad mt-3 text-[12px]">{error}</div>
            )}

            {!query.trim() ? (
              <p className="search-hint">
                {t("输入英文术语或关键词，最多显示 20 条结果。")}
              </p>
            ) : results === null && loading ? (
              <div className="search-list">
                <div className="skeleton h-16 w-full" />
                <div className="skeleton h-16 w-full" />
                <div className="skeleton h-16 w-full" />
              </div>
            ) : results && results.length > 0 ? (
              <div className="search-list">
                {results.map((card) => (
                  <button
                    key={`${card.source}-${card.id}`}
                    type="button"
                    className="search-result"
                    onClick={() => setSelected(card)}
                  >
                    <span className="search-result-main">
                      <span className="search-result-term" lang="en">
                        {card.term}
                      </span>
                      <span className="search-result-meta">
                        <span className="badge">
                          {card.source === "custom" ? t("我的卡片") : t("官方卡片")}
                        </span>
                        {cardMeta(card) && <span>{cardMeta(card)}</span>}
                        {card.source === "official" && (
                          <ResultStars count={card.stars} />
                        )}
                      </span>
                      <span className="search-result-snippet" lang="en">
                        {card.definition || card.quote || "—"}
                      </span>
                    </span>
                    <ChevronRight
                      size={15}
                      className="search-result-chevron"
                      aria-hidden="true"
                    />
                  </button>
                ))}
                {hasMore && (
                  <p className="search-hint">{t("结果较多，仅显示前 20 条。")}</p>
                )}
              </div>
            ) : results ? (
              <div className="card empty mt-3">{t("没有找到匹配的卡片。")}</div>
            ) : null}
          </>
        )}
      </Modal>
    </>
  );
}
