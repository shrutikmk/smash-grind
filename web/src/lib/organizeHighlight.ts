import { Extension } from "@tiptap/core";
import type { Editor } from "@tiptap/react";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

type HighlightRange = { from: number | null; to: number | null };

declare module "@tiptap/core" {
  interface Storage {
    organizeHighlight: HighlightRange;
  }
}

export const organizeHighlightKey = new PluginKey("organizeHighlight");

export const OrganizeHighlight = Extension.create({
  name: "organizeHighlight",
  addStorage() {
    return { from: null as number | null, to: null as number | null };
  },
  addProseMirrorPlugins() {
    const ext = this;
    return [
      new Plugin({
        key: organizeHighlightKey,
        state: {
          init: () => DecorationSet.empty,
          apply(_tr, _set, _old, state) {
            const range = ext.storage as { from: number | null; to: number | null };
            if (range.from == null || range.to == null || range.from >= range.to) {
              return DecorationSet.empty;
            }
            const max = state.doc.content.size;
            const from = Math.max(0, Math.min(range.from, max));
            const to = Math.max(from, Math.min(range.to, max));
            if (from >= to) return DecorationSet.empty;
            return DecorationSet.create(state.doc, [
              Decoration.inline(from, to, { class: "note-organize-range" }),
            ]);
          },
        },
        props: {
          decorations(state) {
            return organizeHighlightKey.getState(state);
          },
        },
      }),
    ];
  },
});

export function setOrganizeHighlight(editor: Editor, range: { from: number; to: number } | null): void {
  if (editor.isDestroyed) return;
  editor.storage.organizeHighlight.from = range?.from ?? null;
  editor.storage.organizeHighlight.to = range?.to ?? null;
  editor.view.dispatch(editor.state.tr.setMeta("organizeHighlight", true));
}
