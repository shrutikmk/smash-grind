import { useCallback, type MouseEvent } from "react";
import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { deleteMedia, mediaIdFromUrl, mediaStillNeeded } from "../lib/media";
import { embedSrc, type VideoKind } from "../lib/videoEmbed";
import BlockResizeHandle from "./BlockResizeHandle";
import { clampBlockWidth } from "./blockWidth";
import { useBlockResize } from "./useBlockResize";

export default function VideoBlockView({ node, selected, deleteNode, updateAttributes, editor }: NodeViewProps) {
  const src = String(node.attrs.src ?? "");
  const kind = (node.attrs.kind ?? "file") as VideoKind;
  const storedWidth = clampBlockWidth(node.attrs.width);
  const commitWidth = useCallback((next: number) => updateAttributes({ width: next }), [updateAttributes]);
  const { width, resizing, onResizePointerDown, resetWidth } = useBlockResize(storedWidth, commitWidth);

  const onDelete = useCallback(
    (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const id = kind === "file" ? mediaIdFromUrl(src) : null;
      deleteNode();
      if (id && !mediaStillNeeded(id, editor.getHTML())) void deleteMedia(id);
    },
    [deleteNode, editor, kind, src],
  );

  return (
    <NodeViewWrapper
      className={`note-video${selected ? " is-selected" : ""}${resizing ? " is-resizing" : ""}`}
      data-kind={kind}
      style={{ width: `${width ?? storedWidth}%` }}
    >
      <div className="note-video__tools" contentEditable={false}>
        <button type="button" className="note-video__delete" onMouseDown={onDelete}>
          Delete
        </button>
      </div>
      <div className="note-video__frame" contentEditable={false}>
        {!src ? (
          <p className="note-video__missing">Missing clip</p>
        ) : kind === "file" ? (
          <video src={src} controls playsInline preload="metadata" />
        ) : (
          <iframe
            src={embedSrc(kind, src)}
            title="Embedded video"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
            allowFullScreen
          />
        )}
        <BlockResizeHandle
          label="Resize player"
          onPointerDown={onResizePointerDown}
          onReset={() => resetWidth(100)}
        />
      </div>
    </NodeViewWrapper>
  );
}
