"use client";

import {
  AlignCenter,
  AlignLeft,
  AlignRight,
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
import { Extension } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";
import Link from "@tiptap/extension-link";
import Underline from "@tiptap/extension-underline";
import Placeholder from "@tiptap/extension-placeholder";

import { apiUpload } from "@/lib/api";
import { balanceRichTextImages } from "@/lib/richTextLayout";

type TextAlignment = "left" | "center" | "right";
type ImageFloat = "left" | "right" | null;
const CARET_PLACEHOLDER = "\u00a0";
type TextAlignOptions = {
  types: string[];
  alignments: TextAlignment[];
};

declare module "@tiptap/extension-image" {
  interface SetImageOptions {
    float?: ImageFloat;
  }
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    textAlignData: {
      setTextAlignData: (alignment: TextAlignment) => ReturnType;
      unsetTextAlignData: () => ReturnType;
    };
  }
}

// Store alignment as data-align instead of inline style so the server can
// sanitize it without having to parse arbitrary CSS.
const TextAlignData = Extension.create<TextAlignOptions>({
  name: "textAlignData",
  addOptions() {
    return {
      types: ["paragraph", "heading"],
      alignments: ["left", "center", "right"] as TextAlignment[],
    };
  },
  addGlobalAttributes() {
    return [
      {
        types: this.options.types,
        attributes: {
          textAlign: {
            default: null,
            parseHTML: (element) => {
              const value =
                element.getAttribute("data-align") || element.style.textAlign;
              return this.options.alignments.includes(value as TextAlignment)
                ? value
                : null;
            },
            renderHTML: (attributes) => {
              const value = attributes.textAlign as TextAlignment;
              if (!this.options.alignments.includes(value)) return {};
              return { "data-align": value };
            },
          },
        },
      },
    ];
  },
  addCommands() {
    return {
      setTextAlignData:
        (alignment: TextAlignment) =>
        ({ commands }) => {
          if (!this.options.alignments.includes(alignment)) return false;
          return this.options.types
            .map((type: string) =>
              commands.updateAttributes(type, { textAlign: alignment }),
            )
            .some((response: boolean) => response);
        },
      unsetTextAlignData:
        () =>
        ({ commands }) =>
          this.options.types
            .map((type: string) => commands.resetAttributes(type, "textAlign"))
            .some((response: boolean) => response),
    };
  },
});

// Enter normally splits the paragraph, which moves the cursor below a floated
// image. Beside a floating image, keep new lines in the same paragraph; a
// second Enter on an empty line falls through to the normal split behavior.
const FloatTextEnter = Extension.create({
  name: "floatTextEnter",
  priority: 1000,
  addKeyboardShortcuts() {
    return {
      Enter: () => {
        const { selection } = this.editor.state;
        if (!selection.empty) return false;
        const { $from } = selection;
        const parent = $from.parent;
        if (parent.type.name !== "paragraph") return false;
        const atEnd = $from.parentOffset >= parent.content.size;
        const last = parent.lastChild;
        const previous =
          parent.childCount > 1 ? parent.child(parent.childCount - 2) : null;
        const endsWithBlankLine =
          atEnd &&
          (last?.type.name === "hardBreak" ||
            (last?.isText &&
              last.text === CARET_PLACEHOLDER &&
              previous?.type.name === "hardBreak"));
        if (endsWithBlankLine) return false;
        let hasFloatingImage = false;
        parent.forEach((node) => {
          if (
            node.type.name === "image" &&
            (node.attrs.float === "left" || node.attrs.float === "right")
          ) {
            hasFloatingImage = true;
          }
        });
        if (!hasFloatingImage) return false;
        if (atEnd) {
          // A trailing <br> can leave the browser without a paintable caret
          // line. A non-breaking space gives Firefox a real, non-collapsed
          // character to anchor the caret; the sanitizer strips it on save.
          const applied = this.editor
            .chain()
            .focus()
            .setHardBreak()
            .insertContent(CARET_PLACEHOLDER)
            .run();
          if (applied) {
            // Some browsers paint the old caret position until the next
            // input. Re-apply the DOM range once the new line is laid out.
            requestAnimationFrame(() => {
              const view = this.editor.view;
              if (!view.hasFocus()) return;
              const domSelection = window.getSelection();
              if (!domSelection || domSelection.rangeCount === 0) return;
              const range = domSelection.getRangeAt(0);
              domSelection.removeAllRanges();
              domSelection.addRange(range);
            });
          }
          return applied;
        }
        return this.editor.commands.setHardBreak();
      },
    };
  },
});

const HomeworkImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      float: {
        default: null,
        parseHTML: (element) => {
          const value = element.getAttribute("data-float");
          return value === "left" || value === "right" ? value : null;
        },
        renderHTML: (attributes) => {
          const value = attributes.float as ImageFloat;
          return value === "left" || value === "right"
            ? { "data-float": value }
            : {};
        },
      },
    };
  },
});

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
  const balanceFrameRef = useRef<number | null>(null);
  const editorRootRef = useRef<HTMLElement | null>(null);
  const [uploading, setUploading] = useState(false);

  function scheduleBalance(root?: HTMLElement | null) {
    const target = root || editorRootRef.current;
    if (!target) return;
    if (balanceFrameRef.current !== null) {
      cancelAnimationFrame(balanceFrameRef.current);
    }
    balanceFrameRef.current = requestAnimationFrame(() => {
      balanceFrameRef.current = null;
      balanceRichTextImages(target);
    });
  }

  const editor = useEditor({
    immediatelyRender: false,
    editable: !disabled,
    shouldRerenderOnTransaction: true,
    extensions: [
      StarterKit.configure({ link: false, underline: false }),
      Underline,
      TextAlignData,
      FloatTextEnter,
      Link.configure({
        openOnClick: false,
        HTMLAttributes: { target: "_blank", rel: "noopener noreferrer" },
      }),
      HomeworkImage.configure({
        allowBase64: false,
        inline: true,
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
    onUpdate: ({ editor: current }) => {
      onChange(current.getHTML());
      scheduleBalance(current.view.dom);
    },
  });

  useEffect(() => {
    if (!editor) return;
    const current = editor.getHTML();
    if (value !== current) {
      editor.commands.setContent(value || "<p></p>", { emitUpdate: false });
      scheduleBalance(editor.view.dom);
    }
  }, [editor, value]);

  useEffect(() => {
    editor?.setEditable(!disabled);
  }, [editor, disabled]);

  useEffect(() => {
    if (!editor) return;
    const root = editor.view.dom;
    editorRootRef.current = root;
    const schedule = () => scheduleBalance(root);
    root.addEventListener("load", schedule, true);
    window.addEventListener("resize", schedule);
    scheduleBalance(root);
    return () => {
      root.removeEventListener("load", schedule, true);
      window.removeEventListener("resize", schedule);
      if (editorRootRef.current === root) editorRootRef.current = null;
      if (balanceFrameRef.current !== null) {
        cancelAnimationFrame(balanceFrameRef.current);
        balanceFrameRef.current = null;
      }
    };
  }, [editor]);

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
          float: "left",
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

  function setTextAlign(alignment: TextAlignment) {
    editor?.chain().focus().setTextAlignData(alignment).run();
  }

  function setImageFloat(value: ImageFloat) {
    editor?.chain().focus().updateAttributes("image", { float: value }).run();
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

  const imageFloat = (editor.getAttributes("image").float || null) as ImageFloat;
  const imageSelected = editor.isActive("image");
  const align = (editor.getAttributes("paragraph").textAlign ||
    editor.getAttributes("heading").textAlign ||
    null) as TextAlignment | null;
  const floatButtonClass = (active: boolean, unavailable: boolean) =>
    `h-8 rounded-lg border px-1.5 text-[11px] transition ${
      active
        ? "border-[var(--primary)] bg-[var(--primary-soft)] font-semibold text-[var(--primary)]"
        : "border-transparent text-[var(--muted)] hover:border-[var(--line)] hover:bg-[var(--bg)]"
    } ${unavailable ? "cursor-not-allowed opacity-40" : ""}`;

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
        <div className="mx-1 h-5 w-px bg-[var(--line)]" />
        <button type="button" className={buttonClass(align === "left")} title="左对齐" disabled={disabled} onClick={() => setTextAlign("left")}>
          <AlignLeft size={15} />
        </button>
        <button type="button" className={buttonClass(align === "center")} title="居中" disabled={disabled} onClick={() => setTextAlign("center")}>
          <AlignCenter size={15} />
        </button>
        <button type="button" className={buttonClass(align === "right")} title="右对齐" disabled={disabled} onClick={() => setTextAlign("right")}>
          <AlignRight size={15} />
        </button>
        <div className="mx-1 h-5 w-px bg-[var(--line)]" />
        <button type="button" className={buttonClass(editor.isActive("link"))} title="链接" disabled={disabled} onClick={setLink}>
          <Link2 size={15} />
        </button>
        <button type="button" className={buttonClass()} title="上传图片；插入后拖动四角可调整大小，选中图片可设置文字环绕" disabled={disabled || uploading} onClick={() => imageInputRef.current?.click()}>
          {uploading ? <Loader2 size={15} className="animate-spin" /> : <ImagePlus size={15} />}
        </button>
        <span className="px-1 text-[10.5px] text-[var(--faint)]">环绕</span>
        <button type="button" className={floatButtonClass(imageSelected && imageFloat === "left", disabled || !imageSelected)} title="文字显示在图片右侧" disabled={disabled || !imageSelected} onClick={() => setImageFloat("left")}>
          左
        </button>
        <button type="button" className={floatButtonClass(imageSelected && imageFloat === "right", disabled || !imageSelected)} title="文字显示在图片左侧" disabled={disabled || !imageSelected} onClick={() => setImageFloat("right")}>
          右
        </button>
        <button type="button" className={floatButtonClass(imageSelected && imageFloat === null, disabled || !imageSelected)} title="不设置文字环绕，图片按普通行内内容排列" disabled={disabled || !imageSelected} onClick={() => setImageFloat(null)}>
          无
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
