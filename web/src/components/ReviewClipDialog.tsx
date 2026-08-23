import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { listReviewClips, reviewClipMatches, type ReviewClip } from "../lib/reviewClips";
import "./ReviewClipDialog.css";

type Props = {
  open: boolean;
  storeId: string;
  onClose: () => void;
  onInsert: (clip: ReviewClip) => void;
};

function ClipThumb({ clip }: { clip: ReviewClip }) {
  if (clip.kind === "file") {
    return <video src={clip.src} muted playsInline preload="metadata" />;
  }
  if (clip.vodThumbnail) {
    return <img src={clip.vodThumbnail} alt="" />;
  }
  return <span className="review-clip-dialog__missing">Video</span>;
}

export default function ReviewClipDialog({ open, storeId, onClose, onInsert }: Props) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [clips, setClips] = useState<ReviewClip[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActive(0);
    setClips(listReviewClips(storeId));
    const id = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(id);
  }, [open, storeId]);

  const filtered = useMemo(() => clips.filter((clip) => reviewClipMatches(clip, query)), [clips, query]);

  const groups = useMemo(() => {
    const map = new Map<string, { vodId: string; title: string; clips: ReviewClip[] }>();
    for (const clip of filtered) {
      let group = map.get(clip.vodId);
      if (!group) {
        group = { vodId: clip.vodId, title: clip.vodTitle, clips: [] };
        map.set(clip.vodId, group);
      }
      group.clips.push(clip);
    }
    return [...map.values()];
  }, [filtered]);

  useEffect(() => {
    setActive(0);
  }, [query]);

  useEffect(() => {
    const root = listRef.current;
    if (!root) return;
    root.querySelector<HTMLElement>("[data-active='true']")?.scrollIntoView({ block: "nearest" });
  }, [active, filtered]);

  useEffect(() => {
    if (!open) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  function onInputKey(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (filtered.length === 0) return;
      setActive((index) => (index + 1) % filtered.length);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (filtered.length === 0) return;
      setActive((index) => (index - 1 + filtered.length) % filtered.length);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const clip = filtered[active];
      if (clip) onInsert(clip);
    }
  }

  let optionOffset = 0;

  return (
    <div className="video-dialog" role="presentation" onMouseDown={onClose}>
      <div
        className="video-dialog__panel review-clip-dialog__panel"
        role="dialog"
        aria-labelledby="review-clip-dialog-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <h2 id="review-clip-dialog-title">From review</h2>
        <p>Pick a clip from this matchup’s VOD notes and drop it at the cursor.</p>

        <label className="video-dialog__field">
          <span className="visually-hidden">Filter clips</span>
          <input
            ref={inputRef}
            type="search"
            value={query}
            placeholder="Riddles, jab ftilt, ledge…"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onInputKey}
          />
        </label>

        <div className="review-clip-dialog__list" ref={listRef} role="listbox">
          {groups.map((group) => {
            const start = optionOffset;
            optionOffset += group.clips.length;
            return (
              <div key={group.vodId} className="review-clip-dialog__group">
                <p className="review-clip-dialog__group-label">{group.title}</p>
                {group.clips.map((clip, i) => {
                  const index = start + i;
                  return (
                    <button
                      key={clip.id}
                      type="button"
                      role="option"
                      data-active={index === active}
                      aria-selected={index === active}
                      className={index === active ? "is-active" : ""}
                      onMouseEnter={() => setActive(index)}
                      onClick={() => onInsert(clip)}
                    >
                      <span className="review-clip-dialog__thumb">
                        <ClipThumb clip={clip} />
                      </span>
                      <span className="review-clip-dialog__copy">
                        <strong>{clip.caption || `Clip ${i + 1}`}</strong>
                        <em>{clip.vodTitle}</em>
                      </span>
                    </button>
                  );
                })}
              </div>
            );
          })}

          {clips.length === 0 ? (
            <p className="review-clip-dialog__empty">
              No clips in VOD reviews yet. Open a VOD and use <kbd>/clip</kbd> 1:23 1:45, then come back here.
            </p>
          ) : null}

          {clips.length > 0 && filtered.length === 0 ? (
            <p className="review-clip-dialog__empty">No clips match that filter.</p>
          ) : null}
        </div>

        <div className="video-dialog__actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
