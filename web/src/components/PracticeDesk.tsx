import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import CharacterCard from "./CharacterCard";
import NoteEditor from "./NoteEditor";
import {
  FIGHTERS,
  SMASH_GAMES,
  fighterMatchesQuery,
  fightersForGame,
  getFighter,
  pickFighterVisual,
  type Fighter,
} from "../data/fighters";
import { getMain, notesFighterPath, storeId, type MainSlug } from "../data/mains";
import { fighterHasNotes, migrateCharacterNote, setCharacterNote } from "../lib/notes";
import "./PracticeDesk.css";

type Props = {
  main: MainSlug;
  opponent: string;
  onPick: (slug: string) => void;
  onBack: () => void;
};

/** Practice-only notebook. Kept off the character store ids (`mario`, `terry--fox`). */
function practiceStoreId(main: MainSlug): string {
  return `practice--${main}`;
}

function slugsWithNotes(main: MainSlug): Set<string> {
  const found = new Set<string>();
  for (const fighter of FIGHTERS) {
    if (fighterHasNotes(storeId(main, fighter.slug))) found.add(fighter.slug);
  }
  return found;
}

function GeneralNotes({ main }: { main: MainSlug }) {
  const id = practiceStoreId(main);
  const [html, setHtml] = useState(() => migrateCharacterNote(id));
  const mainName = getMain(main)?.name ?? "Main";
  const visual = pickFighterVisual(getFighter(main) ?? FIGHTERS[0]);

  return (
    <div
      className="practice-desk__doc"
      style={
        {
          "--c1": visual.color,
          "--c2": visual.colorDeep,
        } as CSSProperties
      }
    >
      <header className="practice-desk__doc-head">
        <div>
          <p>Practice</p>
          <h2>General</h2>
        </div>
        <p className="practice-desk__doc-aside">{mainName}</p>
      </header>
      <NoteEditor
        docKey={id}
        label={`General notes — ${mainName}`}
        value={html}
        placeholder="Drills, habits, what to lab this week…"
        fighterSlug={main}
        main={main}
        onChange={(value) => {
          setHtml(value);
          setCharacterNote(id, value);
        }}
      />
    </div>
  );
}

function MatchupNotes({
  main,
  fighter,
  onBack,
  onSaved,
}: {
  main: MainSlug;
  fighter: Fighter;
  onBack: () => void;
  onSaved: () => void;
}) {
  const id = storeId(main, fighter.slug);
  const [html, setHtml] = useState(() => migrateCharacterNote(id));
  const visual = pickFighterVisual(fighter);
  const mainName = getMain(main)?.name ?? "Main";

  return (
    <div
      className="practice-desk__doc"
      style={
        {
          "--c1": visual.color,
          "--c2": visual.colorDeep,
        } as CSSProperties
      }
    >
      <header className="practice-desk__doc-head">
        <button type="button" className="practice-desk__back" onClick={onBack}>
          ← Roster
        </button>
        <div>
          <p>
            {mainName} vs {fighter.name}
          </p>
          <h2>{fighter.name}</h2>
        </div>
        <Link to={notesFighterPath(main, fighter.slug)}>Character page</Link>
      </header>
      <NoteEditor
        docKey={id}
        label={`Notes — ${mainName} vs ${fighter.name}`}
        value={html}
        placeholder="Combos, movement habits, stage picks, what to lab this week…"
        fighterSlug={fighter.slug}
        main={main}
        reviewClipsFrom={id}
        onChange={(value) => {
          setHtml(value);
          setCharacterNote(id, value);
          onSaved();
        }}
      />
    </div>
  );
}

export default function PracticeDesk({ main, opponent, onPick, onBack }: Props) {
  const [query, setQuery] = useState("");
  const [notesTick, setNotesTick] = useState(0);
  const selectedRef = useRef<HTMLDivElement>(null);
  const fighter = getFighter(opponent);

  const noted = useMemo(() => slugsWithNotes(main), [main, notesTick]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return FIGHTERS;
    return FIGHTERS.filter((item) => {
      const game = SMASH_GAMES.find((row) => row.id === item.debut);
      return (
        fighterMatchesQuery(item, q) ||
        item.debut.includes(q) ||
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

  useEffect(() => {
    selectedRef.current?.scrollIntoView({ block: "nearest" });
  }, [opponent, main]);

  return (
    <div className="practice-desk">
      <section className="practice-desk__pane" aria-label="General notes">
        <GeneralNotes key={practiceStoreId(main)} main={main} />
      </section>

      <section className="practice-desk__pane" aria-label={fighter ? `${fighter.name} notes` : "Character roster"}>
        {fighter ? (
          <MatchupNotes
            key={storeId(main, fighter.slug)}
            main={main}
            fighter={fighter}
            onBack={onBack}
            onSaved={() => setNotesTick((tick) => tick + 1)}
          />
        ) : (
          <aside className="practice-desk__roster" aria-label="Character roster">
        <div className="practice-desk__roster-bar">
          <label className="practice-desk__search">
            <span className="visually-hidden">Filter fighters</span>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Filter roster…"
              autoComplete="off"
            />
          </label>
        </div>
        <div className="practice-desk__roster-scroll">
          {sections.map(({ game, fighters }) => (
            <section key={game.id} className="practice-desk__section" aria-labelledby={`practice-roster-${game.id}`}>
              <header className="practice-desk__section-head">
                <h2 id={`practice-roster-${game.id}`}>{game.shortLabel}</h2>
                <p>{game.label}</p>
              </header>
              <div className="practice-desk__grid">
                {fighters.map((item) => (
                  <div key={item.slug} ref={item.slug === fighter?.slug ? selectedRef : undefined}>
                    <CharacterCard
                      fighter={item}
                      selected={item.slug === fighter?.slug}
                      noted={noted.has(item.slug)}
                      onSelect={() => onPick(item.slug)}
                    />
                  </div>
                ))}
              </div>
            </section>
          ))}
          {query.trim() && visible.length === 0 ? (
            <p className="practice-desk__none">No fighters match “{query.trim()}”.</p>
          ) : null}
        </div>
      </aside>
        )}
      </section>
    </div>
  );
}
