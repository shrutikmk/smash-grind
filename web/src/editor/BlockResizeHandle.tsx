import type { PointerEvent } from "react";

type Props = {
  label: string;
  onPointerDown: (event: PointerEvent<HTMLButtonElement>) => void;
  onReset: () => void;
};

export default function BlockResizeHandle({ label, onPointerDown, onReset }: Props) {
  return (
    <button
      type="button"
      className="note-resize"
      aria-label={label}
      title="Drag to resize · double-click to reset"
      onPointerDown={onPointerDown}
      onDoubleClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onReset();
      }}
    />
  );
}
