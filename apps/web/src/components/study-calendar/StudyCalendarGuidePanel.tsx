"use client";

import { CalendarDays, MessageCircle, Sparkles } from "lucide-react";

import { useLanguage } from "@/lib/i18n";

export function StudyCalendarGuidePanel({
  hasHistory,
  onContact,
}: {
  hasHistory: boolean;
  onContact: () => void;
}) {
  const { t } = useLanguage();

  return (
    <section className="study-guide-panel">
      <div className="study-guide-icon" aria-hidden="true">
        <CalendarDays size={20} />
      </div>
      <div className="eyebrow">Study plan</div>
      <h2>
        {t(
          hasHistory
            ? "当前没有进行中的计划，历史任务仍可回看。"
            : "还没有老师为你定制的学习计划",
        )}
      </h2>
      <p>
        {t(
          "学习计划会把阶段目标拆成每天该做的题：打开日历就知道今天做什么，落下的任务会醒目标记。",
        )}
      </p>
      <div className="study-guide-points">
        <span>
          <Sparkles size={13} /> {t("按阶段和基础定制")}
        </span>
        <span>
          <CalendarDays size={13} /> {t("每天任务清清楚楚")}
        </span>
      </div>
      <button type="button" className="btn btn-primary" onClick={onContact}>
        <MessageCircle size={14} /> {t("加老师微信，定制陪跑计划")}
      </button>
    </section>
  );
}
