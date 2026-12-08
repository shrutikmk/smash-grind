import { Mark, mergeAttributes } from "@tiptap/core";

/** Persistent cranberry highlight. Command-Period toggles it on the selection. */
export const RedMark = Mark.create({
  name: "redMark",
  inclusive: false,

  parseHTML() {
    return [{ tag: "mark[data-redmark]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["mark", mergeAttributes(HTMLAttributes, { "data-redmark": "", class: "note-redmark" }), 0];
  },

  addKeyboardShortcuts() {
    return {
      "Mod-.": () => {
        const { from, to } = this.editor.state.selection;
        if (from === to) return false;
        return this.editor.chain().focus().toggleMark(this.name).run();
      },
    };
  },
});
