import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  fetchStartggSchedule,
  formatPlacement,
  formatTournamentDate,
  persistDismissedTournamentIds,
  readCachedSchedule,
  readDismissedTournamentIds,
  readScheduleCollapsed,
  tournamentDismissKeys,
  tournamentIsDismissed,
  uniqueIds,
  writeDismissedTournamentIds,
  writeScheduleCollapsed,
  type StartggPlacement,
  type StartggTournament,
} from "../lib/startgg";
import TournamentPortal from "./TournamentPortal";
import "./TournamentRail.css";

const RECENT_VISIBLE = 10;

function placeTone(row: StartggPlacement): string {
  if (row.placement === 1) return "tourney-card__place--1";
  if (row.placement <= 3) return "tourney-card__place--podium";
  if (row.placement <= 8) return "tourney-card__place--top8";
  return "";
}

function PlacementBadges({ placements }: { placements: StartggPlacement[] }) {
  if (placements.length === 0) return null;
  const shown = placements.slice(0, 2);
  return (
    <ul className="tourney-card__places">
      {shown.map((row, index) => {
        const label = formatPlacement(row);
        const kind = row.kind === "doubles" || (index > 0 && row.kind !== "singles") ? row.kind : "";
        const field = row.numEntrants ? `${formatPlacement(row).replace(" / ", " of ")}` : formatPlacement(row);
        return (
          <li
            key={`${row.kind}-${row.placement}-${row.eventName}`}
            className={`tourney-card__place ${placeTone(row)}`.trim()}
            title={row.eventName || undefined}
          >
            <span className="visually-hidden">Placed {field}</span>
            <span aria-hidden="true">{label}</span>
            {kind ? (
              <span className="tourney-card__place-kind" aria-hidden="true">
                {kind === "doubles" ? "Dubs" : kind}
              </span>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function TournamentIcon({ src }: { src: string | null }) {
  const [broken, setBroken] = useState(false);
  if (!src || broken) {
    return <span className="tourney-card__icon tourney-card__icon--empty" aria-hidden="true" />;
  }
  return (
    <img
      className="tourney-card__icon"
      src={src}
      alt=""
      width={40}
      height={40}
      loading="lazy"
      draggable={false}
      onError={() => setBroken(true)}
    />
  );
}

function TournamentCard({
  tournament,
  onDismiss,
  onOpen,
}: {
  tournament: StartggTournament;
  onDismiss?: () => void;
  onOpen?: () => void;
}) {
  const href = tournament.url || (tournament.slug ? `https://www.start.gg/${tournament.slug}` : "");
  const date = formatTournamentDate(tournament.startAt);
  const openable = Boolean(onOpen);

  const body = (
    <>
      <TournamentIcon src={tournament.imageUrl} />
      <div className="tourney-card__body">
        <div className="tourney-card__row">
          {openable ? (
            <span className="tourney-card__name">{tournament.name}</span>
          ) : href ? (
            <a className="tourney-card__name" href={href} target="_blank" rel="noreferrer">
              {tournament.name}
            </a>
          ) : (
            <span className="tourney-card__name">{tournament.name}</span>
          )}
        </div>
        {date || tournament.placements.length ? (
          <div className="tourney-card__meta">
            {date ? <p className="tourney-card__date">{date}</p> : <span />}
            <PlacementBadges placements={tournament.placements} />
          </div>
        ) : null}
      </div>
    </>
  );

  return (
    <li className={`tourney-card${openable ? " tourney-card--openable" : ""}`}>
      {openable ? (
        <button
          type="button"
          className="tourney-card__open"
          onClick={onOpen}
          aria-label={`Open VOD portal for ${tournament.name}`}
        >
          {body}
        </button>
      ) : href ? (
        <>
          <a className="tourney-card__icon-hit" href={href} target="_blank" rel="noreferrer">
            <TournamentIcon src={tournament.imageUrl} />
          </a>
          <div className="tourney-card__body">
            <div className="tourney-card__row">
              <a className="tourney-card__name" href={href} target="_blank" rel="noreferrer">
                {tournament.name}
              </a>
            </div>
            {date || tournament.placements.length ? (
              <div className="tourney-card__meta">
                {date ? <p className="tourney-card__date">{date}</p> : <span />}
                <PlacementBadges placements={tournament.placements} />
              </div>
            ) : null}
          </div>
        </>
      ) : (
        body
      )}
      {(openable || onDismiss) ? (
        <div className="tourney-card__tools">
          {openable && href ? (
            <a
              className="tourney-card__ext"
              href={href}
              target="_blank"
              rel="noreferrer"
              aria-label={`Open ${tournament.name} on start.gg`}
              title="Open on start.gg"
              onClick={(event) => event.stopPropagation()}
            >
              ↗
            </a>
          ) : null}
          {onDismiss ? (
            <button
              type="button"
              className="tourney-card__dismiss"
              aria-label={`Dismiss ${tournament.name}`}
              title="Dismiss — show the next event"
              onClick={(event) => {
                event.stopPropagation();
                onDismiss();
              }}
            >
              ×
            </button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function RefreshIcon() {
  return (
    <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
      <path
        fill="currentColor"
        d="M13.65 2.35A8 8 0 1 0 15 8h-1.5a6.5 6.5 0 1 1-1.1-3.6L10 6.5h5v-5l-1.35.85Z"
      />
    </svg>
  );
}

export default function TournamentRail() {
  const cached = readCachedSchedule();
  const [collapsed, setCollapsed] = useState(readScheduleCollapsed);
  const [upcoming, setUpcoming] = useState<StartggTournament[]>(cached?.upcoming ?? []);
  const [recent, setRecent] = useState<StartggTournament[]>(cached?.recent ?? []);
  const [dismissed, setDismissed] = useState<string[]>(readDismissedTournamentIds);
  const [openTournament, setOpenTournament] = useState<StartggTournament | null>(null);
  const [loading, setLoading] = useState(!cached);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const loadGen = useRef(0);

  const load = useCallback(
    async (opts?: { refresh?: boolean }) => {
      const gen = ++loadGen.current;
      const isRefresh = Boolean(opts?.refresh);
      if (isRefresh) setRefreshing(true);
      try {
        const data = await fetchStartggSchedule({ refresh: isRefresh });
        if (gen !== loadGen.current) return;
        setUpcoming(data.upcoming);
        setRecent(data.recent);
        const merged = uniqueIds([...data.dismissed, ...readDismissedTournamentIds()]);
        writeDismissedTournamentIds(merged);
        setDismissed(merged);
        if (merged.some((id) => !data.dismissed.includes(id))) {
          void persistDismissedTournamentIds(merged).catch((err: unknown) => {
            console.warn("Smash Grind: could not persist dismissed events", err);
          });
        }
        setError(data.warning || "");
      } catch (err: unknown) {
        if (gen !== loadGen.current) return;
        setError(err instanceof Error ? err.message : "Could not load tournaments");
      } finally {
        if (gen === loadGen.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    void load();
    return () => {
      loadGen.current += 1;
    };
  }, [load]);

  const recentVisible = useMemo(() => {
    const hidden = new Set(dismissed);
    return recent.filter((row) => !tournamentIsDismissed(row, hidden)).slice(0, RECENT_VISIBLE);
  }, [recent, dismissed]);

  function toggle() {
    setCollapsed((prev) => {
      const next = !prev;
      writeScheduleCollapsed(next);
      return next;
    });
  }

  function dismiss(tournament: StartggTournament) {
    const keys = tournamentDismissKeys(tournament);
    setDismissed((prev) => uniqueIds([...prev, ...keys]));
    void persistDismissedTournamentIds(keys).catch((err: unknown) => {
      console.warn("Smash Grind: could not persist dismissed events", err);
    });
  }

  return (
    <aside className={`tourney-rail${collapsed ? " is-collapsed" : ""}`}>
      <button
        type="button"
        className="tourney-rail__toggle"
        aria-expanded={!collapsed}
        aria-controls="tourney-rail-body"
        title={collapsed ? "Show tournament schedule" : "Hide tournament schedule"}
        onClick={toggle}
      >
        <span className="tourney-rail__toggle-label">Schedule</span>
        <span className="tourney-rail__chevron" aria-hidden="true">
          {collapsed ? "›" : "‹"}
        </span>
      </button>

      <div id="tourney-rail-body" className="tourney-rail__body" hidden={collapsed}>
        {error ? <p className="tourney-rail__status">{error}</p> : null}

        <section className="tourney-rail__half" aria-labelledby="tourney-upcoming-heading">
          <header className="tourney-rail__head">
            <h2 id="tourney-upcoming-heading">Upcoming</h2>
            <p>Next 5 on the calendar</p>
          </header>
          {loading ? (
            <p className="tourney-rail__status">Loading…</p>
          ) : upcoming.length === 0 && !error ? (
            <p className="tourney-rail__status">No upcoming events.</p>
          ) : (
            <ul className="tourney-rail__list">
              {upcoming.map((tournament) => (
                <TournamentCard key={tournament.id} tournament={tournament} />
              ))}
            </ul>
          )}
        </section>

        <section className="tourney-rail__half" aria-labelledby="tourney-recent-heading">
          <header className="tourney-rail__head">
            <div className="tourney-rail__head-row">
              <h2 id="tourney-recent-heading">Recent</h2>
              <button
                type="button"
                className={`tourney-rail__refresh${refreshing ? " is-busy" : ""}`}
                aria-label={refreshing ? "Refreshing recent events" : "Refresh recent events"}
                aria-busy={refreshing}
                title="Scrape start.gg for a fresh schedule"
                disabled={loading || refreshing}
                onClick={() => void load({ refresh: true })}
              >
                <RefreshIcon />
              </button>
            </div>
            <p>Last 10 attended — open to log VODs</p>
          </header>
          {loading ? (
            <p className="tourney-rail__status">Loading…</p>
          ) : recentVisible.length === 0 && !error ? (
            <p className="tourney-rail__status">No recent events left in the queue.</p>
          ) : (
            <ul className="tourney-rail__list">
              {recentVisible.map((tournament) => (
                <TournamentCard
                  key={tournament.id || tournament.slug}
                  tournament={tournament}
                  onDismiss={() => dismiss(tournament)}
                  onOpen={() => setOpenTournament(tournament)}
                />
              ))}
            </ul>
          )}
        </section>
      </div>
      {openTournament ? <TournamentPortal tournament={openTournament} onClose={() => setOpenTournament(null)} /> : null}
    </aside>
  );
}
