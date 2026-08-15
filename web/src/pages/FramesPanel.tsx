import { useEffect, useMemo, useState } from "react";
import { useOutletContext } from "react-router-dom";
import { fetchFrameData, pageLabel, type FrameMove, type FramePage } from "../lib/framedata";
import type { CharacterOutlet } from "./characterOutlet";
import "./FramesPanel.css";

const FIELDS: { key: keyof FrameMove; label: string }[] = [
  { key: "startup", label: "Startup" },
  { key: "active_frames", label: "Active" },
  { key: "total_frames", label: "Total" },
  { key: "end_lag", label: "End lag" },
  { key: "landing_lag", label: "Landing" },
  { key: "advantage", label: "On shield" },
  { key: "base_damage", label: "Damage" },
  { key: "shield_lag", label: "Shield lag" },
  { key: "shield_stun", label: "Shield stun" },
  { key: "which_hitbox", label: "Hitbox" },
  { key: "hops_autocancel", label: "AC hops" },
  { key: "hops_actionable", label: "Act hops" },
];

export default function FramesPanel() {
  const { fighter } = useOutletContext<CharacterOutlet>();
  const [pages, setPages] = useState<FramePage[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pageId, setPageId] = useState<number | null>(null);
  const [category, setCategory] = useState("all");
  const [query, setQuery] = useState("");
  const [idHitboxes, setIdHitboxes] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setPages(null);
    setError(null);
    setPageId(null);
    setCategory("all");
    setQuery("");
    fetchFrameData(fighter.slug)
      .then((data) => {
        if (cancelled) return;
        if (!data || data.pages.length === 0) {
          setPages([]);
          return;
        }
        setPages(data.pages);
        setPageId(data.pages[0]!.id);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [fighter.slug]);

  const page = pages?.find((item) => item.id === pageId) ?? pages?.[0];
  const categories = useMemo(() => {
    if (!page) return [];
    const seen = new Map<string, string>();
    for (const move of page.moves) {
      if (!seen.has(move.category)) seen.set(move.category, move.category_label);
    }
    return [...seen.entries()];
  }, [page]);

  const moves = useMemo(() => {
    if (!page) return [];
    const q = query.trim().toLowerCase();
    return page.moves.filter((move) => {
      if (category !== "all" && move.category !== category) return false;
      if (!q) return true;
      return (
        move.name.toLowerCase().includes(q) ||
        (move.notes || "").toLowerCase().includes(q) ||
        (move.startup || "").includes(q)
      );
    });
  }, [page, category, query]);

  if (error) {
    return (
      <div className="hub__body">
        <p className="frames__empty">Could not load frame data ({error}). Is the local stack running?</p>
      </div>
    );
  }

  if (pages === null) {
    return (
      <div className="hub__body">
        <p className="frames__empty">Loading frame data…</p>
      </div>
    );
  }

  if (!page) {
    return (
      <div className="hub__body">
        <section className="frames__empty-card">
          <p className="frames__kicker">Ultimate Frame Data</p>
          <h2>No local archive yet</h2>
          <p>
            Pull the roster, move cards, and hitbox GIFs into SQLite, then this page will list them.
          </p>
          <pre>python3 scripts/pull-ufd-framedata.py</pre>
        </section>
      </div>
    );
  }

  return (
    <div className="hub__body">
      <article className="frames">
        <header className="frames__head">
          <p className="frames__kicker">Ultimate Frame Data</p>
          <h2>{fighter.name} frames</h2>
          <p className="frames__lede">
            Local copy of{" "}
            <a href={page.source_url} target="_blank" rel="noreferrer">
              ultimateframedata.com
            </a>
            . Search a move or jump a category.
          </p>
        </header>

        {pages.length > 1 ? (
          <div className="frames__picks" role="tablist" aria-label="Form">
            {pages.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={item.id === page.id}
                className={item.id === page.id ? "is-active" : ""}
                onClick={() => {
                  setPageId(item.id);
                  setCategory("all");
                }}
              >
                {pageLabel(item)}
              </button>
            ))}
          </div>
        ) : null}

        {page.stats.length > 0 ? (
          <dl className="frames__stats">
            {page.stats
              .filter((row) => row.value)
              .slice(0, 12)
              .map((row) => (
                <div key={row.key}>
                  <dt>{row.key}</dt>
                  <dd>{row.value}</dd>
                </div>
              ))}
          </dl>
        ) : null}

        <div className="frames__tools">
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="nair, usmash, reflector…"
            aria-label="Filter moves"
          />
          <label className="frames__toggle">
            <input type="checkbox" checked={idHitboxes} onChange={(event) => setIdHitboxes(event.target.checked)} />
            Hitbox IDs
          </label>
        </div>

        <div className="frames__cats" role="tablist" aria-label="Move category">
          <button type="button" className={category === "all" ? "is-active" : ""} onClick={() => setCategory("all")}>
            All
          </button>
          {categories.map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={category === id ? "is-active" : ""}
              onClick={() => setCategory(id)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="frames__list">
          {moves.map((move) => (
            <MoveCard key={move.id} move={move} idHitboxes={idHitboxes} />
          ))}
          {moves.length === 0 ? <p className="frames__empty">No moves match that filter.</p> : null}
        </div>
      </article>
    </div>
  );
}

function MoveCard({ move, idHitboxes }: { move: FrameMove; idHitboxes: boolean }) {
  const gifs = move.assets.filter((asset) => {
    if (asset.kind !== "gif" && asset.kind !== "png") return false;
    if (idHitboxes) return asset.variant === "id" || (asset.variant !== "standard" && asset.variant !== "id");
    return asset.variant !== "id";
  });
  const shown = gifs.length > 0 ? gifs : move.assets.filter((asset) => asset.variant !== "id");

  return (
    <section className="frames__card" id={`move-${move.id}`}>
      <div className="frames__card-main">
        <div>
          <p className="frames__cat">{move.category_label}</p>
          <h3>{move.name}</h3>
        </div>
        <dl className="frames__nums">
          {FIELDS.map(({ key, label }) => {
            const value = move[key];
            if (!value || typeof value !== "string") return null;
            return (
              <div key={key}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            );
          })}
        </dl>
        {move.notes ? <p className="frames__notes">{move.notes}</p> : null}
      </div>
      {shown.length > 0 ? (
        <div className="frames__gifs">
          {shown.map((asset) => (
            <figure key={asset.id}>
              <img src={asset.url} alt={`${move.name}${asset.label ? ` ${asset.label}` : ""} hitbox`} />
              {asset.label ? <figcaption>{asset.label}</figcaption> : null}
            </figure>
          ))}
        </div>
      ) : null}
    </section>
  );
}
