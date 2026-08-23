import { useCallback, useEffect, useState, type PointerEvent } from "react";
import { clampBlockWidth } from "./blockWidth";

const HOST_SEL = ".tiptap, .notepad__doc, .notepad";
const BLOCK_SEL = ".note-video, .note-image, .note-frames";
const MEASURED_FALLBACK = 100;

export function useBlockResize(
  storedWidth: number | null,
  onCommit: (width: number) => void,
) {
  const [width, setWidth] = useState<number | null>(storedWidth);
  const [resizing, setResizing] = useState(false);

  useEffect(() => {
    if (!resizing) setWidth(storedWidth);
  }, [resizing, storedWidth]);

  const onResizePointerDown = useCallback(
    (event: PointerEvent<HTMLButtonElement>) => {
      event.preventDefault();
      event.stopPropagation();
      const handle = event.currentTarget;
      const host = handle.closest(HOST_SEL);
      if (!(host instanceof HTMLElement)) return;
      const hostWidth = host.getBoundingClientRect().width;
      if (hostWidth <= 0) return;

      const block = handle.closest(BLOCK_SEL);
      const measured =
        block instanceof HTMLElement ? (block.getBoundingClientRect().width / hostWidth) * 100 : MEASURED_FALLBACK;
      const startX = event.clientX;
      const startWidth = clampBlockWidth(width ?? measured);
      setWidth(startWidth);
      setResizing(true);

      const onMove = (move: globalThis.PointerEvent) => {
        setWidth(clampBlockWidth(startWidth + ((move.clientX - startX) / hostWidth) * 100));
      };
      const onUp = (up: globalThis.PointerEvent) => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        const next = clampBlockWidth(startWidth + ((up.clientX - startX) / hostWidth) * 100);
        setWidth(next);
        setResizing(false);
        onCommit(next);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [onCommit, width],
  );

  const resetWidth = useCallback(
    (next: number) => {
      const clamped = clampBlockWidth(next);
      setWidth(clamped);
      onCommit(clamped);
    },
    [onCommit],
  );

  return { width, resizing, onResizePointerDown, resetWidth };
}
