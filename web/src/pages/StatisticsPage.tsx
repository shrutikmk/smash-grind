import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import PracticeLab from "../components/PracticeLab";
import StatsH2HDialog from "../components/StatsH2HDialog";
import { fighterHeadSrc } from "../data/fighters";
import {
  fetchCharacterWinrates,
  fetchPlayerWinrates,
  formatSyncedAt,
  formatWinrate,
  setPlayerPinned,
  startStatsSync,
  type CharacterWinrate,
  type CharacterWinratesPayload,
  type PlayerWinrate,
  type PlayerWinratesPayload,
} from "../lib/stats";
import "./StatisticsPage.css";

type Tab = "characters" | "players";
type SortId = "best" | "worst" | "most" | "least" | "name";

const SORTS: { id: SortId; label: string }[] = [
  { id: "best", label: "Best winrate" },
  { id: "worst", label: "Worst winrate" },
  { id: "most", label: "Most sets" },
  { id: "least", label: "Fewest sets" },
  { id: "name", label: "Name" },
];

function parseSort(value: string | null): SortId {
  return SORTS.some((row) => row.id === value) ? (value as SortId) : "best";
}

function compareRows<T extends { winrate: number; sets: number; name: string }>(sort: SortId) {
  return (a: T, b: T) => {
    if (sort === "best") {
      if (a.winrate !== b.winrate) return b.winrate - a.winrate;
      if (a.sets !== b.sets) return b.sets - a.sets;
    } else if (sort === "worst") {
      if (a.winrate !== b.winrate) return a.winrate - b.winrate;
      if (a.sets !== b.sets) return b.sets - a.sets;
    } else if (sort === "most") {
      if (a.sets !== b.sets) return b.sets - a.sets;
      if (a.winrate !== b.winrate) return b.winrate - a.winrate;
    } else if (sort === "least") {
      if (a.sets !== b.sets) return a.sets - b.sets;
      if (a.winrate !== b.winrate) return b.winrate - a.winrate;
    }
    return a.name.localeCompare(b.name);
  };
}

function headSrc(slug: string): string {
  return fighterHeadSrc(slug);
}

function record(row: { wins: number; losses: number }): string {
  return `${row.wins}–${row.losses}`;
}

function PinIcon({ on }: { on: boolean }) {
  return (
    <svg viewBox="0 0 16 16" fill={on ? "currentColor" : "none"} aria-hidden="true">
      <path
        d="M8.8 1.8 14 7l-1.1 1.1-1.5-.3-3.4 3.4V14l-1.2-2.4L4.2 14 2 11.8l2.4-2.6L2 8l2.8-.8 3.4-3.4-.3-1.5L8.8 1.8Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CharacterRow({
  row,
  rank,
  onOpen,
}: {
  row: CharacterWinrate;
  rank: number | null;
  onOpen: () => void;
}) {
  const [broken, setBroken] = useState(false);
  const thin = row.sets < 3;
  return (
    <li className={`stats-row ${thin ? "stats-row--thin" : ""} ${row.slug === "unknown" ? "stats-row--unknown" : ""}`}>
      <span className="stats-row__rank">{rank == null ? "—" : rank}</span>
      <span className="stats-row__art">
        {broken || row.slug === "unknown" ? (
          <span className="stats-row__mono">{row.name.slice(0, 2)}</span>
        ) : (
          <img src={headSrc(row.slug)} alt="" width={40} height={40} onError={() => setBroken(true)} />
        )}
      </span>
      <div className="stats-row__who">
        <button type="button" className="stats-row__name" onClick={onOpen}>
          {row.name}
        </button>
        <span>
          {row.sets} set{row.sets === 1 ? "" : "s"}
          {row.inferred ? ` · ${row.inferred} inferred` : ""}
        </span>
      </div>
      <div className="stats-row__bar" aria-hidden="true">
        <span
          className="stats-row__fill"
          style={{
            width: `${Math.max(4, Math.round(row.winrate * 100))}%`,
            opacity: thin ? 0.45 : 1,
          }}
        />
      </div>
      <span className="stats-row__record">{record(row)}</span>
      <span className="stats-row__rate">{formatWinrate(row.winrate)}</span>
    </li>
  );
}

function PlayerRow({
  row,
  rank,
  onOpen,
  onPin,
}: {
  row: PlayerWinrate;
  rank: number | null;
  onOpen: () => void;
  onPin: () => void;
}) {
  const [broken, setBroken] = useState(false);
  const thin = row.sets < 3;
  const slug = row.character?.slug;
  return (
    <li className={`stats-row stats-row--player ${thin ? "stats-row--thin" : ""}`}>
      <button
        type="button"
        className={`stats-row__pin ${row.pinned ? "is-on" : ""}`}
        aria-pressed={row.pinned}
        aria-label={row.pinned ? `Unpin ${row.name}` : `Pin ${row.name}`}
        onClick={onPin}
      >
        <PinIcon on={row.pinned} />
      </button>
      <span className="stats-row__rank">{rank == null ? "—" : rank}</span>
      <span className="stats-row__art">
        {!slug || broken ? (
          <span className="stats-row__mono">{row.name.slice(0, 2)}</span>
        ) : (
          <img src={headSrc(slug)} alt="" width={40} height={40} onError={() => setBroken(true)} />
        )}
      </span>
      <div className="stats-row__who">
        <button type="button" className="stats-row__name" onClick={onOpen}>
          {row.name}
        </button>
        <span>
          {row.sets} set{row.sets === 1 ? "" : "s"}
          {row.character ? ` · ${row.character.name}` : ""}
        </span>
      </div>
      <div className="stats-row__bar" aria-hidden="true">
        <span
          className="stats-row__fill"
          style={{
            width: `${Math.max(4, Math.round(row.winrate * 100))}%`,
            opacity: thin ? 0.45 : 1,
          }}
        />
      </div>
      <span className="stats-row__record">{record(row)}</span>
      <span className="stats-row__rate">{formatWinrate(row.winrate)}</span>
    </li>
  );
}

export default function StatisticsPage() {
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get("tab") === "players" ? "players" : "characters";
  const sort = parseSort(params.get("sort"));
  const vs = params.get("vs") || "";
  const vsChar = params.get("char") || "";
  const [chars, setChars] = useState<CharacterWinratesPayload | null>(null);
  const [players, setPlayers] = useState<PlayerWinratesPayload | null>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const payload = tab === "players" ? players : chars;
  const running = busy || payload?.sync.status === "running";

  async function load() {
    const [nextChars, nextPlayers] = await Promise.all([fetchCharacterWinrates(), fetchPlayerWinrates()]);
    setChars(nextChars);
    setPlayers(nextPlayers);
    return nextChars;
  }

  useEffect(() => {
    let cancelled = false;
    let timer = 0;

    async function tick(startIfEmpty = false) {
      try {
        const next = await load();
        if (cancelled) return;
        setError("");
        const syncing = next.sync.status === "running";
        const empty = next.summary.sets === 0 && !next.syncedAt;
        if (startIfEmpty && empty && !syncing) {
          setBusy(true);
          await startStatsSync();
          if (!cancelled) timer = window.setTimeout(() => void tick(), 800);
          return;
        }
        setBusy(syncing);
        if (syncing) timer = window.setTimeout(() => void tick(), 1000);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      }
    }

    void tick(true);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  async function onSync(refresh: boolean, deep = false) {
    setBusy(true);
    setError("");
    try {
      await startStatsSync({ refresh, deep });
      const poll = async () => {
        const next = await load();
        if (next.sync.status === "running") {
          window.setTimeout(() => void poll(), 1000);
          return;
        }
        setBusy(false);
        if (next.sync.status === "error") setError(next.sync.error || next.sync.message);
      };
      await poll();
    } catch (err) {
      setBusy(false);
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  function setTab(next: Tab) {
    const copy = new URLSearchParams(params);
    if (next === "characters") copy.delete("tab");
    else copy.set("tab", next);
    if (next !== "players") copy.delete("vs");
    if (next !== "characters") copy.delete("char");
    setParams(copy, { replace: true });
  }

  function setSort(next: SortId) {
    const copy = new URLSearchParams(params);
    if (next === "best") copy.delete("sort");
    else copy.set("sort", next);
    setParams(copy, { replace: true });
  }

  function openPlayer(id: string) {
    const copy = new URLSearchParams(params);
    copy.set("tab", "players");
    copy.set("vs", id);
    copy.delete("char");
    setParams(copy, { replace: true });
  }

  function openCharacter(slug: string) {
    const copy = new URLSearchParams(params);
    copy.delete("tab");
    copy.delete("vs");
    copy.set("char", slug);
    setParams(copy, { replace: true });
  }

  function closeH2H() {
    const copy = new URLSearchParams(params);
    copy.delete("vs");
    copy.delete("char");
    setParams(copy, { replace: true });
  }

  async function onPin(row: PlayerWinrate) {
    try {
      await setPlayerPinned(row.id, !row.pinned);
      setPlayers(await fetchPlayerWinrates());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  const q = query.trim().toLowerCase();
  const filteredPlayers = useMemo(() => {
    const list = [...(players?.players ?? [])];
    const filtered = q
      ? list.filter(
          (row) =>
            row.name.toLowerCase().includes(q) ||
            row.gamerTag.toLowerCase().includes(q) ||
            row.prefix.toLowerCase().includes(q),
        )
      : list;
    return filtered.sort(compareRows(sort));
  }, [players, q, sort]);

  const filteredPinned = useMemo(() => {
    const list = players?.pinned ?? [];
    if (!q) return list;
    return list.filter(
      (row) =>
        row.name.toLowerCase().includes(q) ||
        row.gamerTag.toLowerCase().includes(q) ||
        row.prefix.toLowerCase().includes(q),
    );
  }, [players, q]);

  const charRows = useMemo(() => [...(chars?.characters ?? [])].sort(compareRows(sort)), [chars, sort]);
  const tag = chars?.player?.gamerTag || players?.player?.gamerTag || "";
  const syncMsg = payload?.sync.message || "";
  const sortLabel = SORTS.find((row) => row.id === sort)?.label ?? "Best winrate";

  return (
    <div className="stats">
      <header className="stats__bar">
        <Link className="stats__back" to="/">
          ← Home
        </Link>
        <div className="stats__brand">
          <h1>Practice</h1>
          <p>{tag ? `${tab === "players" ? "vs players" : "vs characters"} · ${tag}` : "personal grind"}</p>
        </div>
        <div className="stats__actions">
          <button
            type="button"
            className="stats__sync"
            disabled={running}
            onClick={() => void onSync(Boolean(chars?.syncedAt || players?.syncedAt))}
          >
            {running ? "Syncing…" : chars?.syncedAt || players?.syncedAt ? "Refresh sets" : "Sync start.gg"}
          </button>
          <button
            type="button"
            className="stats__sync"
            disabled={running}
            title="Read every opponent's full start.gg history. Pages are cached; the job resumes after a restart."
            onClick={() => void onSync(false, true)}
          >
            Fill characters
          </button>
        </div>
      </header>

      <main className="stats__main">
        <div className="stats__desk">
          <PracticeLab />
          <div className="stats__content">
        <section className="stats__intro">
          <p className="stats__kicker">{tab === "players" ? "Winrate vs players" : "Winrate vs characters"}</p>
          <h2>Where the grind is leaking</h2>
          <p>
            {tab === "players"
              ? `Ultimate singles against everyone in your start.gg history, sorted by ${sortLabel.toLowerCase()}. Pin rivals to keep them at the top. Click a name for the full set history.`
              : `Ultimate singles from your start.gg history, sorted by ${sortLabel.toLowerCase()}. Click a name for the set history against that character. When a TO did not report characters, Fill characters walks that opponent's full start.gg history and assigns their most-played character.`}
          </p>
          {chars?.syncedAt || chars?.summary.sets ? (
            <p className="stats__meta">
              {formatSyncedAt(chars.syncedAt)}
              {chars.summary.sets
                ? ` · ${chars.summary.sets} sets · ${chars.summary.tournaments} tournaments · ${chars.summary.opponents} opponents`
                : ""}
              {tab === "characters" && chars.summary.inferred ? ` · ${chars.summary.inferred} inferred` : ""}
              {tab === "characters" && chars.summary.unknown ? ` · ${chars.summary.unknown} unknown` : ""}
              {tab === "players"
                ? ` · ${(players?.players ?? []).filter((row) => !row.character).length} without a character`
                : ""}
              {payload?.sync.cache
                ? ` · cache ${payload.sync.cache.complete} done / ${payload.sync.cache.pending} in progress · ${payload.sync.cache.pages} pages`
                : ""}
            </p>
          ) : null}
          {running && syncMsg ? <p className="stats__progress">{syncMsg}</p> : null}
          {error ? <p className="stats__error">{error}</p> : null}
        </section>

        <div className="stats__toolbar">
          <nav className="stats__tabs" aria-label="Practice views">
            <button type="button" className={tab === "characters" ? "is-on" : ""} onClick={() => setTab("characters")}>
              Characters
            </button>
            <button type="button" className={tab === "players" ? "is-on" : ""} onClick={() => setTab("players")}>
              Players
            </button>
          </nav>
          <nav className="stats__sort" aria-label="Sort list">
            {SORTS.map((row) => (
              <button
                key={row.id}
                type="button"
                className={sort === row.id ? "is-on" : ""}
                onClick={() => setSort(row.id)}
              >
                {row.label}
              </button>
            ))}
          </nav>
        </div>

        {tab === "characters" ? (
          <>
            {!charRows.length && !chars?.unknown && !running ? (
              <section className="stats__placeholder" aria-labelledby="stats-empty-title">
                <p className="stats__kicker">No sets yet</p>
                <h2 id="stats-empty-title">Pull your start.gg history</h2>
                <p>
                  Sync uses <code>STARTGG_API_TOKEN</code> and <code>SMASH_GRIND_STARTGG_USER</code> from
                  your <code>.env</code>. First run can take a few minutes while opponent history is
                  cached locally.
                </p>
              </section>
            ) : null}
            {charRows.length ? (
              <ol className="stats__list" aria-label="Winrate vs characters">
                {charRows.map((row, index) => (
                  <CharacterRow key={row.slug} row={row} rank={index + 1} onOpen={() => openCharacter(row.slug)} />
                ))}
                {chars?.unknown ? (
                  <CharacterRow row={chars.unknown} rank={null} onOpen={() => openCharacter(chars.unknown.slug)} />
                ) : null}
              </ol>
            ) : null}
          </>
        ) : (
          <>
            <label className="stats__search">
              <span className="visually-hidden">Filter players</span>
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Filter players…"
                autoComplete="off"
              />
            </label>
            {filteredPinned.length ? (
              <section className="stats__block">
                <h3>Pinned players</h3>
                <ol className="stats__list" aria-label="Pinned players">
                  {filteredPinned.map((row) => (
                    <PlayerRow
                      key={`pin-${row.id}`}
                      row={row}
                      rank={null}
                      onOpen={() => openPlayer(row.id)}
                      onPin={() => void onPin(row)}
                    />
                  ))}
                </ol>
              </section>
            ) : null}
            <section className="stats__block">
              <h3>All players</h3>
              {filteredPlayers.length ? (
                <ol className="stats__list" aria-label="Winrate vs players">
                  {filteredPlayers.map((row, index) => (
                    <PlayerRow
                      key={row.id}
                      row={row}
                      rank={index + 1}
                      onOpen={() => openPlayer(row.id)}
                      onPin={() => void onPin(row)}
                    />
                  ))}
                </ol>
              ) : (
                <p className="stats__empty">
                  {players?.players.length ? "No players match that filter." : "No player sets yet. Sync start.gg first."}
                </p>
              )}
            </section>
          </>
        )}
          </div>
        </div>
      </main>
      {vs ? <StatsH2HDialog playerId={vs} onClose={closeH2H} /> : null}
      {!vs && vsChar ? <StatsH2HDialog characterSlug={vsChar} onClose={closeH2H} /> : null}
    </div>
  );
}
