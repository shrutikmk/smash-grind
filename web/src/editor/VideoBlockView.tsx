import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { embedSrc, type VideoKind } from "../lib/videoEmbed";

export default function VideoBlockView({ node, selected }: NodeViewProps) {
  const src = String(node.attrs.src ?? "");
  const kind = (node.attrs.kind ?? "file") as VideoKind;

  return (
    <NodeViewWrapper
      className={`note-video${selected ? " is-selected" : ""}`}
      data-kind={kind}
    >
      <div className="note-video__frame" contentEditable={false}>
        {kind === "file" ? (
          <video src={src} controls playsInline preload="metadata" />
        ) : (
          <iframe
            src={embedSrc(kind, src)}
            title="Embedded video"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
            allowFullScreen
          />
        )}
      </div>
    </NodeViewWrapper>
  );
}
