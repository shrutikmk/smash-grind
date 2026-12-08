import { useEffect, useState } from "react";
import { fighterHeadSrc } from "../data/fighters";
import {
  fetchCharacterH2H,
  fetchPlayerH2H,
  formatSetDate,
  formatWinrate,
  type CharacterH2HPayload,
  type H2HMatch,
  type H2HPayload,
  type StatsFilters,
} from "../lib/stats";

function headSrc(slug: string | undefined): string {
  return slug ? fighterHeadSrc(slug) : "";
}

function Head({ slug, name }: { slug?: string; name?: string }) {
  const [broken, setBroken] = useState(false);
  if (!slug || broken) {
    return <span className="h2h__mono">{(name || "?").slice(0, 2)}</span>;
  }
  return <img src={headSrc(slug)} alt="" width={40} height={40} onError={() => setBroken(true)} />;
}

function SetRow({ match, meName, oppName }: { match: H2HMatch; meName: string; oppName: string }) {
  const meScore = match.games?.me;
  const oppScore = match.games?.opp;
  const tourney = match.tournament.name || "Tournament";
  const href = match.tournament.url;
  const when = formatSetDate(match.completedAt || match.tournament.startAt);
  const person = match.opponent?.name || oppName;
  return (
    <li className={`h2h-set ${match.meWon ? "h2h-set--win" : "h2h-set--loss"}`}>
      <span className="h2h-set__art">
        <Head slug={match.meCharacter?.slug} name={match.meCharacter?.name || meName} />
      </span>
      <div className="h2h-set__who">
        <strong>{meName}</strong>
        {when ? <span>{when}</span> : null}
      </div>
      <span className={`h2h-set__score ${match.meWon ? "is-win" : ""}`}>{meScore ?? (match.meWon ? "W" : "L")}</span>
      <div className="h2h-set__mid">
        {href ? (
          <a href={href} target="_blank" rel="noreferrer">
            {tourney}
          </a>
        ) : (
          <span>{tourney}</span>
        )}
        {match.round ? <span>{match.round}</span> : null}
        {match.online === true ? <span>Online</span> : null}
      </div>
      <span className={`h2h-set__score ${match.meWon ? "" : "is-win"}`}>{oppScore ?? (match.meWon ? "L" : "W")}</span>
      <div className="h2h-set__who h2h-set__who--opp">
        <strong>{person}</strong>
        {match.oppCharacter && match.oppCharacter.name !== person ? <span>{match.oppCharacter.name}</span> : null}
      </div>
      <span className="h2h-set__art">
        <Head slug={match.oppCharacter?.slug} name={match.oppCharacter?.name || person} />
      </span>
    </li>
  );
}

type DialogPayload = H2HPayload | CharacterH2HPayload;

function isCharacterH2H(payload: DialogPayload): payload is CharacterH2HPayload {
  return "character" in payload;
}

export default function StatsH2HDialog({
  playerId,
  characterSlug,
  filters = {},
  onClose,
}: {
  playerId?: string;
  characterSlug?: string;
  filters?: StatsFilters;
  onClose: () => void;
}) {
  const [payload, setPayload] = useState<DialogPayload | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    setPayload(null);
    setError("");
    const load = characterSlug
      ? fetchCharacterH2H(characterSlug, filters)
      : playerId
        ? fetchPlayerH2H(playerId, filters)
        : null;
    if (!load) return;
    load
      .then((next) => {
        if (!cancelled) setPayload(next);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [playerId, characterSlug, filters.venue, filters.year, filters.from, filters.to]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const meName = payload?.player?.gamerTag || "You";
  const characterMode = Boolean(characterSlug);
  const filterBits = [
    filters.venue && filters.venue !== "all" ? filters.venue : "",
    filters.year
      ? String(filters.year)
      : filters.from || filters.to
        ? [filters.from, filters.to].filter(Boolean).join(" to ")
        : "",
  ].filter(Boolean);
  const filterPhrase = filterBits.join(" ");
  const oppName = payload
    ? isCharacterH2H(payload)
      ? payload.character.name
      : payload.opponent.name
    : characterMode
      ? "Character"
      : "Opponent";
  const oppHead = payload
    ? isCharacterH2H(payload)
      ? payload.character
      : payload.opponent.character
    : undefined;

  return (
    <div className="h2h" role="dialog" aria-modal="true" aria-labelledby="h2h-title">
      <button type="button" className="h2h__backdrop" aria-label="Close set history" onClick={onClose} />
      <div className="h2h__panel">
        <header className="h2h__bar">
          <div className="h2h__side">
            <Head slug={payload?.meCharacter?.slug} name={meName} />
            <strong>{meName}</strong>
          </div>
          <div className="h2h__score">
            <span className={payload && payload.wins >= payload.losses ? "is-lead" : ""}>{payload?.wins ?? "–"}</span>
            <span aria-hidden="true">–</span>
            <span className={payload && payload.losses > payload.wins ? "is-lead" : ""}>{payload?.losses ?? "–"}</span>
          </div>
          <div className="h2h__side h2h__side--opp">
            <strong id="h2h-title">{oppName}</strong>
            <Head slug={oppHead?.slug} name={oppName} />
          </div>
          <button type="button" className="h2h__close" onClick={onClose}>
            Close
          </button>
        </header>

        {error ? <p className="h2h__error">{error}</p> : null}
        {!payload && !error ? <p className="h2h__loading">Loading set history…</p> : null}

        {payload ? (
          <>
            <div className="h2h__summary">
              <div>
                <span>Matches</span>
                <strong>
                  {payload.wins}–{payload.losses}
                </strong>
                <em>{formatWinrate(payload.winrate)}</em>
              </div>
              <div className="h2h__last5">
                <span>Last 5</span>
                <p>
                  {payload.last5.length
                    ? payload.last5
                        .slice()
                        .reverse()
                        .map((result, index) => (
                          <i key={`${result}-${index}`} className={result === "W" ? "is-win" : "is-loss"}>
                            {result}
                          </i>
                        ))
                    : "—"}
                </p>
              </div>
              <div>
                {isCharacterH2H(payload) ? (
                  <>
                    <span>Opponents</span>
                    <strong>{payload.opponents}</strong>
                  </>
                ) : (
                  <>
                    <span>Games</span>
                    <strong>{payload.games ? `${payload.games.me}–${payload.games.opp}` : "—"}</strong>
                  </>
                )}
              </div>
            </div>
            <ol className="h2h__sets">
              {payload.matches.length ? (
                payload.matches.map((match) => (
                  <SetRow key={match.id} match={match} meName={meName} oppName={oppName} />
                ))
              ) : (
                <li className="h2h__loading">
                  {filterPhrase ? `No ${filterPhrase} sets in this history.` : "No sets in this history."}
                </li>
              )}
            </ol>
          </>
        ) : null}
      </div>
    </div>
  );
}
