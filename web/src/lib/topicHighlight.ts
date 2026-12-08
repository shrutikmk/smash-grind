import { Extension } from "@tiptap/core";
import type { Editor } from "@tiptap/react";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

export type TopicSpan = { from: number; to: number; topicId: string; colorIndex: number };

declare module "@tiptap/core" {
  interface Storage {
    topicHighlight: { spans: TopicSpan[]; focusId: string | null };
  }
}

export const topicHighlightKey = new PluginKey("topicHighlight");

export const TOPIC_COLORS = [
  "#5eead4",
  "#fbbf24",
  "#818cf8",
  "#fb7185",
  "#34d399",
  "#e879f9",
  "#38bdf8",
  "#fb923c",
];

export const TopicHighlight = Extension.create({
  name: "topicHighlight",
  addStorage() {
    return { spans: [] as TopicSpan[], focusId: null as string | null };
  },
  addProseMirrorPlugins() {
    const ext = this;
    return [
      new Plugin({
        key: topicHighlightKey,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, set, _old, state) {
            if (!tr.getMeta("topicHighlight")) {
              return tr.docChanged ? set.map(tr.mapping, tr.doc) : set;
            }
            const store = ext.storage as { spans: TopicSpan[]; focusId: string | null };
            const max = state.doc.content.size;
            const decos = (store.spans || []).flatMap((span) => {
              const from = Math.max(0, Math.min(span.from, max));
              const to = Math.max(from, Math.min(span.to, max));
              if (from >= to) return [];
              const focused = store.focusId != null && store.focusId === span.topicId;
              const dimmed = store.focusId != null && store.focusId !== span.topicId;
              const className = [
                "note-topic-hl",
                `note-topic-hl--${span.colorIndex % TOPIC_COLORS.length}`,
                focused ? "is-focus" : "",
                dimmed ? "is-dim" : "",
              ]
                .filter(Boolean)
                .join(" ");
              return [Decoration.inline(from, to, { class: className })];
            });
            return DecorationSet.create(state.doc, decos);
          },
        },
        props: {
          decorations(state) {
            return topicHighlightKey.getState(state);
          },
        },
      }),
    ];
  },
});

export function setTopicHighlights(editor: Editor, spans: TopicSpan[], focusId: string | null = null): void {
  if (editor.isDestroyed) return;
  editor.storage.topicHighlight.spans = spans;
  editor.storage.topicHighlight.focusId = focusId;
  editor.view.dispatch(editor.state.tr.setMeta("topicHighlight", true));
}

export function clearTopicHighlights(editor: Editor): void {
  setTopicHighlights(editor, [], null);
}
