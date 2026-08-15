import { type FormEvent, useEffect, useState } from "react";
import { useOutletContext } from "react-router-dom";
import NoteEditor from "../components/NoteEditor";
import {
  addPlayer,
  getPlayerNote,
  listPlayers,
  removePlayer,
  setPlayerNote,
  type Player,
} from "../lib/players";
import type { CharacterOutlet } from "./characterOutlet";

export default function PlayersPanel() {
  const { fighter } = useOutletContext<CharacterOutlet>();

  const [players, setPlayers] = useState<Player[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [note, setNote] = useState("");

  useEffect(() => {
    const list = listPlayers(fighter.slug);
    const first = list[0]?.id ?? null;
    setPlayers(list);
    setActiveId(first);
    setNote(first ? getPlayerNote(fighter.slug, first) : "");
    setDraft("");
  }, [fighter]);

  const active = players.find((player) => player.id === activeId);

  function selectPlayer(id: string) {
    setActiveId(id);
    setNote(getPlayerNote(fighter.slug, id));
  }

  function onAdd(event: FormEvent) {
    event.preventDefault();
    const created = addPlayer(fighter.slug, draft);
    if (!created) return;
    setDraft("");
    setPlayers(listPlayers(fighter.slug));
    setActiveId(created.id);
    setNote(getPlayerNote(fighter.slug, created.id));
  }

  function onNoteChange(value: string) {
    if (!activeId) return;
    setNote(value);
    setPlayerNote(fighter.slug, activeId, value);
  }

  function onRemove() {
    if (!activeId) return;
    const index = players.findIndex((player) => player.id === activeId);
    removePlayer(fighter.slug, activeId);
    const next = listPlayers(fighter.slug);
    const pick = next[index] ?? next[index - 1] ?? next[0] ?? null;
    setPlayers(next);
    setActiveId(pick?.id ?? null);
    setNote(pick ? getPlayerNote(fighter.slug, pick.id) : "");
  }

  return (
    <>
      <nav className="hub__tabs" aria-label="Players">
        {players.map((player) => (
          <button
            key={player.id}
            type="button"
            className={player.id === activeId ? "is-active" : ""}
            onClick={() => selectPlayer(player.id)}
          >
            {player.name}
          </button>
        ))}
        <form className="hub__tabs-add" onSubmit={onAdd}>
          <input
            type="text"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Add a player…"
            autoComplete="off"
            aria-label="New player name"
          />
          <button type="submit">Add</button>
        </form>
      </nav>

      <div className="hub__body">
        {active ? (
          <>
            <NoteEditor
              key={`${fighter.slug}-player-${active.id}`}
              docKey={`${fighter.slug}-player-${active.id}`}
              label={`Notes on ${active.name} — ${fighter.name}`}
              value={note}
              placeholder={`Habits, go-to options, ledge, what you keep falling for against ${active.name}…`}
              onChange={onNoteChange}
            />
            <div className="notepad__meta">
              <button type="button" className="notepad__remove" onClick={onRemove}>
                Remove {active.name}
              </button>
            </div>
          </>
        ) : (
          <p className="players-empty">Add a player above to start taking notes on them.</p>
        )}
      </div>
    </>
  );
}
