import { useEffect, useMemo, useRef, useState } from "react";
import { fighterFromName, fighterHeadSrc, type Fighter } from "../data/fighters";
import { getMain, type MainSlug } from "../data/mains";
import {
  fetchMatchupCatalog,
  formatCatalogDate,
  libraryHasYoutube,
  type CatalogPlayer,
  type CatalogPlayerOption,
  type CatalogVod,
} from "../lib/catalog";
import { textMatchesQuery } from "../lib/romaji";
import type { Vod } from "../lib/vods";
import "./MatchupVods.css";

const DEFAULT_LIMIT = 10;

type Props = {
  main: MainSlug;
  vsSlug: string;
  vsName: string;
  library: Vod[];
  onAdd: (vod: CatalogVod) => void;
};

export default function MatchupVods({ main, vsSlug, vsName, library, onAdd }: Props) {
  const mainName = getMain(main)?.name ?? main;
  const [items, setItems] = useState<CatalogVod[]>([]);
  const [players, setPlayers] = useState<{ id: number; name: string; count: number }[]>([]);
  const [total, setTotal] = useState(0);
  const [newestUpload, setNewestUpload] = useState<number | null>(null);
  const [archiveTotal, setArchiveTotal] = useState(0);
  const [youtubeTotal, setYoutubeTotal] = useState(0);
  const [startggTotal, setStartggTotal] = useState(0);
  const [searching, setSearching] = useState(false);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [playerQuery, setPlayerQuery] = useState("");
  const [selectedPlayers, setSelectedPlayers] = useState<Set<number>>(new Set());
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [playerOpen, setPlayerOpen] = useState(false);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [limit, setLimit] = useState(DEFAULT_LIMIT);
  const playerBox = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    setStatus("loading");
    setError("");
    setSelectedPlayers(new Set());
    setPlayerQuery("");
    setFromDate("");
    setToDate("");
    setLimit(DEFAULT_LIMIT);
    setMenuId(null);
    fetchMatchupCatalog(main, vsSlug)
      .then((payload) => {
        if (cancelled) return;
        setItems(payload.items);
        setPlayers(payload.players);
        setTotal(payload.total);
        setArchiveTotal(payload.archiveTotal);
        setYoutubeTotal(payload.youtubeTotal);
        setStartggTotal(payload.startggTotal || 0);
        setNewestUpload(payload.newestUpload);
        setStatus("ready");
      })
      .catch((err) => {
        if (cancelled) return;
        setItems([]);
        setPlayers([]);
        setTotal(0);
        setArchiveTotal(0);
        setYoutubeTotal(0);
        setStartggTotal(0);
        setNewestUpload(null);
        setStatus("error");
        setError(err instanceof Error ? err.message : "Could not load matchup VODs");
      });
    return () => {
      cancelled = true;
    };
  }, [main, vsSlug]);

  useEffect(() => {
    const q = playerQuery.trim();
    if (status !== "ready" || q.length < 2) {
      setSearching(false);
      return;
    }
    let cancelled = false;
    const handle = window.setTimeout(() => {
      setSearching(true);
      fetchMatchupCatalog(main, vsSlug, { query: q })
        .then((payload) => {
          if (cancelled) return;
          setItems((current) => mergeCatalogVods(payload.items, current));
          setPlayers((current) => mergePlayerOptions(payload.players, current));
          setArchiveTotal((n) => Math.max(n, payload.archiveTotal));
          setYoutubeTotal((n) => Math.max(n, payload.youtubeTotal));
          setStartggTotal((n) => Math.max(n, payload.startggTotal || 0));
          setNewestUpload((current) =>
            payload.newestUpload ? Math.max(current || 0, payload.newestUpload) : current,
          );
          setTotal((n) => Math.max(n, payload.total));
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 400);
    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [main, vsSlug, playerQuery, status]);

  useEffect(() => {
    if (!playerOpen && !menuId) return;
    function onDoc(event: MouseEvent) {
      const target = event.target as Node | null;
      if (playerOpen && playerBox.current && target && !playerBox.current.contains(target)) {
        setPlayerOpen(false);
      }
      if (menuId) {
        const root = document.querySelector(`[data-catalog-menu="${menuId}"]`);
        if (root && target && !root.contains(target)) setMenuId(null);
      }
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setPlayerOpen(false);
        setMenuId(null);
      }
    }
    document.addEventListener("mousedown", onDoc);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      window.removeEventListener("keydown", onKey);
    };
  }, [playerOpen, menuId]);

  const filtered = useMemo(() => {
    const fromMs = fromDate ? Date.parse(`${fromDate}T00:00:00`) : null;
    const toMs = toDate ? Date.parse(`${toDate}T23:59:59.999`) : null;
    const query = playerQuery.trim();
    return items.filter((vod) => {
      if (selectedPlayers.size > 0 && !vod.players.some((player) => selectedPlayers.has(player.id))) {
        return false;
      }
      if (selectedPlayers.size === 0 && query) {
        const hit =
          vod.players.some((player) => textMatchesQuery(player.name, query)) ||
          textMatchesQuery(vod.title, query) ||
          textMatchesQuery(vod.tournament, query);
        if (!hit) return false;
      }
      if (fromMs != null && Number.isFinite(fromMs) && vod.uploadedAt < fromMs) return false;
      if (toMs != null && Number.isFinite(toMs) && vod.uploadedAt > toMs) return false;
      return true;
    });
  }, [items, selectedPlayers, fromDate, toDate, playerQuery]);

  const visible = filtered.slice(0, limit);
  const playerHits = players.filter((player) => textMatchesQuery(player.name, playerQuery));
  const playerLabel =
    selectedPlayers.size === 0
      ? "All players"
      : selectedPlayers.size === 1
        ? (players.find((player) => selectedPlayers.has(player.id))?.name ?? "1 player")
        : `${selectedPlayers.size} players`;

  function togglePlayer(id: number) {
    setSelectedPlayers((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setLimit(DEFAULT_LIMIT);
  }

  return (
    <section className="catalog">
      <header className="catalog__head">
        <div>
          <p className="catalog__kicker">Suggested matchup</p>
          <h2>
            {mainName} vs {vsName}
          </h2>
          <p className="catalog__meta">
            {status === "loading"
              ? "Loading Smasharchives…"
              : status === "error"
                ? error
                : `${Math.min(DEFAULT_LIMIT, filtered.length)} of ${filtered.length} shown${
                    startggTotal ? ` · ${startggTotal} start.gg` : ""
                  }${youtubeTotal ? ` · ${youtubeTotal} YouTube` : ""}${
                    archiveTotal ? ` · ${archiveTotal} in Smasharchives` : ` · ${total} in archive`
                  }${
                    newestUpload ? ` · through ${formatCatalogDate(newestUpload)}` : ""
                  }${searching ? " · searching…" : ""}`}
          </p>
        </div>
      </header>

      {status === "ready" ? (
        <div className="catalog__filters">
          <div className="catalog__player" ref={playerBox}>
            <button
              type="button"
              className={`catalog__filter${selectedPlayers.size ? " is-on" : ""}`}
              aria-expanded={playerOpen}
              onClick={() => setPlayerOpen((open) => !open)}
            >
              Players · {playerLabel}
            </button>
            {playerOpen ? (
              <div className="catalog__pop" role="dialog" aria-label="Filter players">
                <input
                  type="search"
                  value={playerQuery}
                  placeholder="shirayuki or シラユキ"
                  spellCheck={false}
                  onChange={(event) => setPlayerQuery(event.target.value)}
                />
                <ul>
                  {playerHits.length === 0 ? (
                    <li className="catalog__empty-row">
                      {searching ? "Searching…" : "No players match"}
                    </li>
                  ) : (
                    playerHits.map((player) => (
                      <li key={player.id}>
                        <label>
                          <input
                            type="checkbox"
                            checked={selectedPlayers.has(player.id)}
                            onChange={() => togglePlayer(player.id)}
                          />
                          <span>{player.name}</span>
                          <em>{player.count}</em>
                        </label>
                      </li>
                    ))
                  )}
                </ul>
                {selectedPlayers.size > 0 ? (
                  <button type="button" className="catalog__clear" onClick={() => setSelectedPlayers(new Set())}>
                    Clear
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
          <label className="catalog__search">
            <span>Search</span>
            <input
              type="search"
              value={playerQuery}
              placeholder="Player or YouTube query"
              spellCheck={false}
              onChange={(event) => {
                setPlayerQuery(event.target.value);
                setLimit(DEFAULT_LIMIT);
              }}
            />
          </label>
          <label className="catalog__date">
            <span>From</span>
            <input
              type="date"
              value={fromDate}
              onChange={(event) => {
                setFromDate(event.target.value);
                setLimit(DEFAULT_LIMIT);
              }}
            />
          </label>
          <label className="catalog__date">
            <span>To</span>
            <input
              type="date"
              value={toDate}
              onChange={(event) => {
                setToDate(event.target.value);
                setLimit(DEFAULT_LIMIT);
              }}
            />
          </label>
        </div>
      ) : null}

      {status === "loading" ? <p className="catalog__status">Fetching {mainName} vs {vsName} VODs…</p> : null}
      {status === "error" ? <p className="catalog__status is-error">{error}</p> : null}
      {status === "ready" && filtered.length === 0 ? (
        <p className="catalog__status">No VODs match those filters.</p>
      ) : null}

      {status === "ready" && visible.length > 0 ? (
        <ul className="catalog__list">
          {visible.map((vod) => (
            <li key={vod.id}>
              <CatalogCard
                vod={vod}
                added={libraryHasYoutube(
                  library.flatMap((item) => [item.url, item.embedUrl]),
                  vod.id,
                )}
                menuOpen={menuId === vod.id}
                onToggleMenu={() => setMenuId((current) => (current === vod.id ? null : vod.id))}
                onAdd={() => {
                  onAdd(vod);
                  setMenuId(null);
                }}
              />
            </li>
          ))}
        </ul>
      ) : null}

      {status === "ready" && filtered.length > limit ? (
        <button type="button" className="catalog__more" onClick={() => setLimit(filtered.length)}>
          Show all {filtered.length}
        </button>
      ) : null}

      <p className="catalog__credit">
        Player search uses start.gg set VODs (same source as{" "}
        <a href="https://www.supermajor.gg" target="_blank" rel="noreferrer">
          Supermajor
        </a>
        ), YouTube title search for sets TOs did not link, and the{" "}
        <a href="https://smasharchives.com" target="_blank" rel="noreferrer">
          Smasharchives
        </a>{" "}
        index (through late 2023). Cached locally. Type a tag in English or kana — shirayuki matches シラユキ.
      </p>
    </section>
  );
}

function CatalogCard({
  vod,
  added,
  menuOpen,
  onToggleMenu,
  onAdd,
}: {
  vod: CatalogVod;
  added: boolean;
  menuOpen: boolean;
  onToggleMenu: () => void;
  onAdd: () => void;
}) {
  return (
    <article className={`catalog-card${added ? " is-added" : ""}`}>
      <a className="catalog-card__thumb" href={vod.url} target="_blank" rel="noreferrer">
        <img src={vod.thumbnail} alt="" />
      </a>
      <div className="catalog-card__body">
        <p className="catalog-card__round">
          {[vod.round, vod.tournament].filter(Boolean).join(" · ") || "Match"}
          {vod.source === "startgg" ? <span className="catalog-card__src">start.gg</span> : null}
          {vod.source === "youtube" ? <span className="catalog-card__src">YouTube</span> : null}
          {vod.source === "smasharchives" ? <span className="catalog-card__src">Archive</span> : null}
        </p>
        <ul className="catalog-card__players">
          {vod.players.map((player) => (
            <li key={`${player.id}-${player.name}`}>
              <PlayerRow player={player} />
            </li>
          ))}
        </ul>
        <p className="catalog-card__date">{formatCatalogDate(vod.uploadedAt)}</p>
      </div>
      <div className="catalog-card__tools" data-catalog-menu={vod.id}>
        <button type="button" className="catalog-card__add" onClick={onToggleMenu} aria-expanded={menuOpen}>
          {added ? "Added" : "Add"}
        </button>
        {menuOpen ? (
          <div className="catalog-card__menu" role="menu">
            {added ? null : (
              <button type="button" role="menuitem" onClick={onAdd}>
                Add to film study
              </button>
            )}
            <a href={vod.url} target="_blank" rel="noreferrer" role="menuitem">
              Open on YouTube
            </a>
          </div>
        ) : null}
      </div>
    </article>
  );
}

function PlayerRow({ player }: { player: CatalogPlayer }) {
  const heads = player.characters
    .map((character) => fighterFromName(character.name))
    .filter((fighter): fighter is Fighter => Boolean(fighter));
  return (
    <span className="catalog-card__player">
      <span className="catalog-card__heads">
        {(heads.length ? heads : [null]).map((fighter, index) =>
          fighter ? (
            <img key={fighter.slug} src={fighterHeadSrc(fighter.slug)} alt="" />
          ) : (
            <span key={index} className="catalog-card__head-empty" />
          ),
        )}
      </span>
      <span>{player.name}</span>
    </span>
  );
}

function mergeCatalogVods(incoming: CatalogVod[], current: CatalogVod[]): CatalogVod[] {
  const seen = new Set<string>();
  const out: CatalogVod[] = [];
  for (const vod of [...incoming, ...current]) {
    if (!vod.id || seen.has(vod.id)) continue;
    seen.add(vod.id);
    out.push(vod);
  }
  out.sort((a, b) => b.uploadedAt - a.uploadedAt);
  return out;
}

function mergePlayerOptions(
  incoming: CatalogPlayerOption[],
  current: CatalogPlayerOption[],
): CatalogPlayerOption[] {
  const byId = new Map<number, CatalogPlayerOption>();
  for (const player of [...current, ...incoming]) {
    const existing = byId.get(player.id);
    if (existing) {
      byId.set(player.id, {
        ...existing,
        name: player.name || existing.name,
        count: Math.max(existing.count, player.count),
      });
    } else {
      byId.set(player.id, player);
    }
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id);
}
