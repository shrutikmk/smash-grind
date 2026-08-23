import { useMemo, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import CharacterCard from "../components/CharacterCard";
import ErrorBoundary from "../components/ErrorBoundary";
import ModeRail from "../components/ModeRail";
import TournamentRail from "../components/TournamentRail";
import { FIGHTERS, SMASH_GAMES, fighterMatchesQuery, fightersForGame, pickRandomFighter } from "../data/fighters";
import { DEFAULT_MAIN, getMain, notesFighterPath, notesRosterPath, parseMainSlug, storeId } from "../data/mains";
import { fighterHasNotes } from "../lib/notes";
import { fighterHasPlayerNotes } from "../lib/players";
import { fighterHasPendingVods } from "../lib/vods";
import "./HomePage.css";

export default function HomePage() {
  const { main: mainParam = DEFAULT_MAIN } = useParams();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const main = parseMainSlug(mainParam);
  const mainMeta = main ? getMain(main) : undefined;

  const noted = useMemo(() => {
    const set = new Set<string>();
    if (!main) return set;
    for (const fighter of FIGHTERS) {
      const id = storeId(main, fighter.slug);
      if (fighterHasNotes(id) || fighterHasPlayerNotes(id)) set.add(fighter.slug);
    }
    return set;
  }, [main]);

  const pendingReview = useMemo(() => {
    const set = new Set<string>();
    if (!main) return set;
    for (const fighter of FIGHTERS) {
      if (fighterHasPendingVods(storeId(main, fighter.slug))) set.add(fighter.slug);
    }
    return set;
  }, [main]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return FIGHTERS;
    return FIGHTERS.filter((f) => {
      const game = SMASH_GAMES.find((item) => item.id === f.debut);
      return (
        fighterMatchesQuery(f, q) ||
        f.debut.includes(q) ||
        (game?.shortLabel.toLowerCase().includes(q) ?? false) ||
        (game?.label.toLowerCase().includes(q) ?? false)
      );
    });
  }, [query]);

  const sections = useMemo(
    () =>
      SMASH_GAMES.map((game) => ({
        game,
        fighters: fightersForGame(game.id, visible),
      })).filter((section) => section.fighters.length > 0),
    [visible],
  );

  const filtering = query.trim().length > 0;

  if (!main) {
    return <Navigate to="/404" replace />;
  }
  if (mainParam !== main) {
    return <Navigate to={notesRosterPath(main)} replace />;
  }

  return (
    <div className="home">
      <ErrorBoundary>
        <TournamentRail />
      </ErrorBoundary>
      <div className="home__content">
        <header className="home__bar">
          <h1 className="home__brand">
            <Link to="/" title={mainMeta ? `${mainMeta.name} mode — back to home` : "Back to home"}>
              <span aria-hidden="true">←</span> Smash Grind
            </Link>
          </h1>
          <label className="home__search">
            <span className="visually-hidden">Filter fighters</span>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter roster…"
              autoComplete="off"
            />
          </label>
        </header>

        <main className="home__roster" aria-label="Fighter roster">
          {sections.map(({ game, fighters }) => (
          <section key={game.id} className="home__section" aria-labelledby={`roster-${game.id}`}>
            <header className="home__section-head">
              <h2 id={`roster-${game.id}`}>{game.shortLabel}</h2>
              <p>{game.label}</p>
            </header>
            <div className="home__grid">
              {fighters.map((fighter) => (
                <CharacterCard
                  key={fighter.slug}
                  fighter={fighter}
                  to={notesFighterPath(main, fighter.slug)}
                  marked={noted.has(fighter.slug)}
                  pendingReview={pendingReview.has(fighter.slug)}
                />
              ))}
            </div>
          </section>
        ))}
        {!filtering ? (
          <section className="home__section home__section--random" aria-label="Random fighter">
            <div className="home__grid">
              <button
                type="button"
                className="char-card char-card--random"
                title="Random fighter"
                onClick={() => navigate(notesFighterPath(main, pickRandomFighter().slug))}
              >
                <span className="char-card__art char-card__art--random">
                  <span className="char-card__mono">?</span>
                </span>
                <span className="char-card__name">
                  <span>RANDOM</span>
                </span>
              </button>
            </div>
          </section>
        ) : null}
        </main>

        {filtering && visible.length === 0 ? (
          <p className="home__empty">No fighters match “{query.trim()}”.</p>
        ) : null}
      </div>

      <ModeRail main={main} hrefFor={notesRosterPath} />
    </div>
  );
}
