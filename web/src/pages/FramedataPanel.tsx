import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useOutletContext } from "react-router-dom";
import {
  fetchFrameData,
  frameMoveGifs,
  pageLabel,
  type FrameAsset,
  type FrameMove,
  type FramePage,
} from "../lib/framedata";
import GifFramePlayer from "../components/GifFramePlayer";
import type { CharacterOutlet } from "./characterOutlet";
import "./FramedataPanel.css";

type ColumnKey =
  | "startup"
  | "active_frames"
  | "total_frames"
  | "end_lag"
  | "landing_lag"
  | "advantage"
  | "base_damage"
  | "shield_lag"
  | "shield_stun"
  | "which_hitbox"
  | "hops_autocancel"
  | "hops_actionable"
  | "notes";

const COLUMNS: { key: ColumnKey; label: string }[] = [
  { key: "startup", label: "Startup" },
  { key: "active_frames", label: "Active" },
  { key: "total_frames", label: "Total" },
  { key: "end_lag", label: "End lag" },
  { key: "landing_lag", label: "Landing" },
  { key: "advantage", label: "On shield" },
  { key: "base_damage", label: "Damage" },
  { key: "shield_lag", label: "Sh. lag" },
  { key: "shield_stun", label: "Sh. stun" },
  { key: "which_hitbox", label: "Hitbox" },
  { key: "hops_autocancel", label: "AC hops" },
  { key: "hops_actionable", label: "Act hops" },
  { key: "notes", label: "Notes" },
];

type Group = {
  id: string;
  label: string;
  moves: FrameMove[];
  columns: { key: ColumnKey; label: string }[];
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

/** UFD gives each section its own columns; keep only the ones this section fills in. */
function columnsFor(moves: FrameMove[]): { key: ColumnKey; label: string }[] {
  return COLUMNS.filter((column) => moves.some((move) => move[column.key]));
}

function groupByCategory(moves: FrameMove[]): Group[] {
  const groups: Group[] = [];
  for (const move of moves) {
    let group = groups.find((item) => item.id === move.category);
    if (!group) {
      group = { id: move.category, label: move.category_label, moves: [], columns: [] };
      groups.push(group);
    }
    group.moves.push(move);
  }
  for (const group of groups) {
    group.columns = columnsFor(group.moves);
  }
  return groups;
}

export default function FramedataPanel() {
  const { fighter } = useOutletContext<CharacterOutlet>();
  const [pages, setPages] = useState<FramePage[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pageId, setPageId] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  const [idHitboxes, setIdHitboxes] = useState(false);
  const [openMoves, setOpenMoves] = useState<Set<number>>(new Set());
  const sections = useRef<Record<string, HTMLElement | null>>({});

  useEffect(() => {
    let cancelled = false;
    setPages(null);
    setError(null);
    setPageId(null);
    setQuery("");
    setOpenMoves(new Set());
    fetchFrameData(fighter.slug)
      .then((data) => {
        if (cancelled) return;
        setPages(data?.pages ?? []);
        setPageId(data?.pages[0]?.id ?? null);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [fighter.slug]);

  const page = pages?.find((item) => item.id === pageId) ?? pages?.[0] ?? null;

  const groups = useMemo(() => {
    if (!page) return [];
    // The "Stats" row is the Misc Info block on UFD; it is rendered as the stat grid instead.
    const moves = page.moves.filter((move) => move.name.toLowerCase() !== "stats");
    return groupByCategory(moves.filter((move) => moveMatches(move, query)));
  }, [page, query]);

  const total = groups.reduce((sum, group) => sum + group.moves.length, 0);

  function toggleMove(id: number) {
    setOpenMoves((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  if (error) {
    return (
      <div className="hub__body">
        <p className="fd__empty">
          Could not load frame data ({error}). Is the local stack running?
        </p>
      </div>
    );
  }

  if (pages === null) {
    return (
      <div className="hub__body">
        <p className="fd__empty">Loading frame data…</p>
      </div>
    );
  }

  if (!page) {
    return (
      <div className="hub__body">
        <section className="fd__missing">
          <p className="fd__kicker">Ultimate Frame Data</p>
          <h2>No local archive yet</h2>
          <p>Pull the moves, stats, and hitbox GIFs into SQLite, then this tab will list them.</p>
          <pre>python3 scripts/pull-ufd-framedata.py</pre>
        </section>
      </div>
    );
  }

  return (
    <div className="hub__body">
      <article className="fd">
        <header className="fd__head">
          <p className="fd__kicker">Ultimate Frame Data</p>
          <h2>Framedata — {fighter.name}</h2>
          <p className="fd__lede">
            Local mirror of{" "}
            <a href={page.source_url} target="_blank" rel="noreferrer">
              ultimateframedata.com
            </a>
            . Open a move to see its hitbox GIF.
          </p>
        </header>

        {pages.length > 1 ? (
          <div className="fd__forms" role="tablist" aria-label="Form">
            {pages.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={item.id === page.id}
                className={item.id === page.id ? "is-active" : ""}
                onClick={() => {
                  setPageId(item.id);
                  setOpenMoves(new Set());
                }}
              >
                {pageLabel(item)}
              </button>
            ))}
          </div>
        ) : null}

        <div className="fd__tools">
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="nair, usmash, splat bomb…"
            aria-label="Filter moves"
          />
          <label className="fd__toggle">
            <input
              type="checkbox"
              checked={idHitboxes}
              onChange={(event) => setIdHitboxes(event.target.checked)}
            />
            Hitbox IDs
          </label>
        </div>

        <nav className="fd__jump" aria-label="Sections">
          {groups.map((group) => (
            <button
              key={group.id}
              type="button"
              onClick={() =>
                sections.current[group.id]?.scrollIntoView({ behavior: "smooth", block: "start" })
              }
            >
              {group.label}
            </button>
          ))}
        </nav>

        {total === 0 ? <p className="fd__empty">No moves match that filter.</p> : null}

        {groups.map((group) => (
          <section
            key={group.id}
            className="fd__section"
            ref={(node) => {
              sections.current[group.id] = node;
            }}
          >
            <h3>{group.label}</h3>
            {group.columns.length === 0 ? (
              <GifGrid
                moves={group.moves}
                idHitboxes={idHitboxes}
                openMoves={openMoves}
                onToggle={toggleMove}
              />
            ) : (
              <MoveTable
                group={group}
                idHitboxes={idHitboxes}
                openMoves={openMoves}
                onToggle={toggleMove}
              />
            )}
          </section>
        ))}

        {page.stats.length > 0 && !query ? (
          <section className="fd__section">
            <h3>Stats</h3>
            <dl className="fd__stats">
              {page.stats
                .filter((row) => row.value)
                .map((row) => (
                  <div key={row.key}>
                    <dt>{row.key}</dt>
                    <dd>{row.value}</dd>
                  </div>
                ))}
            </dl>
          </section>
        ) : null}
      </article>
    </div>
  );
}

function MoveTable({
  group,
  idHitboxes,
  openMoves,
  onToggle,
}: {
  group: Group;
  idHitboxes: boolean;
  openMoves: Set<number>;
  onToggle: (id: number) => void;
}) {
  return (
    <div className="fd__scroll">
      <table className="fd__table">
        <thead>
          <tr>
            <th scope="col">Move</th>
            {group.columns.map((column) => (
              <th key={column.key} scope="col" className={column.key === "notes" ? "fd__notes-col" : ""}>
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {group.moves.map((move) => {
            const gifs = frameMoveGifs(move, idHitboxes);
            const open = openMoves.has(move.id);
            return (
              <Fragment key={move.id}>
                <tr className={open ? "is-open" : ""}>
                  <th scope="row">
                    {gifs.length > 0 ? (
                      <button
                        type="button"
                        className="fd__name"
                        aria-expanded={open}
                        onClick={() => onToggle(move.id)}
                      >
                        <span className="fd__caret" aria-hidden="true">
                          {open ? "▾" : "▸"}
                        </span>
                        {move.name}
                      </button>
                    ) : (
                      <span className="fd__name fd__name--plain">{move.name}</span>
                    )}
                  </th>
                  {group.columns.map((column) => (
                    <td
                      key={column.key}
                      className={column.key === "notes" ? "fd__notes-col" : ""}
                    >
                      {move[column.key] || "—"}
                    </td>
                  ))}
                </tr>
                {open ? (
                  <tr className="fd__gif-row">
                    <td colSpan={group.columns.length + 1}>
                      <Hitboxes move={move} gifs={gifs} />
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Hitboxes({ move, gifs }: { move: FrameMove; gifs: FrameAsset[] }) {
  return (
    <div className="fd__gifs">
      {gifs.map((asset) => (
        <GifFramePlayer
          key={asset.id}
          src={asset.url}
          alt={`${move.name}${asset.label ? ` ${asset.label}` : ""} hitbox`}
          caption={asset.label}
        />
      ))}
    </div>
  );
}

/** Misc Info entries (ledge grab/hang/roll, getups) carry GIFs but no frame columns. */
function GifGrid({
  moves,
  idHitboxes,
  openMoves,
  onToggle,
}: {
  moves: FrameMove[];
  idHitboxes: boolean;
  openMoves: Set<number>;
  onToggle: (id: number) => void;
}) {
  return (
    <div className="fd__cards">
      {moves.map((move) => {
        const gifs = frameMoveGifs(move, idHitboxes);
        const open = openMoves.has(move.id);
        return (
          <section key={move.id} className={`fd__card${open ? " is-open" : ""}`}>
            <h4>
              {gifs.length > 0 ? (
                <button
                  type="button"
                  className="fd__name"
                  aria-expanded={open}
                  onClick={() => onToggle(move.id)}
                >
                  <span className="fd__caret" aria-hidden="true">
                    {open ? "▾" : "▸"}
                  </span>
                  {move.name}
                  <span className="fd__count">
                    {gifs.length} {gifs.length === 1 ? "gif" : "gifs"}
                  </span>
                </button>
              ) : (
                move.name
              )}
            </h4>
            {move.notes ? <p className="fd__card-notes">{move.notes}</p> : null}
            {open && gifs.length > 0 ? <Hitboxes move={move} gifs={gifs} /> : null}
          </section>
        );
      })}
    </div>
  );
}
