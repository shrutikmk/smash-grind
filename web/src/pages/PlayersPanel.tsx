import { type FormEvent, useEffect, useRef, useState } from "react";
import { Link, Navigate, Outlet, useNavigate, useOutletContext, useParams } from "react-router-dom";
import NoteEditor from "../components/NoteEditor";
import { notesFighterPath, notesPlayerPath } from "../data/mains";
import { noteIsEmpty } from "../lib/notes";
import {
  addPlayer,
  getPlayer,
  getPlayerNote,
  listPlayers,
  removePlayer,
  setPlayerNote,
  type Player,
} from "../lib/players";
import type { CharacterOutlet } from "./characterOutlet";
import "./PlayersPanel.css";

export default function PlayersPanel() {
  const ctx = useOutletContext<CharacterOutlet>();
  return <Outlet context={ctx} />;
}

export function PlayersQueue() {
  const { fighter, main, storeId } = useOutletContext<CharacterOutlet>();
  const navigate = useNavigate();
  const [players, setPlayers] = useState(() => listPlayers(storeId));
  const [dialogOpen, setDialogOpen] = useState(false);

  useEffect(() => {
    setPlayers(listPlayers(storeId));
    setDialogOpen(false);
  }, [storeId]);

  function onCreate(name: string) {
    const created = addPlayer(storeId, name);
    if (!created) return;
    setPlayers(listPlayers(storeId));
    setDialogOpen(false);
    navigate(notesPlayerPath(main, fighter.slug, created.id));
  }

  function onRemove(id: string) {
    removePlayer(storeId, id);
    setPlayers(listPlayers(storeId));
  }

  return (
    <div className="hub__body">
      <section className="players">
        <header className="players__head">
          <div>
            <p className="players__kicker">Scouting</p>
            <h2>Players — {fighter.name}</h2>
          </div>
          <button type="button" className="players__add" aria-label="Add player" onClick={() => setDialogOpen(true)}>
            +
          </button>
        </header>

        {players.length === 0 ? (
          <div className="players__empty">
            <p>Add a player to start taking notes on them.</p>
          </div>
        ) : (
          <ul className="players__grid">
            {players.map((player) => (
              <li key={player.id}>
                <PlayerCard
                  player={player}
                  preview={notePreview(getPlayerNote(storeId, player.id))}
                  onOpen={() => navigate(notesPlayerPath(main, fighter.slug, player.id))}
                  onDelete={() => onRemove(player.id)}
                />
              </li>
            ))}
          </ul>
        )}
      </section>

      <AddPlayerDialog open={dialogOpen} onClose={() => setDialogOpen(false)} onCreate={onCreate} />
    </div>
  );
}

export function PlayerNotesPage() {
  const { playerId = "" } = useParams();
  const { fighter, main, storeId } = useOutletContext<CharacterOutlet>();
  const player = getPlayer(storeId, playerId);
  const backTo = notesFighterPath(main, fighter.slug, "players");

  if (!player) {
    return <Navigate to={backTo} replace />;
  }

  return <PlayerNotesSheet key={`${storeId}-${player.id}`} fighter={fighter} main={main} storeId={storeId} player={player} backTo={backTo} />;
}

function PlayerNotesSheet({
  fighter,
  main,
  storeId,
  player,
  backTo,
}: {
  fighter: CharacterOutlet["fighter"];
  main: CharacterOutlet["main"];
  storeId: string;
  player: Player;
  backTo: string;
}) {
  const navigate = useNavigate();
  const [html, setHtml] = useState(() => getPlayerNote(storeId, player.id));

  function onRemove() {
    removePlayer(storeId, player.id);
    navigate(backTo);
  }

  return (
    <div className="hub__body hub__body--doc">
      <header className="player-sheet__bar">
        <Link className="player-sheet__back" to={backTo} aria-label="Back to players">
          ←
        </Link>
        <div className="player-sheet__title">
          <p className="players__kicker">Notes</p>
          <h2>{player.name}</h2>
        </div>
        <button type="button" className="player-sheet__remove" onClick={onRemove}>
          Remove
        </button>
      </header>
      <NoteEditor
        docKey={`${storeId}-player-${player.id}`}
        label={`Notes on ${player.name} — ${fighter.name}`}
        value={html}
        placeholder={`Habits, go-to options, ledge, what you keep falling for against ${player.name}…`}
        fighterSlug={fighter.slug}
        main={main}
        onChange={(value) => {
          setHtml(value);
          setPlayerNote(storeId, player.id, value);
        }}
      />
    </div>
  );
}

function PlayerCard({
  player,
  preview,
  onOpen,
  onDelete,
}: {
  player: Player;
  preview: string;
  onOpen: () => void;
  onDelete: () => void;
}) {
  return (
    <article className="player-card">
      <button type="button" className="player-card__hit" onClick={onOpen}>
        <div className="player-card__mark" aria-hidden="true">
          {initials(player.name)}
        </div>
        <div className="player-card__body">
          <h3>{player.name}</h3>
          <p>{preview || "No notes yet"}</p>
        </div>
      </button>
      <div className="player-card__tools">
        <button type="button" onClick={onDelete}>
          Delete
        </button>
      </div>
    </article>
  );
}

function AddPlayerDialog({
  open,
  onClose,
  onCreate,
}: {
  open: boolean;
  onClose: () => void;
  onCreate: (name: string) => void;
}) {
  const [name, setName] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setName("");
    const id = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(id);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    onCreate(trimmed);
  }

  return (
    <div className="video-dialog" role="presentation" onMouseDown={onClose}>
      <form
        className="video-dialog__panel"
        role="dialog"
        aria-labelledby="add-player-title"
        onMouseDown={(event) => event.stopPropagation()}
        onSubmit={onSubmit}
      >
        <h2 id="add-player-title">Add player</h2>
        <p>Name someone you want notes on for this matchup.</p>
        <label className="video-dialog__field">
          <span>Tag</span>
          <input
            ref={inputRef}
            type="text"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Player name"
            autoComplete="off"
            aria-label="Player name"
          />
        </label>
        <div className="video-dialog__actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="video-dialog__primary" disabled={!name.trim()}>
            Add
          </button>
        </div>
      </form>
    </div>
  );
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
  }
  return name.trim().slice(0, 2).toUpperCase() || "?";
}

function notePreview(html: string): string {
  if (noteIsEmpty(html)) return "";
  const text =
    typeof DOMParser === "undefined"
      ? html.replace(/<[^>]+>/g, " ")
      : (new DOMParser().parseFromString(html, "text/html").body.textContent ?? "");
  return text.replace(/\s+/g, " ").trim();
}
