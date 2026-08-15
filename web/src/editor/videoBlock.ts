import { Node, mergeAttributes } from "@tiptap/core";
import { ReactNodeViewRenderer } from "@tiptap/react";
import VideoBlockView from "./VideoBlockView";
import type { VideoKind } from "../lib/videoEmbed";

export type VideoBlockAttrs = {
  src: string;
  kind: VideoKind;
};

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    videoBlock: {
      setVideoBlock: (attrs: VideoBlockAttrs) => ReturnType;
    };
  }
}

export const VideoBlock = Node.create({
  name: "videoBlock",
  group: "block",
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes() {
    return {
      src: { default: null },
      kind: { default: "file" },
    };
  },

  parseHTML() {
    return [
      {
        tag: "div[data-video-block]",
        getAttrs: (el) => {
          if (!(el instanceof HTMLElement)) return false;
          const src = el.getAttribute("data-src");
          const kind = el.getAttribute("data-kind") as VideoKind | null;
          if (!src || !kind) return false;
          return { src, kind };
        },
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    const { src, kind, ...rest } = HTMLAttributes as VideoBlockAttrs & Record<string, unknown>;
    return [
      "div",
      mergeAttributes(rest, {
        "data-video-block": "",
        "data-src": src,
        "data-kind": kind,
        class: "note-video",
      }),
    ];
  },

  addCommands() {
    return {
      setVideoBlock:
        (attrs) =>
        ({ chain }) =>
          chain().insertContent({ type: this.name, attrs }).run(),
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(VideoBlockView);
  },
});
