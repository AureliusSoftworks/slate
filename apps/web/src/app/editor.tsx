"use client";

import { useEffect, useRef } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { resolveSlateSpark } from "@slate/shared";

const AUTOSAVE_MS = 500;

/**
 * Focused section editor. Human keystrokes are authoritative and autosave
 * against the revision the editor loaded.
 */
export function ManuscriptEditor({
  sectionId,
  revision,
  prose,
  onDraft,
  onSave,
}: {
  sectionId: string;
  revision: number;
  prose: string;
  onDraft: (prose: string) => void;
  onSave: (prose: string) => void;
}) {
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const applying = useRef(false);
  const editor = useEditor({
    extensions: [StarterKit],
    content: proseToHtml(prose),
    immediatelyRender: false,
    editorProps: {
      attributes: { "aria-label": "Manuscript" },
    },
    onUpdate: ({ editor: current }) => {
      if (applying.current) return;
      const typed = htmlToProse(current.getHTML());
      const next = resolveSlateSpark(typed, 0).resolved;
      if (next !== typed) {
        applying.current = true;
        current.commands.setContent(proseToHtml(next), { emitUpdate: false });
        applying.current = false;
      }
      onDraft(next);
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => onSave(next), AUTOSAVE_MS);
    },
  });

  useEffect(() => {
    if (!editor) return;
    const current = htmlToProse(editor.getHTML());
    if (current === prose) return;
    applying.current = true;
    editor.commands.setContent(proseToHtml(prose), { emitUpdate: false });
    applying.current = false;
  }, [editor, prose, sectionId, revision]);

  useEffect(() => {
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, []);

  return <EditorContent editor={editor} />;
}

function proseToHtml(prose: string): string {
  if (!prose) return "<p></p>";
  return prose
    .split("\n\n")
    .map((paragraph) => `<p>${escapeHtml(paragraph).replaceAll("\n", "<br>")}</p>`)
    .join("");
}

function htmlToProse(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>\s*<p>/gi, "\n\n")
    .replace(/<\/?p>/gi, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .trim();
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
