import { useCallback } from "react";
import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import GifFramePlayer from "../components/GifFramePlayer";
import { parseFrameMoveEmbed } from "../lib/framedata";
import BlockResizeHandle from "./BlockResizeHandle";
import { clampBlockWidth } from "./blockWidth";
import { useBlockResize } from "./useBlockResize";

export default function FrameMoveBlockView({ node, selected, updateAttributes }: NodeViewProps) {
  const embed = parseFrameMoveEmbed(String(node.attrs.payload ?? ""));
  const storedWidth = clampBlockWidth(node.attrs.width);
  const commitWidth = useCallback((next: number) => updateAttributes({ width: next }), [updateAttributes]);
  const { width, resizing, onResizePointerDown, resetWidth } = useBlockResize(storedWidth, commitWidth);
  const wrapClass = `note-frames${selected ? " is-selected" : ""}${resizing ? " is-resizing" : ""}`;
  const wrapStyle = { width: `${width ?? storedWidth}%` };

  if (!embed) {
    return (
      <NodeViewWrapper className={wrapClass} style={wrapStyle} contentEditable={false}>
        <p className="note-frames__missing">Could not load this frame-data card.</p>
      </NodeViewWrapper>
    );
  }

  const who = embed.form ? `${embed.characterName} · ${embed.form.replace(/-/g, " ")}` : embed.characterName;

  return (
    <NodeViewWrapper className={wrapClass} style={wrapStyle}>
      <article className="note-frames__card" contentEditable={false}>
        <div className="note-frames__main">
          <p className="note-frames__cat">
            {who} · {embed.categoryLabel}
          </p>
          <h3>{embed.moveName}</h3>
          {embed.fields.length > 0 ? (
            <dl className="note-frames__nums">
              {embed.fields.map((field) => (
                <div key={field.key}>
                  <dt>{field.label}</dt>
                  <dd>{field.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          {embed.notes ? <p className="note-frames__notes">{embed.notes}</p> : null}
        </div>
        {embed.gifs.length > 0 ? (
          <div className="note-frames__gifs">
            {embed.gifs.map((gif) => (
              <GifFramePlayer
                key={`${gif.url}-${gif.label ?? ""}`}
                src={gif.url}
                alt={`${embed.moveName}${gif.label ? ` ${gif.label}` : ""} hitbox`}
                caption={gif.label}
              />
            ))}
          </div>
        ) : null}
        <BlockResizeHandle
          label="Resize frame data"
          onPointerDown={onResizePointerDown}
          onReset={() => resetWidth(100)}
        />
      </article>
    </NodeViewWrapper>
  );
}
