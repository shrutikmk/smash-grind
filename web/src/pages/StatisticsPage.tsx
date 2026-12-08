import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import DeskNav from "../components/DeskNav";
import ModeRail from "../components/ModeRail";
import PracticeDesk from "../components/PracticeDesk";
import StatsActivity from "../components/StatsActivity";
import StatsH2HDialog from "../components/StatsH2HDialog";
import { fighterHeadSrc, getFighter } from "../data/fighters";
import { DEFAULT_MAIN, getMain, parseMainSlug, type MainSlug } from "../data/mains";
import {
  fetchCharacterWinrates,
  fetchPlayerWinrates,
  formatWinrate,
  parseStatsFilters,
  rangeIsYear,
  setPlayerPinned,
  startStatsSync,
  type CharacterWinrate,
  type CharacterWinratesPayload,
  type PlayerWinrate,
  type PlayerWinratesPayload,
  type StatsSync,
  type VenueFilter,
} from "../lib/stats";
import "./StatisticsPage.css";

type SortId = "worst" | "least";

const VENUES: { id: VenueFilter; label: string }[] = [
  { id: "online", label: "Online" },
  { id: "offline", label: "Offline" },
  { id: "all", label: "All" },
];

/** A player winrate only counts once there are more than this many sets. */
const MIN_PLAYER_SETS = 3;

function parseMain(value: string | null): MainSlug {
  return parseMainSlug(value || "") ?? DEFAULT_MAIN;
}

function practiceHref(base: string, params: URLSearchParams, patch: Record<string, string | null>): string {
  const copy = new URLSearchParams(params);
  copy.delete("view");
  for (const [key, value] of Object.entries(patch)) {
    if (value == null || value === "") copy.delete(key);
    else copy.set(key, value);
  }
  const qs = copy.toString();
  return qs ? `${base}?${qs}` : base;
}

function compareRows<T extends { winrate: number; sets: number; name: string }>(sort: SortId) {
  return (a: T, b: T) => {
    if (sort === "worst") {
      if (a.winrate !== b.winrate) return a.winrate - b.winrate;
      if (a.sets !== b.sets) return b.sets - a.sets;
    } else if (a.sets !== b.sets) {
      return a.sets - b.sets;
    } else if (a.winrate !== b.winrate) {
      return b.winrate - a.winrate;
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

function WinMeter({
  wins,
  losses,
  winrate,
  thin,
}: {
  wins: number;
  losses: number;
  winrate: number;
  thin: boolean;
}) {
  const sets = wins + losses;
  return (
    <div
      className={`stats-winmeter ${thin ? "is-thin" : ""}`}
      title={`${record({ wins, losses })} · ${sets} set${sets === 1 ? "" : "s"}`}
      role="meter"
      aria-label={`${formatWinrate(winrate)} winrate, ${record({ wins, losses })}`}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(winrate * 100)}
    >
      <div className="stats-winmeter__track">
        {sets ? (
          <>
            <span className="stats-winmeter__wins" style={{ flexGrow: wins }} />
            <span className="stats-winmeter__losses" style={{ flexGrow: losses }} />
          </>
        ) : null}
      </div>
      <span className="stats-winmeter__label">{formatWinrate(winrate)}</span>
    </div>
  );
}

function ProgressMeter({
  label,
  value,
  max,
}: {
  label: string;
  value: number;
  max: number;
}) {
  const safeMax = Math.max(0, max);
  const pct = safeMax ? Math.round((Math.min(value, safeMax) / safeMax) * 100) : 0;
  return (
    <div
      className="stats-progress"
      title={`${value} / ${safeMax}`}
      role="meter"
      aria-label={`${label} ${value} of ${safeMax}`}
      aria-valuemin={0}
      aria-valuemax={safeMax || 100}
      aria-valuenow={Math.min(value, safeMax)}
    >
      <div className="stats-progress__head">
        <span>{label}</span>
        <span>{pct}%</span>
      </div>
      <div className="stats-progress__track">
        <span className="stats-progress__fill" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function SyncMeters({ sync }: { sync: StatsSync }) {
  const opponentsMax = sync.opponentsQueued;
  const pageMax = sync.currentTotalPages ?? 0;
  const cacheTotal = (sync.cache?.complete ?? 0) + (sync.cache?.pending ?? 0);
  const opponentLabel = sync.currentOpponent
    ? `Opponent · ${sync.currentOpponent}`
    : "Opponents";
  if (!opponentsMax && !pageMax && !cacheTotal) return null;
  return (
    <div className="stats__meters">
      {opponentsMax ? (
        <ProgressMeter label="Opponents" value={sync.opponentsFetched} max={opponentsMax} />
      ) : null}
      {pageMax ? (
        <ProgressMeter label={opponentLabel} value={sync.currentPage ?? 0} max={pageMax} />
      ) : null}
      {cacheTotal ? (
        <ProgressMeter label="Cache" value={sync.cache?.complete ?? 0} max={cacheTotal} />
      ) : null}
    </div>
  );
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
    <li className={`stats-row stats-row--board ${thin ? "stats-row--thin" : ""} ${row.slug === "unknown" ? "stats-row--unknown" : ""}`}>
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
          {row.sets} set{row.sets === 1 ? "" : "s"} · {record(row)}
        </span>
      </div>
      <WinMeter wins={row.wins} losses={row.losses} winrate={row.winrate} thin={thin} />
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
    <li className={`stats-row stats-row--board stats-row--player ${thin ? "stats-row--thin" : ""}`}>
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
          {row.sets} set{row.sets === 1 ? "" : "s"} · {record(row)}
          {row.character ? ` · ${row.character.name}` : ""}
        </span>
      </div>
      <WinMeter wins={row.wins} losses={row.losses} winrate={row.winrate} thin={thin} />
    </li>
  );
}

function OverviewColumn({
  title,
  detail,
  count,
  empty,
  label,
  children,
}: {
  title: string;
  detail: string;
  count: number;
  empty: string;
  label: string;
  children: ReactNode;
}) {
  return (
    <section className="stats-col">
      <header className="stats-col__head">
        <div>
          <h3>{title}</h3>
          <p>{detail}</p>
        </div>
        <span className="stats-col__meta">{count}</span>
      </header>
      {count ? (
        <ol className="stats__list stats-col__list" aria-label={label}>
          {children}
        </ol>
      ) : (
        <p className="stats-col__empty">{empty}</p>
      )}
    </section>
  );
}

type Props = {
  view: "stats" | "routines";
};

export default function StatisticsPage({ view }: Props) {
  const [params, setParams] = useSearchParams();
  const page = view === "routines" ? "/practice/routines" : "/practice/stats";
  const main = parseMain(params.get("main"));
  const filters = parseStatsFilters(params);
  const venue = filters.venue ?? "all";
  const year = filters.year ?? null;
  const vs = params.get("vs") || "";
  const vsChar = params.get("char") || "";
  const [chars, setChars] = useState<CharacterWinratesPayload | null>(null);
  const [players, setPlayers] = useState<PlayerWinratesPayload | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const payload = chars ?? players;
  const running =
    busy ||
    chars?.sync.status === "running" ||
    players?.sync.status === "running" ||
    chars?.sync.venueBackfill === "running" ||
    players?.sync.venueBackfill === "running";

  async function load() {
    const [nextChars, nextPlayers] = await Promise.all([fetchCharacterWinrates(filters), fetchPlayerWinrates(filters)]);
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
        const syncing = next.sync.status === "running" || next.sync.venueBackfill === "running";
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
  }, [venue, year, filters.from, filters.to]);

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

  function setVenue(next: VenueFilter) {
    const copy = new URLSearchParams(params);
    if (next === "all") copy.delete("venue");
    else copy.set("venue", next);
    setParams(copy, { replace: true });
  }

  function setYear(next: number | null) {
    const copy = new URLSearchParams(params);
    copy.delete("from");
    copy.delete("to");
    if (next) copy.set("year", String(next));
    else copy.delete("year");
    setParams(copy, { replace: true });
  }

  function setDates(from: string, to: string) {
    const copy = new URLSearchParams(params);
    copy.delete("year");
    copy.delete("from");
    copy.delete("to");
    const asYear = rangeIsYear(from, to);
    if (asYear) copy.set("year", String(asYear));
    else {
      if (from) copy.set("from", from);
      if (to) copy.set("to", to);
    }
    setParams(copy, { replace: true });
  }

  function openPlayer(id: string) {
    const copy = new URLSearchParams(params);
    copy.set("vs", id);
    copy.delete("char");
    setParams(copy, { replace: true });
  }

  function openCharacter(slug: string) {
    const copy = new URLSearchParams(params);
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
      setPlayers(await fetchPlayerWinrates(filters));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  const matchups = useMemo(() => chars?.characters ?? [], [chars]);
  const worstCharacters = useMemo(() => [...matchups].sort(compareRows("worst")), [matchups]);
  const leastPlayed = useMemo(() => [...matchups].sort(compareRows("least")), [matchups]);
  const worstPlayers = useMemo(
    () => (players?.players ?? []).filter((row) => row.sets > MIN_PLAYER_SETS).sort(compareRows("worst")),
    [players],
  );
  const classifying = payload?.sync.venueBackfill === "running";
  const venues = chars?.venues || players?.venues;
  const years = chars?.years || players?.years || [];
  const fromDay = filters.from || "";
  const toDay = filters.to || "";
  const dateMin = years.length ? `${years[years.length - 1].year}-01-01` : undefined;
  const dateMax = years.length ? `${years[0].year}-12-31` : undefined;
  const periodBits = [
    venue !== "all" ? venue : "",
    year ? String(year) : fromDay || toDay ? [fromDay, toDay].filter(Boolean).join(" to ") : "",
  ].filter(Boolean);
  const periodLabel = periodBits.join(" ");

  const mainName = getMain(main)?.name ?? "Inkling";
  const opponent = getFighter(params.get("opp") || "")?.slug ?? "";
  const statsTo = practiceHref("/practice/stats", params, { opp: null });
  const routinesTo = practiceHref("/practice/routines", params, { vs: null, char: null });

  return (
    <div className="stats">
      <div className="stats__page">
        <header className="stats__bar">
          <Link className="stats__back" to="/practice">
            ← Practice
          </Link>
          <DeskNav
            current={view === "routines" ? "practice" : "stats"}
            hrefs={{
              stats: statsTo,
              practice: routinesTo,
              throne: "/practice/throne",
            }}
          />
          {view === "stats" ? (
            <div className="stats__actions">
              <button
                type="button"
                className="stats__sync"
                disabled={running}
                onClick={() => void onSync(Boolean(chars?.syncedAt || players?.syncedAt))}
              >
                {running
                  ? classifying && payload?.sync.status !== "running"
                    ? "Classifying…"
                    : "Syncing…"
                  : chars?.syncedAt || players?.syncedAt
                    ? "Refresh sets"
                    : "Sync start.gg"}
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
          ) : (
            <p className="stats__bar-note">{mainName}</p>
          )}
        </header>

        <main className={view === "routines" ? "stats__main stats__main--desk" : "stats__main"}>
          {view === "routines" ? (
            <PracticeDesk
              main={main}
              opponent={opponent}
              onPick={(slug) => {
                const copy = new URLSearchParams(params);
                copy.set("opp", slug);
                setParams(copy, { replace: true });
              }}
            />
          ) : (
            <div className="stats__content">
              <section className="stats__intro stats__intro--board">
                <h2>Overview</h2>
                {running && payload?.sync ? <SyncMeters sync={payload.sync} /> : null}
                {error ? <p className="stats__error">{error}</p> : null}
              </section>

              <div className="stats__toolbar">
                <nav className="stats__tabs stats__venue" aria-label="Online or offline sets">
                  {VENUES.map((row) => {
                    const count = row.id === "all" ? venues?.all : row.id === "online" ? venues?.online : venues?.offline;
                    return (
                      <button
                        key={row.id}
                        type="button"
                        className={venue === row.id ? "is-on" : ""}
                        onClick={() => setVenue(row.id)}
                      >
                        {row.label}
                        {typeof count === "number" ? <span className="stats__count">{count}</span> : null}
                      </button>
                    );
                  })}
                </nav>
              </div>

              <div className="stats__period">
                <nav className="stats__tabs stats__years" aria-label="Year">
                  <button type="button" className={!year && !fromDay && !toDay ? "is-on" : ""} onClick={() => setYear(null)}>
                    All years
                  </button>
                  {years.map((row) => (
                    <button
                      key={row.year}
                      type="button"
                      className={year === row.year ? "is-on" : ""}
                      onClick={() => setYear(year === row.year ? null : row.year)}
                    >
                      {row.year}
                      <span className="stats__count">{row.sets}</span>
                    </button>
                  ))}
                </nav>
                <div className="stats__dates">
                  <label>
                    <span>From</span>
                    <input
                      type="date"
                      value={fromDay}
                      min={dateMin}
                      max={toDay || dateMax}
                      onChange={(event) => setDates(event.target.value, toDay)}
                    />
                  </label>
                  <label>
                    <span>To</span>
                    <input
                      type="date"
                      value={toDay}
                      min={fromDay || dateMin}
                      max={dateMax}
                      onChange={(event) => setDates(fromDay, event.target.value)}
                    />
                  </label>
                </div>
              </div>

              {!worstCharacters.length && !chars?.unknown && (!running || venue !== "all" || year || fromDay || toDay) ? (
                <section className="stats__placeholder" aria-labelledby="stats-empty-title">
                  <p className="stats__kicker">{periodLabel ? `No ${periodLabel} sets` : "No sets yet"}</p>
                  <h2 id="stats-empty-title">
                    {!chars?.syncedAt && venue === "all" && !year && !fromDay && !toDay
                      ? "Pull your start.gg history"
                      : classifying
                        ? "Classifying tournaments"
                        : `No ${periodLabel || "matching"} sets in this history`}
                  </h2>
                  <p>
                    {!chars?.syncedAt && venue === "all" && !year && !fromDay && !toDay ? (
                      <>
                        Sync uses <code>STARTGG_API_TOKEN</code> and <code>SMASH_GRIND_STARTGG_USER</code> from
                        your <code>.env</code>. First run can take a few minutes while opponent history is
                        cached locally.
                      </>
                    ) : classifying ? (
                      "Reading online vs offline from start.gg for tournaments already in the cache."
                    ) : (
                      "Switch to All years or All venues to see every set."
                    )}
                  </p>
                </section>
              ) : (
                <>
                  <div className="stats-board">
                    <OverviewColumn
                      title="Worst character winrate"
                      detail="Lowest winrate"
                      count={worstCharacters.length}
                      empty={periodLabel ? `No ${periodLabel} character sets.` : "No character sets yet."}
                      label="Worst character winrate"
                    >
                      {worstCharacters.map((row, index) => (
                        <CharacterRow key={row.slug} row={row} rank={index + 1} onOpen={() => openCharacter(row.slug)} />
                      ))}
                    </OverviewColumn>
                    <OverviewColumn
                      title="Worst player winrate"
                      detail="More than 3 sets"
                      count={worstPlayers.length}
                      empty={
                        periodLabel
                          ? `No ${periodLabel} players with more than 3 sets.`
                          : "No players with more than 3 sets."
                      }
                      label="Worst player winrate, more than 3 sets"
                    >
                      {worstPlayers.map((row, index) => (
                        <PlayerRow
                          key={row.id}
                          row={row}
                          rank={index + 1}
                          onOpen={() => openPlayer(row.id)}
                          onPin={() => void onPin(row)}
                        />
                      ))}
                    </OverviewColumn>
                    <OverviewColumn
                      title="Least played matchups"
                      detail="Fewest sets"
                      count={leastPlayed.length}
                      empty={periodLabel ? `No ${periodLabel} matchups.` : "No matchups yet."}
                      label="Least played matchups"
                    >
                      {leastPlayed.map((row, index) => (
                        <CharacterRow key={row.slug} row={row} rank={index + 1} onOpen={() => openCharacter(row.slug)} />
                      ))}
                    </OverviewColumn>
                  </div>
                  {chars?.unknown?.sets ? (
                    <button type="button" className="stats__footnote" onClick={() => openCharacter(chars.unknown!.slug)}>
                      {chars.unknown.sets} set{chars.unknown.sets === 1 ? "" : "s"} with no character on record
                    </button>
                  ) : null}
                  <StatsActivity filters={filters} syncing={running} onOpenPlayer={openPlayer} />
                </>
              )}
            </div>
          )}
        </main>
        {view === "stats" && vs ? <StatsH2HDialog playerId={vs} filters={filters} onClose={closeH2H} /> : null}
        {view === "stats" && !vs && vsChar ? (
          <StatsH2HDialog characterSlug={vsChar} filters={filters} onClose={closeH2H} />
        ) : null}
      </div>
      <ModeRail
        main={main}
        showQueue={false}
        defaultCollapsed
        storageKey="smash-grind.mode-rail.stats.collapsed"
        hrefFor={(next) => practiceHref(page, params, { main: next === DEFAULT_MAIN ? null : next })}
      />
    </div>
  );
}
