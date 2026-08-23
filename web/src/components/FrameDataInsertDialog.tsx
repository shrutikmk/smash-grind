import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { FIGHTERS, fighterIconSrc, fighterMatchesQuery, type Fighter } from "../data/fighters";
import {
  fetchFrameData,
  pageLabel,
  toFrameMoveEmbed,
  type FrameMove,
  type FrameMoveEmbed,
  type FramePage,
} from "../lib/framedata";
import "./FrameDataInsertDialog.css";

type Props = {
  open: boolean;
  preferredSlug?: string;
  onClose: () => void;
  onInsert: (embed: FrameMoveEmbed) => void;
};


function moveMatches(move: FrameMove, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    move.name.toLowerCase().includes(q) ||
    move.category_label.toLowerCase().includes(q) ||
    (move.notes || "").toLowerCase().includes(q) ||
    (move.startup || "").includes(q)
  );
}

export default function FrameDataInsertDialog({ open, preferredSlug, onClose, onInsert }: Props) {
  const [step, setStep] = useState<"character" | "move">("character");
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [fighter, setFighter] = useState<Fighter | null>(null);
  const [pages, setPages] = useState<FramePage[] | null>(null);
  const [pageId, setPageId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setStep("character");
    setQuery("");
    setActive(0);
    setFighter(null);
    setPages(null);
    setPageId(null);
    setError("");
    setLoading(false);
    const id = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(id);
  }, [open]);

  const characters = useMemo(() => {
    const hits = FIGHTERS.filter((item) => fighterMatchesQuery(item, query));
    if (!preferredSlug) return hits;
    return [...hits].sort((a, b) => {
      if (a.slug === preferredSlug) return -1;
      if (b.slug === preferredSlug) return 1;
      return 0;
    });
  }, [query, preferredSlug]);

  const page = pages?.find((item) => item.id === pageId) ?? pages?.[0] ?? null;
  const moves = useMemo(() => {
    if (!page) return [];
    return page.moves.filter((move) => moveMatches(move, query));
  }, [page, query]);

  const options = step === "character" ? characters : moves;
  const optionCount = options.length;

  useEffect(() => {
    setActive(0);
  }, [query, step, pageId]);

  useEffect(() => {
    const root = listRef.current;
    if (!root) return;
    const selected = root.querySelector<HTMLElement>("[data-active='true']");
    selected?.scrollIntoView({ block: "nearest" });
  }, [active, options]);

  useEffect(() => {
    if (!open) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        if (step === "move") {
          goBack();
          return;
        }
        onClose();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose, step]);

  if (!open) return null;

  function goBack() {
    setStep("character");
    setQuery("");
    setActive(0);
    setFighter(null);
    setPages(null);
    setPageId(null);
    setError("");
    window.setTimeout(() => inputRef.current?.focus(), 20);
  }

  async function pickFighter(next: Fighter) {
    setFighter(next);
    setLoading(true);
    setError("");
    setPages(null);
    try {
      const data = await fetchFrameData(next.slug);
      if (!data || data.pages.length === 0) {
        setError("No local frame data for this fighter. Pull the archive first.");
        setPages([]);
        setStep("move");
        setQuery("");
        return;
      }
      setPages(data.pages);
      setPageId(data.pages[0]!.id);
      setStep("move");
      setQuery("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load frame data");
      setPages([]);
      setStep("move");
      setQuery("");
    } finally {
      setLoading(false);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }

  function pickMove(move: FrameMove) {
    onInsert(toFrameMoveEmbed(move));
  }

  function onInputKey(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (optionCount === 0) return;
      setActive((index) => (index + 1) % optionCount);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (optionCount === 0) return;
      setActive((index) => (index - 1 + optionCount) % optionCount);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (step === "character") {
        const next = characters[active];
        if (next) void pickFighter(next);
        return;
      }
      const move = moves[active];
      if (move) pickMove(move);
    }
  }

  return (
    <div className="video-dialog" role="presentation" onMouseDown={onClose}>
      <div
        className="video-dialog__panel framedata-dialog__panel"
        role="dialog"
        aria-labelledby="framedata-dialog-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <h2 id="framedata-dialog-title">{step === "character" ? "Frame data" : fighter?.name ?? "Moves"}</h2>
        <p>
          {step === "character"
            ? "Type a name, then pick a fighter."
            : "Type a move, then embed its GIF and frame data."}
        </p>

        <label className="video-dialog__field">
          <span className="visually-hidden">{step === "character" ? "Filter characters" : "Filter moves"}</span>
          <input
            ref={inputRef}
            type="search"
            value={query}
            placeholder={step === "character" ? "Fox, Wolf, Pyra…" : "nair, usmash, side b…"}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onInputKey}
          />
        </label>

        {step === "move" ? (
          <div className="framedata-dialog__tools">
            <button type="button" className="framedata-dialog__back" onClick={goBack}>
              ← Characters
            </button>
            {pages && pages.length > 1 ? (
              <div className="framedata-dialog__forms" role="tablist" aria-label="Form">
                {pages.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={item.id === page?.id}
                    className={item.id === page?.id ? "is-active" : ""}
                    onClick={() => {
                      setPageId(item.id);
                      setQuery("");
                    }}
                  >
                    {pageLabel(item)}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="framedata-dialog__list" ref={listRef} role="listbox">
          {loading ? <p className="framedata-dialog__empty">Loading moves…</p> : null}

          {!loading && step === "character"
            ? characters.map((item, index) => (
                <button
                  key={item.slug}
                  type="button"
                  role="option"
                  data-active={index === active}
                  aria-selected={index === active}
                  className={index === active ? "is-active" : ""}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => void pickFighter(item)}
                >
                  <img src={fighterIconSrc(item.slug)} alt="" width={36} height={36} />
                  <span>
                    <strong>{item.name}</strong>
                    <em>{item.series}</em>
                  </span>
                </button>
              ))
            : null}

          {!loading && step === "move"
            ? moves.map((move, index) => (
                <button
                  key={move.id}
                  type="button"
                  role="option"
                  data-active={index === active}
                  aria-selected={index === active}
                  className={index === active ? "is-active" : ""}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => pickMove(move)}
                >
                  <span>
                    <strong>{move.name}</strong>
                    <em>
                      {move.category_label}
                      {move.startup ? ` · startup ${move.startup}` : ""}
                    </em>
                  </span>
                </button>
              ))
            : null}

          {!loading && optionCount === 0 ? (
            <p className="framedata-dialog__empty">
              {step === "character"
                ? "No fighters match that name."
                : error || "No moves match that filter."}
            </p>
          ) : null}
        </div>

        {error && optionCount > 0 ? <p className="video-dialog__error">{error}</p> : null}

        <div className="video-dialog__actions">
          <button type="button" onClick={step === "move" ? goBack : onClose}>
            {step === "move" ? "Back" : "Cancel"}
          </button>
        </div>
      </div>
    </div>
  );
}
