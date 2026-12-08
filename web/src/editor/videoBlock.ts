import { Node, mergeAttributes } from "@tiptap/core";
import { ReactNodeViewRenderer } from "@tiptap/react";
import { BLOCK_WIDTH_MAX, clampBlockWidth } from "./blockWidth";
import VideoBlockView from "./VideoBlockView";
import type { VideoKind } from "../lib/videoEmbed";

export type VideoBlockAttrs = {
  src: string;
  kind: VideoKind;
  width?: number;
  originUrl?: string | null;
  startSeconds?: number | null;
  endSeconds?: number | null;
};

export const VIDEO_WIDTH_MAX = BLOCK_WIDTH_MAX;
export const clampVideoWidth = clampBlockWidth;

function optionalNumber(value: string | null): number | null {
  if (value == null || value.trim() === "") return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function optionalText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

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
      width: { default: VIDEO_WIDTH_MAX },
      originUrl: { default: null },
      startSeconds: { default: null },
      endSeconds: { default: null },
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
          return {
            src,
            kind,
            width: clampVideoWidth(el.getAttribute("data-width")),
            originUrl: optionalText(el.getAttribute("data-origin-url")),
            startSeconds: optionalNumber(el.getAttribute("data-start")),
            endSeconds: optionalNumber(el.getAttribute("data-end")),
          };
        },
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    const { src, kind, width, originUrl, startSeconds, endSeconds, ...rest } =
      HTMLAttributes as VideoBlockAttrs & Record<string, unknown>;
    const clamped = clampVideoWidth(width);
    const origin = optionalText(originUrl);
    const start = typeof startSeconds === "number" && Number.isFinite(startSeconds) ? startSeconds : null;
    const end = typeof endSeconds === "number" && Number.isFinite(endSeconds) ? endSeconds : null;
    return [
      "div",
      mergeAttributes(rest, {
        "data-video-block": "",
        "data-src": src,
        "data-kind": kind,
        "data-width": String(clamped),
        ...(origin ? { "data-origin-url": origin } : {}),
        ...(start != null ? { "data-start": String(start) } : {}),
        ...(end != null ? { "data-end": String(end) } : {}),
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
