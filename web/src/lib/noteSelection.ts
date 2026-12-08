import type { Editor } from "@tiptap/react";
import { DOMSerializer } from "@tiptap/pm/model";

export type NoteSelection = {
  from: number;
  to: number;
  html: string;
  text: string;
};

const MIN_CHARS = 8;

export function readNoteSelection(editor: Editor): NoteSelection | null {
  const { from, to, empty } = editor.state.selection;
  if (empty || from >= to) return null;
  const text = editor.state.doc.textBetween(from, to, "\n", "\n").replace(/\u00a0/g, " ").trim();
  if (text.length < MIN_CHARS) return null;
  const slice = editor.state.doc.slice(from, to);
  const serializer = DOMSerializer.fromSchema(editor.schema);
  const wrap = document.createElement("div");
  wrap.appendChild(serializer.serializeFragment(slice.content));
  return { from, to, html: wrap.innerHTML, text };
}

export function applyNoteHtml(
  editor: Editor,
  html: string,
  range: { from: number; to: number },
  mode: "replace" | "append",
): boolean {
  if (editor.isDestroyed || !html.trim()) return false;
  const size = editor.state.doc.content.size;
  if (mode === "replace" && range.from >= 0 && range.to <= size && range.from < range.to) {
    return editor.chain().focus().insertContentAt({ from: range.from, to: range.to }, html).run();
  }
  const at = Math.min(Math.max(0, range.to), size);
  return editor.chain().focus().insertContentAt(at, html).run();
}
