import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import CharacterCard from "../components/CharacterCard";
import { FIGHTERS, SMASH_GAMES, fightersForGame, pickRandomFighter } from "../data/fighters";
import { fighterHasNotes } from "../lib/notes";
import { fighterHasPlayerNotes } from "../lib/players";
import "./HomePage.css";

export default function HomePage() {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");

  const noted = useMemo(() => {
    const set = new Set<string>();
    for (const fighter of FIGHTERS) {
      if (fighterHasNotes(fighter.slug) || fighterHasPlayerNotes(fighter.slug)) set.add(fighter.slug);
    }
    return set;
  }, []);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return FIGHTERS;
    return FIGHTERS.filter((f) => {
      const game = SMASH_GAMES.find((item) => item.id === f.debut);
      return (
        f.name.toLowerCase().includes(q) ||
        f.slug.includes(q) ||
        f.series.toLowerCase().includes(q) ||
        f.monogram.toLowerCase().includes(q) ||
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

  return (
    <div className="home">
      <header className="home__bar">
        <div className="home__brand">
          <Link className="home__back" to="/">
            ← Home
          </Link>
          <h1>Smash Grind</h1>
          <p>character notes</p>
        </div>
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
              <span>{fighters.length}</span>
            </header>
            <div className="home__grid">
              {fighters.map((fighter) => (
                <CharacterCard
                  key={fighter.slug}
                  fighter={fighter}
                  to={`/${fighter.slug}`}
                  marked={noted.has(fighter.slug)}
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
                onClick={() => navigate(`/${pickRandomFighter().slug}`)}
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
      ) : (
        <p className="home__credit">
          Stock icons from{" "}
          <a href="https://www.ssbwiki.com/Category:Character_icons_(SSBU)">SmashWiki</a>
        </p>
      )}
    </div>
  );
}
