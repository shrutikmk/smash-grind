import { useCallback } from "react";
import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import BlockResizeHandle from "./BlockResizeHandle";
import { parseOptionalBlockWidth } from "./blockWidth";
import { useBlockResize } from "./useBlockResize";

export default function ImageBlockView({ node, selected, updateAttributes }: NodeViewProps) {
  const src = String(node.attrs.src ?? "");
  const alt = String(node.attrs.alt ?? "");
  const storedWidth = parseOptionalBlockWidth(node.attrs.width);
  const commitWidth = useCallback((next: number) => updateAttributes({ width: next }), [updateAttributes]);
  const { width, resizing, onResizePointerDown, resetWidth } = useBlockResize(storedWidth, commitWidth);
  const sized = width != null;

  return (
    <NodeViewWrapper
      className={`note-image${selected ? " is-selected" : ""}${resizing ? " is-resizing" : ""}${sized ? " is-sized" : ""}`}
      style={sized ? { width: `${width}%` } : undefined}
      contentEditable={false}
    >
      {src ? <img src={src} alt={alt} draggable={false} contentEditable={false} /> : null}
      <BlockResizeHandle
        label="Resize image"
        onPointerDown={onResizePointerDown}
        onReset={() => resetWidth(100)}
      />
    </NodeViewWrapper>
  );
}
