"use client";

import { BookOpen } from "lucide-react";
import { useEffect, useRef } from "react";

import { Modal } from "@/components/Modal";
import { useLanguage } from "@/lib/i18n";
import { hasRichTextContent } from "@/lib/richText";
import { balanceRichTextImages } from "@/lib/richTextLayout";

export function HomeworkNoteModal({
  open,
  onClose,
  html,
  title,
}: {
  open: boolean;
  onClose: () => void;
  html: string;
  title?: string;
}) {
  const { t } = useLanguage();
  const contentRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open || !hasRichTextContent(html)) return;
    const root = contentRef.current;
    if (!root) return;
    let frame = 0;
    const balance = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => balanceRichTextImages(root));
    };
    balance();
    root.addEventListener("load", balance, true);
    window.addEventListener("resize", balance);
    return () => {
      cancelAnimationFrame(frame);
      root.removeEventListener("load", balance, true);
      window.removeEventListener("resize", balance);
    };
  }, [open, html]);

  if (!hasRichTextContent(html)) return null;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title || t("作业知识点")}
      wide
    >
      <div ref={contentRef} className="homework-note-rich">
        <div className="mb-3 flex items-center gap-2 text-[11px] uppercase tracking-[0.12em] text-[var(--faint)]">
          <BookOpen size={14} />
          {t("老师备注")}
        </div>
        <div dangerouslySetInnerHTML={{ __html: html }} />
      </div>
    </Modal>
  );
}
