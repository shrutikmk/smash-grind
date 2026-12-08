import { useEffect, useMemo, useState } from "react";
import { fighterHeadSrc } from "../data/fighters";
import { formatOrdinal } from "../lib/startgg";
import {
  fetchActivity,
  formatWinrate,
  type ActivityCharacter,
  type ActivityOpponent,
  type ActivityPayload,
  type ActivitySet,
  type ActivityTournament,
  type StatsFilters,
} from "../lib/stats";
import "./StatsActivity.css";

function formatActivityDate(unix: number): string {
  if (!unix) return "";
  const date = new Date(unix * 1000);
  const month = date.toLocaleDateString(undefined, { month: "short" });
  const year = String(date.getFullYear()).slice(-2);
  return `${month} ${date.getDate()}, '${year}`;
}

function formatPlace(placement: number | null, entrants: number | null): string {
  if (!placement) return "";
  const place = formatOrdinal(placement);
  return entrants ? `${place} / ${entrants}` : place;
}

function matchesQuery(name: string, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return name
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .some((word) => word.startsWith(q));
}

function record(wins: number, losses: number): string {
  return `${wins}–${losses}`;
}

function Head({
  character,
  fallback,
  size,
}: {
  character: ActivityCharacter | null;
  fallback: string;
  size: number;
}) {
  const [broken, setBroken] = useState(false);
  if (!character || broken) {
    return (
      <span className="stats-activity__mono" style={{ width: size, height: size }} aria-hidden="true">
        {fallback.slice(0, 2)}
      </span>
    );
  }
  return (
    <img
      src={fighterHeadSrc(character.slug)}
      alt=""
      width={size}
      height={size}
      style={{ width: size, height: size }}
      onError={() => setBroken(true)}
    />
  );
}

function TourneyIcon({ src, name }: { src: string | null; name: string }) {
  const [broken, setBroken] = useState(false);
  if (!src || broken) {
    return (
      <span className="stats-activity__mark" aria-hidden="true">
        {name.slice(0, 1).toUpperCase()}
      </span>
    );
  }
  return <img src={src} alt="" width={40} height={40} onError={() => setBroken(true)} />;
}

function SetRow({ set, onOpenPlayer }: { set: ActivitySet; onOpenPlayer: (id: string) => void }) {
  const games = set.games;
  return (
    <li className={`stats-set ${set.meWon ? "is-win" : "is-loss"}`}>
      <span className="stats-set__bar" aria-hidden="true" />
      <span className="stats-set__round">{set.round}</span>
      {games ? (
        <span className="stats-set__score" aria-label={`${games.me} to ${games.opp}`}>
          <span className={set.meWon ? "is-win" : "is-loss"}>{games.me}</span>
          <span className={set.meWon ? "is-loss" : "is-win"}>{games.opp}</span>
        </span>
      ) : (
        <span className="stats-set__score">
          <span className={set.meWon ? "is-win" : "is-loss"}>{set.meWon ? "W" : "L"}</span>
        </span>
      )}
      <button type="button" className="stats-set__name" onClick={() => onOpenPlayer(set.opponent.id)}>
        {set.opponent.name}
      </button>
      <span className="stats-set__heads">
        <Head character={set.meCharacter} fallback="Me" size={26} />
        <Head character={set.oppCharacter} fallback={set.opponent.name} size={26} />
      </span>
    </li>
  );
}

function TournamentRow({
  tournament,
  open,
  onToggle,
  onOpenPlayer,
}: {
  tournament: ActivityTournament;
  open: boolean;
  onToggle: () => void;
  onOpenPlayer: (id: string) => void;
}) {
  const place = formatPlace(tournament.placement, tournament.numEntrants);
  const date = formatActivityDate(tournament.startAt);
  return (
    <li className={`stats-event ${open ? "is-open" : ""}`}>
      <button
        type="button"
        className="stats-event__toggle"
        aria-expanded={open}
        onClick={onToggle}
      >
        <TourneyIcon src={tournament.imageUrl} name={tournament.name} />
        <span className="stats-event__copy">
          <span className="stats-event__name" title={tournament.name}>
            {tournament.name}
          </span>
          {date ? <span className="stats-event__date">{date}</span> : null}
        </span>
        <span className="stats-event__aside">
          {place ? <span className="stats-event__place">{place}</span> : <span className="stats-event__place is-empty">—</span>}
          <span className="stats-event__chevron" aria-hidden="true">
            ▸
          </span>
        </span>
      </button>
      {open ? (
        <div className="stats-event__panel">
          <p className="stats-event__record">
            {record(tournament.wins, tournament.losses)}
            <span>
              {tournament.sets.length} set{tournament.sets.length === 1 ? "" : "s"}
            </span>
          </p>
          <ol className="stats-event__sets" aria-label={`Sets at ${tournament.name}`}>
            {tournament.sets.map((set) => (
              <SetRow key={set.id} set={set} onOpenPlayer={onOpenPlayer} />
            ))}
          </ol>
        </div>
      ) : null}
    </li>
  );
}

function OpponentCard({
  opponent,
  onOpenPlayer,
}: {
  opponent: ActivityOpponent;
  onOpenPlayer: (id: string) => void;
}) {
  const pct = Math.round(opponent.winrate * 100);
  const timeline = [...opponent.recent].reverse();
  const score = opponent.games
    ? `${opponent.games.me} – ${opponent.games.opp}`
    : opponent.recent[0] === "W"
      ? "W"
      : opponent.recent[0] === "L"
        ? "L"
        : "";
  return (
    <li className="stats-opp">
      <div className="stats-opp__top">
        <Head character={opponent.character} fallback={opponent.name} size={40} />
        <div className="stats-opp__copy">
          <button type="button" className="stats-opp__name" onClick={() => onOpenPlayer(opponent.id)}>
            {opponent.name}
          </button>
          <p>
            {record(opponent.wins, opponent.losses)}
            <span>
              {opponent.sets} set{opponent.sets === 1 ? "" : "s"}
            </span>
          </p>
          {timeline.length ? (
            <ol className="stats-opp__last5" aria-label="Last 5 sets, newest on the right">
              {timeline.map((mark, index) => (
                <li key={`${mark}-${index}`} data-mark={mark}>
                  {mark}
                </li>
              ))}
            </ol>
          ) : null}
        </div>
        <div
          className="stats-donut"
          style={{ ["--pct" as string]: String(pct) }}
          role="meter"
          aria-label={`${formatWinrate(opponent.winrate)} winrate, ${record(opponent.wins, opponent.losses)}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
        >
          <span>{pct}%</span>
        </div>
      </div>
      {score ? (
        <div className="stats-opp__score" aria-label={`Most recent set ${score}`}>
          <Head character={opponent.meCharacter} fallback="Me" size={32} />
          <strong>{score}</strong>
          <Head character={opponent.oppCharacter || opponent.character} fallback={opponent.name} size={32} />
        </div>
      ) : null}
    </li>
  );
}

export default function StatsActivity({
  filters,
  syncing,
  onOpenPlayer,
}: {
  filters: StatsFilters;
  syncing: boolean;
  onOpenPlayer: (id: string) => void;
}) {
  const venue = filters.venue ?? "all";
  const year = filters.year ?? null;
  const from = filters.from ?? null;
  const to = filters.to ?? null;
  const [payload, setPayload] = useState<ActivityPayload | null>(null);
  const [error, setError] = useState("");
  const [tournamentQuery, setTournamentQuery] = useState("");
  const [opponentQuery, setOpponentQuery] = useState("");
  const [openIds, setOpenIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    let cancelled = false;
    let timer = 0;

    async function load() {
      try {
        const next = await fetchActivity({ venue, year, from, to });
        if (cancelled) return;
        setPayload(next);
        setError("");
        if (next.placementSync === "running") timer = window.setTimeout(() => void load(), 4000);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      }
    }

    void load();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [venue, year, from, to, syncing]);

  const tournaments = useMemo(
    () => (payload?.tournaments ?? []).filter((row) => matchesQuery(row.name, tournamentQuery)),
    [payload, tournamentQuery],
  );
  const opponents = useMemo(
    () => (payload?.opponents ?? []).filter((row) => matchesQuery(row.name, opponentQuery)),
    [payload, opponentQuery],
  );

  function toggle(id: string) {
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const placing = payload?.placementSync === "running";

  return (
    <section className="stats-activity" aria-label="Tournaments and recent opponents">
      <div className="stats-activity__board">
        <section className="stats-activity__col" aria-label="Tournament results">
          <header className="stats-activity__head">
            <div>
              <h3>Tournaments</h3>
              <p>{placing ? "Loading placements…" : "Newest first"}</p>
            </div>
            <span className="stats-activity__meta">{tournaments.length}</span>
          </header>
          <label className="stats-activity__filter">
            <span className="visually-hidden">Filter tournaments</span>
            <input
              type="search"
              value={tournamentQuery}
              placeholder="Filter tournaments"
              onChange={(event) => setTournamentQuery(event.target.value)}
            />
          </label>
          {error && !payload ? <p className="stats-activity__empty">{error}</p> : null}
          {!payload && !error ? <p className="stats-activity__empty">Loading tournaments…</p> : null}
          {payload && !tournaments.length ? (
            <p className="stats-activity__empty">
              {tournamentQuery.trim() ? `No tournaments match "${tournamentQuery.trim()}".` : "No tournaments in this range."}
            </p>
          ) : null}
          {tournaments.length ? (
            <ul className="stats-activity__list">
              {tournaments.map((tournament) => (
                <TournamentRow
                  key={tournament.id}
                  tournament={tournament}
                  open={openIds.has(tournament.id)}
                  onToggle={() => toggle(tournament.id)}
                  onOpenPlayer={onOpenPlayer}
                />
              ))}
            </ul>
          ) : null}
        </section>

        <section className="stats-activity__col" aria-label="Recent opponents">
          <header className="stats-activity__head">
            <div>
              <h3>Recent opponents</h3>
              <p>Newest set first</p>
            </div>
            <span className="stats-activity__meta">{opponents.length}</span>
          </header>
          <label className="stats-activity__filter">
            <span className="visually-hidden">Filter opponents</span>
            <input
              type="search"
              value={opponentQuery}
              placeholder="Filter opponents"
              onChange={(event) => setOpponentQuery(event.target.value)}
            />
          </label>
          {!payload && !error ? <p className="stats-activity__empty">Loading opponents…</p> : null}
          {payload && !opponents.length ? (
            <p className="stats-activity__empty">
              {opponentQuery.trim() ? `No opponents match "${opponentQuery.trim()}".` : "No opponents in this range."}
            </p>
          ) : null}
          {opponents.length ? (
            <ul className="stats-activity__list">
              {opponents.map((opponent) => (
                <OpponentCard key={opponent.id} opponent={opponent} onOpenPlayer={onOpenPlayer} />
              ))}
            </ul>
          ) : null}
        </section>
      </div>
    </section>
  );
}
