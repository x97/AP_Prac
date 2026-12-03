"use client";

import { BookOpen } from "lucide-react";

import { Modal } from "@/components/Modal";
import { useLanguage } from "@/lib/i18n";
import { hasRichTextContent } from "@/lib/richText";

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
  if (!hasRichTextContent(html)) return null;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title || t("作业知识点")}
      wide
    >
      <div className="homework-note-rich">
        <div className="mb-3 flex items-center gap-2 text-[11px] uppercase tracking-[0.12em] text-[var(--faint)]">
          <BookOpen size={14} />
          {t("老师备注")}
        </div>
        <div dangerouslySetInnerHTML={{ __html: html }} />
      </div>
    </Modal>
  );
}
