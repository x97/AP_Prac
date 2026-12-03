"use client";

import {
  Bold,
  Heading2,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListOrdered,
  Loader2,
  Redo2,
  Underline as UnderlineIcon,
  Undo2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";
import Link from "@tiptap/extension-link";
import Underline from "@tiptap/extension-underline";
import Placeholder from "@tiptap/extension-placeholder";

import { apiUpload } from "@/lib/api";

type Props = {
  value: string;
  onChange: (value: string) => void;
  subjectId: string;
  disabled?: boolean;
  placeholder?: string;
};

export function RichTextEditor({
  value,
  onChange,
  subjectId,
  disabled = false,
  placeholder = "填写给学生看的作业说明，可插入图片…",
}: Props) {
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const editor = useEditor({
    immediatelyRender: false,
    editable: !disabled,
    extensions: [
      StarterKit.configure({ link: false, underline: false }),
      Underline,
      Link.configure({
        openOnClick: false,
        HTMLAttributes: { target: "_blank", rel: "noopener noreferrer" },
      }),
      Image.configure({
        allowBase64: false,
        resize: {
          enabled: true,
          directions: ["top-left", "top-right", "bottom-left", "bottom-right"],
          minWidth: 80,
          minHeight: 60,
          alwaysPreserveAspectRatio: true,
        },
      }),
      Placeholder.configure({ placeholder }),
    ],
    content: value || "<p></p>",
    editorProps: {
      attributes: {
        class:
          "rich-text-editor min-h-[160px] px-3 py-2 text-[13px] leading-6 outline-none",
      },
    },
    onUpdate: ({ editor: current }) => onChange(current.getHTML()),
  });

  useEffect(() => {
    if (!editor) return;
    const current = editor.getHTML();
    if (value !== current) {
      editor.commands.setContent(value || "<p></p>", { emitUpdate: false });
    }
  }, [editor, value]);

  useEffect(() => {
    editor?.setEditable(!disabled);
  }, [editor, disabled]);

  async function uploadImage(file: File) {
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("purpose", "homework_note");
      form.append("subject", subjectId);
      const result = await apiUpload<{ url: string }>("/media", form);
      const editorWidth = editor?.view.dom.clientWidth || 600;
      editor
        ?.chain()
        .focus()
        .setImage({
          src: result.url,
          alt: file.name,
          width: Math.max(160, Math.round(editorWidth * 0.65)),
        })
        .run();
    } finally {
      setUploading(false);
    }
  }

  function setLink() {
    if (!editor) return;
    const previous = editor.getAttributes("link").href as string | undefined;
    const value = window.prompt("输入链接地址", previous || "https://");
    if (value === null) return;
    if (!value.trim()) {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
      return;
    }
    editor.chain().focus().extendMarkRange("link").setLink({ href: value.trim() }).run();
  }

  const buttonClass = (active = false) =>
    `grid h-8 w-8 place-items-center rounded-lg border text-[var(--ink)] transition ${
      active
        ? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)]"
        : "border-transparent hover:border-[var(--line)] hover:bg-[var(--bg)]"
    }`;

  if (!editor) {
    return (
      <div className="flex min-h-[200px] items-center justify-center rounded-xl border border-[var(--line)]">
        <Loader2 size={18} className="animate-spin text-[var(--primary)]" />
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--surface)]">
      <div className="flex flex-wrap items-center gap-1 border-b border-[var(--line)] bg-[var(--bg)] px-2 py-1.5">
        <button type="button" className={buttonClass(editor.isActive("bold"))} title="加粗" disabled={disabled} onClick={() => editor.chain().focus().toggleBold().run()}>
          <Bold size={15} />
        </button>
        <button type="button" className={buttonClass(editor.isActive("italic"))} title="斜体" disabled={disabled} onClick={() => editor.chain().focus().toggleItalic().run()}>
          <Italic size={15} />
        </button>
        <button type="button" className={buttonClass(editor.isActive("underline"))} title="下划线" disabled={disabled} onClick={() => editor.chain().focus().toggleUnderline().run()}>
          <UnderlineIcon size={15} />
        </button>
        <button type="button" className={buttonClass(editor.isActive("heading", { level: 2 }))} title="标题" disabled={disabled} onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}>
          <Heading2 size={15} />
        </button>
        <button type="button" className={buttonClass(editor.isActive("bulletList"))} title="无序列表" disabled={disabled} onClick={() => editor.chain().focus().toggleBulletList().run()}>
          <List size={15} />
        </button>
        <button type="button" className={buttonClass(editor.isActive("orderedList"))} title="有序列表" disabled={disabled} onClick={() => editor.chain().focus().toggleOrderedList().run()}>
          <ListOrdered size={15} />
        </button>
        <button type="button" className={buttonClass(editor.isActive("link"))} title="链接" disabled={disabled} onClick={setLink}>
          <Link2 size={15} />
        </button>
        <button type="button" className={buttonClass()} title="上传图片；插入后拖动四角可调整大小" disabled={disabled || uploading} onClick={() => imageInputRef.current?.click()}>
          {uploading ? <Loader2 size={15} className="animate-spin" /> : <ImagePlus size={15} />}
        </button>
        <div className="mx-1 h-5 w-px bg-[var(--line)]" />
        <button type="button" className={buttonClass()} title="撤销" disabled={disabled || !editor.can().undo()} onClick={() => editor.chain().focus().undo().run()}>
          <Undo2 size={15} />
        </button>
        <button type="button" className={buttonClass()} title="重做" disabled={disabled || !editor.can().redo()} onClick={() => editor.chain().focus().redo().run()}>
          <Redo2 size={15} />
        </button>
        <input
          ref={imageInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void uploadImage(file);
            event.target.value = "";
          }}
        />
      </div>
      <EditorContent editor={editor} />
    </div>
  );
}
