import { useEffect, useMemo, useRef, useState } from "react";
import { FIGHTERS, fighterHeadSrc, fighterMatchesQuery, getFighter, type Fighter } from "../data/fighters";
import "./FighterPicker.css";

export function toggleSlug<T extends string>(current: T[], slug: T): T[] {
  return current.includes(slug) ? current.filter((item) => item !== slug) : [...current, slug];
}

function Head({ slug, name }: { slug?: string; name?: string }) {
  const [broken, setBroken] = useState(false);
  if (!slug || broken) {
    return (
      <span className="fighter-picker__head fighter-picker__head--empty" aria-hidden="true">
        {(name || "?").slice(0, 2)}
      </span>
    );
  }
  return (
    <img
      className="fighter-picker__head"
      src={fighterHeadSrc(slug)}
      alt=""
      width={32}
      height={32}
      onError={() => setBroken(true)}
    />
  );
}

export default function FighterPicker({
  values,
  onChange,
  labelledBy,
  compact = false,
  minCount = 0,
}: {
  values: string[];
  onChange: (slugs: string[]) => void;
  labelledBy?: string;
  compact?: boolean;
  minCount?: number;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const selected = values.map((slug) => getFighter(slug)).filter((fighter): fighter is Fighter => Boolean(fighter));
  const hits = useMemo(() => {
    const q = query.trim();
    const pool = q ? FIGHTERS.filter((fighter) => fighterMatchesQuery(fighter, q)) : FIGHTERS;
    return pool.slice(0, 40);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    function onDoc(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function apply(next: string[]) {
    if (next.length < minCount) return;
    onChange(next);
  }

  function pick(fighter: Fighter) {
    apply(toggleSlug(values, fighter.slug));
    setQuery("");
  }

  return (
    <div className={`fighter-picker${compact ? " fighter-picker--compact" : ""}`} ref={rootRef} data-open={open ? "1" : undefined}>
      {selected.length ? (
        <ul className="fighter-picker__chips">
          {selected.map((fighter) => (
            <li key={fighter.slug}>
              <span>
                <Head slug={fighter.slug} name={fighter.name} />
                {fighter.name}
              </span>
              {selected.length > minCount ? (
                <button
                  type="button"
                  aria-label={`Remove ${fighter.name}`}
                  onClick={() => apply(values.filter((slug) => slug !== fighter.slug))}
                >
                  ×
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <button
        type="button"
        className="fighter-picker__pick"
        aria-labelledby={labelledBy}
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => setOpen((prev) => !prev)}
      >
        {selected.length === 0 ? <em>Pick character(s)</em> : <em>+ Add another</em>}
      </button>
      {open ? (
        <div className="fighter-picker__menu" role="listbox" aria-multiselectable="true">
          <input
            type="search"
            value={query}
            placeholder="Search roster — click to add"
            autoFocus
            onChange={(event) => setQuery(event.target.value)}
          />
          <ul className="fighter-picker__hits">
            {hits.map((fighter) => (
              <li key={fighter.slug}>
                <button
                  type="button"
                  className={values.includes(fighter.slug) ? "is-on" : ""}
                  onClick={() => pick(fighter)}
                >
                  <Head slug={fighter.slug} name={fighter.name} />
                  {fighter.name}
                  {values.includes(fighter.slug) ? <span className="fighter-picker__check">✓</span> : null}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
