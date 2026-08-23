import { Node, mergeAttributes } from "@tiptap/core";
import { ReactNodeViewRenderer } from "@tiptap/react";
import { clampBlockWidth } from "./blockWidth";
import FrameMoveBlockView from "./FrameMoveBlockView";
import { parseFrameMoveEmbed, type FrameMoveEmbed } from "../lib/framedata";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    frameMoveBlock: {
      setFrameMoveBlock: (embed: FrameMoveEmbed) => ReturnType;
    };
  }
}

export const FrameMoveBlock = Node.create({
  name: "frameMoveBlock",
  group: "block",
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes() {
    return {
      payload: { default: "" },
      width: { default: 100 },
    };
  },

  parseHTML() {
    return [
      {
        tag: "div[data-framedata-block]",
        getAttrs: (el) => {
          if (!(el instanceof HTMLElement)) return false;
          const payload = el.getAttribute("data-payload");
          if (!payload || !parseFrameMoveEmbed(payload)) return false;
          return { payload, width: clampBlockWidth(el.getAttribute("data-width")) };
        },
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    const { payload, width, ...rest } = HTMLAttributes as { payload: string; width?: number } & Record<string, unknown>;
    const clamped = clampBlockWidth(width);
    return [
      "div",
      mergeAttributes(rest, {
        "data-framedata-block": "",
        "data-payload": payload,
        "data-width": String(clamped),
        class: "note-frames",
      }),
    ];
  },

  addCommands() {
    return {
      setFrameMoveBlock:
        (embed) =>
        ({ chain }) =>
          chain().insertContent({ type: this.name, attrs: { payload: JSON.stringify(embed) } }).run(),
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(FrameMoveBlockView);
  },
});
