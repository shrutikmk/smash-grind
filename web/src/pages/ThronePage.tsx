import { useEffect, useId, useMemo, useRef, useState } from "react";
import DeskNav from "../components/DeskNav";
import FighterPicker from "../components/FighterPicker";
import { ThroneEventLine, ThronePractice } from "../components/ThroneCardExtras";
import ThronePlayerSheet, { ThroneDeskActions } from "../components/ThronePlayerSheet";
import { fighterHeadSrc, getFighter } from "../data/fighters";
import {
  MATCHUP_TIERS,
  matchupTier,
  nextStudyId,
  readDeckSession,
  reconcileSession,
  resetSession,
  stepCard,
  stepPrevious,
  studyNote,
  writeDeckSession,
  type DeckPlayer,
  type DeckSession,
} from "../lib/throneDeck";
import {
  altAccountLabel,
  ensureStatsCatchup,
  fetchPlayerWinrates,
  formatWinrate,
  mergePlayerAlt,
  setPlayerCharacters,
  setPlayerPinned,
  splitPlayerAlt,
  type PlayerAlt,
  type PlayerCharacter,
  type PlayerWinrate,
  type PlayerWinratesPayload,
} from "../lib/stats";
import "./ThronePage.css";

const RESULT_CAP = 24;
const NO_PLAYERS: PlayerWinrate[] = [];

function tagOf(player: PlayerWinrate): string {
  return player.gamerTag.trim() || player.name.trim() || player.id;
}

function matchesQuery(player: PlayerWinrate, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return false;
  return tagOf(player).toLowerCase().includes(q);
}

function deckOf(player: PlayerWinrate): DeckPlayer {
  return {
    id: player.id,
    sets: player.sets,
    wins: player.wins,
    losses: player.losses,
    winrate: player.winrate,
    recent: player.recent ?? [],
  };
}

function comparePinned(a: PlayerWinrate, b: PlayerWinrate): number {
  if (a.winrate !== b.winrate) return a.winrate - b.winrate;
  const aLosses = (a.recent ?? []).filter((mark) => mark === "L").length;
  const bLosses = (b.recent ?? []).filter((mark) => mark === "L").length;
  if (aLosses !== bLosses) return bLosses - aLosses;
  return tagOf(a).localeCompare(tagOf(b));
}

function charactersOf(player: PlayerWinrate): PlayerCharacter[] {
  if (Array.isArray(player.characters)) return player.characters;
  return player.character ? [player.character] : [];
}

function withCharacters(payload: PlayerWinratesPayload, id: string, characters: PlayerCharacter[]): PlayerWinratesPayload {
  const apply = (row: PlayerWinrate) =>
    row.id === id ? { ...row, characters, character: characters[0] ?? null } : row;
  const players = payload.players.map(apply);
  return { ...payload, players, pinned: payload.pinned.map(apply) };
}

function withPin(payload: PlayerWinratesPayload, id: string, pinned: boolean): PlayerWinratesPayload {
  const now = Math.floor(Date.now() / 1000);
  const players = payload.players.map((row) =>
    row.id === id ? { ...row, pinned, pinnedAt: pinned ? now : 0 } : row,
  );
  const pinnedRows = players
    .filter((row) => row.pinned)
    .sort((a, b) => b.pinnedAt - a.pinnedAt || tagOf(a).localeCompare(tagOf(b)));
  return { ...payload, players, pinned: pinnedRows };
}

function PinHead({
  slug,
  name,
  fallback,
  className,
}: {
  slug?: string;
  name?: string;
  fallback: string;
  className?: string;
}) {
  const [broken, setBroken] = useState(false);
  const classes = ["throne-pin__head", className].filter(Boolean).join(" ");
  if (!slug || broken) {
    return (
      <span className={`${classes} throne-pin__head--empty`} aria-hidden="true">
        {(name || fallback || "?").slice(0, 1)}
      </span>
    );
  }
  return (
    <img
      className={classes}
      src={fighterHeadSrc(slug)}
      alt=""
      title={name}
      width={32}
      height={32}
      draggable={false}
      onError={() => setBroken(true)}
    />
  );
}

function PinMarks({ characters, fallback }: { characters: PlayerCharacter[]; fallback: string }) {
  if (characters.length <= 1) {
    const character = characters[0];
    return <PinHead slug={character?.slug} name={character?.name} fallback={fallback} />;
  }
  return (
    <span className="throne-pin__heads">
      {characters.map((character) => (
        <PinHead key={character.slug} slug={character.slug} name={character.name} fallback={fallback} />
      ))}
    </span>
  );
}

function StudyHeads({ player }: { player: PlayerWinrate }) {
  const tag = tagOf(player);
  const characters = charactersOf(player);
  if (characters.length > 1) {
    return (
      <span className="throne-card__heads">
        {characters.map((character) => (
          <PinHead key={character.slug} slug={character.slug} name={character.name} fallback={tag} />
        ))}
      </span>
    );
  }
  return (
    <PinHead className="throne-card__head" slug={characters[0]?.slug} name={characters[0]?.name} fallback={tag} />
  );
}

function StudyIdentity({ player, onOpen }: { player: PlayerWinrate; onOpen?: () => void }) {
  const tag = tagOf(player);
  const characters = charactersOf(player);
  return (
    <>
      {onOpen ? (
        <button type="button" className="throne-card__name" onClick={onOpen}>
          {tag}
        </button>
      ) : (
        <h2>{tag}</h2>
      )}
      <p className="throne-card__who">
        {characters.length ? characters.map((character) => character.name).join(" · ") : "Character unknown"}
      </p>
      {player.alts?.length ? (
        <p className="throne-card__alts">Also {player.alts.map((alt) => altAccountLabel(alt, tag)).join(", ")}</p>
      ) : null}
      <p className="throne-card__record">
        {player.sets ? `${player.wins}–${player.losses} · ${formatWinrate(player.winrate)}` : "No sets yet"}
      </p>
    </>
  );
}

function StudyCard({
  loading,
  error,
  player,
  nextPlayer,
  canGoBack,
  onPrevious,
  onDone,
  onSkip,
  onReset,
  onOpen,
  onEdit,
}: {
  loading: boolean;
  error: string;
  player?: PlayerWinrate;
  nextPlayer?: PlayerWinrate;
  canGoBack: boolean;
  onPrevious: () => void;
  onDone: () => void;
  onSkip: () => void;
  onReset: () => void;
  onOpen?: () => void;
  onEdit?: () => void;
}) {
  const deck = player ? deckOf(player) : null;
  return (
    <div className="throne-deck">
      <article className="throne-card" aria-live="polite" aria-labelledby="throne-now-label">
        <p id="throne-now-label" className="throne-card__label">
          Now
        </p>
        {loading ? (
          <h2>Loading</h2>
        ) : error && !player ? (
          <>
            <h2>Stats unavailable</h2>
            <p className="throne-card__note">{error}</p>
          </>
        ) : !player || !deck ? (
          <>
            <h2>No one pinned</h2>
            <p className="throne-card__note">Pin players on the left. The stack recommends who to study, and it keeps going.</p>
          </>
        ) : (
          <>
            <StudyHeads player={player} />
            <StudyIdentity player={player} onOpen={onOpen} />
            {onEdit ? (
              <button type="button" className="throne-card__edit" onClick={onEdit}>
                Edit characters
              </button>
            ) : null}
            <p className="throne-card__note">{studyNote(deck)}</p>
            <div className="throne-card__extras">
              <ThroneEventLine playerId={player.id} />
              <ThronePractice
                playerId={player.id}
                characters={charactersOf(player)}
                onEditCharacters={onOpen}
              />
              <ThroneDeskActions player={player} />
            </div>
          </>
        )}
      </article>
      {player ? (
        <div className="throne-card__actions">
          <button type="button" onClick={onPrevious} disabled={!canGoBack}>
            Previous
          </button>
          <button type="button" className="throne-card__done" onClick={onDone}>
            Done
          </button>
          <button type="button" onClick={onSkip}>
            Skip
          </button>
        </div>
      ) : null}
      {player && nextPlayer ? (
        <article className="throne-card throne-card--next" aria-labelledby="throne-next-label">
          <p id="throne-next-label" className="throne-card__label">
            Next
          </p>
          <div className="throne-card__peek">
            <StudyHeads player={nextPlayer} />
            <div className="throne-card__peek-copy">
              <StudyIdentity player={nextPlayer} />
            </div>
          </div>
        </article>
      ) : null}
      {player ? (
        <button type="button" className="throne-deck__reset" onClick={onReset}>
          Reset stack
        </button>
      ) : null}
    </div>
  );
}

function FlashcardEditor({
  player,
  rosterError,
  onClose,
  onCharacters,
}: {
  player: PlayerWinrate;
  rosterError: string;
  onClose: () => void;
  onCharacters: (slugs: string[]) => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const tag = tagOf(player);
  const characters = charactersOf(player);

  useEffect(() => {
    const focusId = window.setTimeout(() => {
      dialogRef.current?.querySelector<HTMLButtonElement>(".fighter-picker__pick")?.focus();
    }, 20);
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (dialogRef.current?.querySelector('.fighter-picker[data-open="1"]')) return;
      onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(focusId);
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  return (
    <div className="throne-confirm" role="presentation" onMouseDown={onClose}>
      <div
        className="throne-confirm__panel throne-editor"
        role="dialog"
        aria-modal="true"
        aria-labelledby="throne-editor-title"
        ref={dialogRef}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <p className="throne-card__label">Edit</p>
        <StudyHeads player={player} />
        <h2 id="throne-editor-title">{tag}</h2>
        <p className="throne-card__who">
          {characters.length ? characters.map((character) => character.name).join(" · ") : "Character unknown"}
        </p>
        <p className="throne-card__record">
          {player.sets ? `${player.wins}–${player.losses} · ${formatWinrate(player.winrate)}` : "No sets yet"}
        </p>
        <div className="throne-card__roster">
          <FighterPicker values={characters.map((character) => character.slug)} onChange={onCharacters} />
          {rosterError ? <p className="throne-card__roster-error">{rosterError}</p> : null}
        </div>
        <ThronePractice playerId={player.id} characters={characters} />
        <div className="throne-confirm__actions">
          <button type="button" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

function Highlight({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  const index = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (!q || index < 0) return text;
  return (
    <>
      {text.slice(0, index)}
      <mark>{text.slice(index, index + q.length)}</mark>
      {text.slice(index + q.length)}
    </>
  );
}

export default function ThronePage() {
  const listId = useId();
  const searchRef = useRef<HTMLDivElement>(null);
  const noRef = useRef<HTMLButtonElement>(null);
  const [board, setBoard] = useState<PlayerWinratesPayload | null>(null);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [unpinTarget, setUnpinTarget] = useState<PlayerWinrate | null>(null);
  const [mergeTarget, setMergeTarget] = useState<PlayerWinrate | null>(null);
  const [mergeQuery, setMergeQuery] = useState("");
  const [mergePick, setMergePick] = useState<PlayerWinrate | null>(null);
  const [splitTarget, setSplitTarget] = useState<{ primary: PlayerWinrate; alt: PlayerAlt } | null>(null);
  const [rosterTarget, setRosterTarget] = useState<PlayerWinrate | null>(null);
  const [editorId, setEditorId] = useState("");
  const [rosterError, setRosterError] = useState("");
  const rosterSave = useRef(0);
  const [busyId, setBusyId] = useState("");
  const [session, setSession] = useState<DeckSession | null>(() => readDeckSession());
  const [deckReady, setDeckReady] = useState(false);

  useEffect(() => {
    try {
      localStorage.removeItem("smash-grind.throne.pin-order");
    } catch {
      /* The old drag order is unused. */
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    let timer = 0;
    setLoading(true);
    async function load(initial: boolean) {
      try {
        if (initial) await ensureStatsCatchup();
        const payload = await fetchPlayerWinrates();
        if (cancelled) return;
        setBoard(payload);
        setLoadError("");
        if (payload.sync.status === "running") timer = window.setTimeout(() => void load(false), 2000);
      } catch (err: unknown) {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : String(err));
      } finally {
        if (initial && !cancelled) setLoading(false);
      }
    }
    void load(true);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  const played = board?.players ?? NO_PLAYERS;
  const tiers = useMemo(
    () =>
      MATCHUP_TIERS.map((tier) => ({
        ...tier,
        players: played
          .filter((player) => player.pinned && matchupTier(deckOf(player)) === tier.id)
          .sort(comparePinned),
      })).filter((tier) => tier.players.length),
    [played],
  );
  const pinned = useMemo(() => tiers.flatMap((tier) => tier.players), [tiers]);
  const deckPlayers = useMemo<DeckPlayer[]>(() => pinned.map(deckOf), [pinned]);
  const pinKey = deckPlayers
    .map((player) => player.id)
    .sort()
    .join("\0");
  const pinnedById = useMemo(() => new Map(pinned.map((player) => [player.id, player])), [pinned]);

  useEffect(() => {
    if (loading || !board) return;
    setSession((prev) => reconcileSession(prev, deckPlayers));
    setDeckReady(true);
  }, [loading, board, pinKey, deckPlayers]);

  useEffect(() => {
    if (!deckReady || !session) return;
    try {
      writeDeckSession(session);
    } catch {
      /* Storage can be unavailable in private windows. */
    }
  }, [deckReady, session]);

  const hits = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return played
      .filter((player) => matchesQuery(player, q))
      .sort((a, b) => {
        const aStart = tagOf(a).toLowerCase().startsWith(q) ? 0 : 1;
        const bStart = tagOf(b).toLowerCase().startsWith(q) ? 0 : 1;
        if (aStart !== bStart) return aStart - bStart;
        return tagOf(a).localeCompare(tagOf(b));
      });
  }, [played, query]);
  const visible = hits.slice(0, RESULT_CAP);
  const menuOpen = open && query.trim().length > 0;
  const mergeHits = useMemo(() => {
    if (!mergeTarget) return [];
    const excluded = new Set([mergeTarget.id, ...(mergeTarget.alts ?? []).map((alt) => alt.id)]);
    const q = mergeQuery.trim().toLowerCase();
    return played
      .filter((player) => !excluded.has(player.id))
      .filter((player) => {
        if (!q) return false;
        return matchesQuery(player, q) || player.prefix.toLowerCase().includes(q);
      })
      .sort((a, b) => tagOf(a).localeCompare(tagOf(b)) || a.prefix.localeCompare(b.prefix))
      .slice(0, RESULT_CAP);
  }, [mergeQuery, mergeTarget, played]);

  useEffect(() => {
    setActive(0);
  }, [query]);

  useEffect(() => {
    if (!menuOpen) return;
    function onDoc(event: MouseEvent) {
      if (!searchRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [menuOpen]);

  useEffect(() => {
    if (!unpinTarget) return;
    const id = window.setTimeout(() => noRef.current?.focus(), 20);
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setUnpinTarget(null);
    }
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener("keydown", onKey);
    };
  }, [unpinTarget]);

  async function pin(player: PlayerWinrate) {
    setQuery("");
    setOpen(false);
    if (player.pinned || busyId) return;
    setActionError("");
    setBusyId(player.id);
    setBoard((prev) => (prev ? withPin(prev, player.id, true) : prev));
    try {
      await setPlayerPinned(player.id, true);
    } catch (err) {
      setBoard((prev) => (prev ? withPin(prev, player.id, false) : prev));
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId("");
    }
  }

  async function refreshBoard() {
    const payload = await fetchPlayerWinrates();
    setBoard(payload);
    setLoadError("");
    return payload;
  }

  async function confirmMerge() {
    const primary = mergeTarget;
    const alt = mergePick;
    if (!primary || !alt || busyId) return;
    setActionError("");
    setBusyId(primary.id);
    try {
      await mergePlayerAlt(primary.id, alt.id);
      await refreshBoard();
      setMergeTarget(null);
      setMergePick(null);
      setMergeQuery("");
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId("");
    }
  }

  async function confirmSplit() {
    const target = splitTarget;
    if (!target || busyId) return;
    setActionError("");
    setBusyId(target.primary.id);
    setSplitTarget(null);
    try {
      await splitPlayerAlt(target.primary.id, target.alt.id);
      await refreshBoard();
    } catch (err) {
      setSplitTarget(target);
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId("");
    }
  }

  async function saveRoster(player: PlayerWinrate, slugs: string[]) {
    const characters = slugs
      .map((slug) => getFighter(slug))
      .filter((fighter): fighter is NonNullable<ReturnType<typeof getFighter>> => Boolean(fighter))
      .map((fighter) => ({ slug: fighter.slug, name: fighter.name }));
    const seq = ++rosterSave.current;
    const previous = board;
    setRosterError("");
    setBoard((prev) => (prev ? withCharacters(prev, player.id, characters) : prev));
    setRosterTarget((prev) =>
      prev && prev.id === player.id ? { ...prev, characters, character: characters[0] ?? null } : prev,
    );
    try {
      const saved = await setPlayerCharacters(
        player.id,
        characters.map((row) => row.slug),
      );
      if (seq !== rosterSave.current) return;
      setBoard((prev) => (prev ? withCharacters(prev, player.id, saved) : prev));
      setRosterTarget((prev) =>
        prev && prev.id === player.id ? { ...prev, characters: saved, character: saved[0] ?? null } : prev,
      );
    } catch (err) {
      if (seq !== rosterSave.current) return;
      setBoard(previous);
      setRosterTarget((prev) => {
        if (!prev || prev.id !== player.id || !previous) return prev;
        return previous.players.find((item) => item.id === player.id) ?? prev;
      });
      setRosterError(err instanceof Error ? err.message : String(err));
    }
  }

  async function confirmUnpin() {
    const player = unpinTarget;
    if (!player || busyId) return;
    setActionError("");
    setBusyId(player.id);
    setUnpinTarget(null);
    setBoard((prev) => (prev ? withPin(prev, player.id, false) : prev));
    try {
      await setPlayerPinned(player.id, false);
    } catch (err) {
      setBoard((prev) => (prev ? withPin(prev, player.id, true) : prev));
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId("");
    }
  }

  function onSearchKey(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!visible.length) return;
      setOpen(true);
      setActive((index) => (index + 1) % visible.length);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!visible.length) return;
      setOpen(true);
      setActive((index) => (index - 1 + visible.length) % visible.length);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const pick = visible[active];
      if (pick) void pin(pick);
      return;
    }
    if (event.key === "Escape") {
      setOpen(false);
    }
  }

  const currentPlayer = session ? pinnedById.get(session.history[session.index] ?? "") : undefined;
  const editorPlayer = editorId ? pinnedById.get(editorId) : undefined;

  function openEditor(player: PlayerWinrate) {
    setRosterError("");
    setEditorId(player.id);
  }

  return (
    <div className="throne">
      <header className="throne__bar">
        <DeskNav
          current="throne"
          hrefs={{
            stats: "/practice/stats",
            practice: "/practice/routines",
            throne: "/practice/throne",
          }}
        />
      </header>

      <div className="throne__stage">
        <aside className="throne__col throne__pins" aria-label="Pinned players">
          <header className="throne__col-head">
            <p className="throne__kicker">Pinned</p>
            <h2>Players</h2>
            <p className="throne__pin-note">Grouped by winrate and who won the last few sets.</p>
          </header>
          {pinned.length ? (
            <div className="throne__tiers">
              {tiers.map((tier) => (
                <section key={tier.id} className="throne-tier" data-tier={tier.id} aria-label={tier.label}>
                  <h3 title={tier.detail}>
                    <span>{tier.label}</span>
                    <span className="throne-tier__count">{tier.players.length}</span>
                  </h3>
                  <ul className="throne__pin-list">
                    {tier.players.map((player) => {
                      const tag = tagOf(player);
                      const current = player.id === currentPlayer?.id;
                      return (
                        <li key={player.id} data-current={current ? "1" : undefined}>
                          <PinMarks characters={charactersOf(player)} fallback={tag} />
                          <div className="throne-pin__body">
                            <button
                              type="button"
                              className="throne-pin__name"
                              title="Edit flashcard"
                              aria-current={current ? "true" : undefined}
                              onClick={() => openEditor(player)}
                            >
                              {tag}
                            </button>
                            <p className="throne-pin__meta">
                              {player.sets ? (
                                <span>
                                  {player.wins}–{player.losses} · {formatWinrate(player.winrate)}
                                </span>
                              ) : (
                                <span>No sets yet</span>
                              )}
                            </p>
                            {player.alts?.length ? (
                              <ul className="throne-pin__alts">
                                {player.alts.map((alt) => {
                                  const label = altAccountLabel(alt, tag);
                                  return (
                                    <li key={alt.id}>
                                      also {label}
                                      <button
                                        type="button"
                                        aria-label={`Split ${label} from ${tag}`}
                                        onClick={() => setSplitTarget({ primary: player, alt })}
                                      >
                                        ×
                                      </button>
                                    </li>
                                  );
                                })}
                              </ul>
                            ) : null}
                          </div>
                          <div className="throne-pin__tools">
                            <button
                              type="button"
                              className="throne-pin__merge"
                              onClick={() => {
                                setMergeTarget(player);
                                setMergeQuery("");
                                setMergePick(null);
                              }}
                            >
                              Merge
                            </button>
                            <button
                              type="button"
                              aria-label={`Unpin ${tag}`}
                              disabled={busyId === player.id}
                              onClick={() => setUnpinTarget(player)}
                            >
                              ×
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </div>
          ) : (
            <p className="throne__empty">{loading ? "Loading players…" : "Pin a player from the search."}</p>
          )}
        </aside>

        <main className="throne__main">
          <StudyCard
            loading={loading}
            error={loadError}
            player={currentPlayer}
            nextPlayer={
              session && deckPlayers.length
                ? pinnedById.get(nextStudyId(session, deckPlayers))
                : undefined
            }
            canGoBack={Boolean(session && session.index > 0)}
            onPrevious={() => setSession((prev) => (prev ? stepPrevious(prev) : prev))}
            onDone={() => setSession((prev) => (prev ? stepCard(prev, deckPlayers, "done") : prev))}
            onSkip={() => setSession((prev) => (prev ? stepCard(prev, deckPlayers, "skip") : prev))}
            onReset={() => setSession(resetSession(deckPlayers))}
            onOpen={
              currentPlayer
                ? () => {
                    setRosterError("");
                    setRosterTarget(currentPlayer);
                  }
                : undefined
            }
            onEdit={currentPlayer ? () => openEditor(currentPlayer) : undefined}
          />
        </main>

        <aside className="throne__col throne__search" aria-label="Find a player">
          <header className="throne__col-head">
            <p className="throne__kicker">Played</p>
            <h2>Find a tag</h2>
          </header>
          <div className="throne-search" ref={searchRef}>
            <label className="visually-hidden" htmlFor={`${listId}-input`}>
              Search players you have played
            </label>
            <div className="throne-search__field" data-open={menuOpen ? "1" : undefined}>
            <input
              id={`${listId}-input`}
              type="search"
              role="combobox"
              aria-expanded={menuOpen}
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={menuOpen && visible[active] ? `${listId}-opt-${visible[active].id}` : undefined}
              placeholder="Type a tag"
              value={query}
              autoComplete="off"
              disabled={loading || Boolean(loadError)}
              onChange={(event) => {
                setQuery(event.target.value);
                setOpen(true);
              }}
              onFocus={() => setOpen(true)}
              onKeyDown={onSearchKey}
            />
            {menuOpen ? (
              <ul className="throne-search__menu" id={listId} role="listbox" aria-label="Matching tags">
                {visible.length ? (
                  visible.map((player, index) => {
                    const tag = tagOf(player);
                    return (
                      <li key={player.id} role="presentation">
                        <button
                          type="button"
                          id={`${listId}-opt-${player.id}`}
                          role="option"
                          aria-selected={index === active}
                          className={index === active ? "is-active" : ""}
                          onMouseEnter={() => setActive(index)}
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => void pin(player)}
                        >
                          <span>
                            <Highlight text={tag} query={query} />
                          </span>
                          {player.prefix ? <small>{player.prefix}</small> : null}
                          {player.pinned ? <em>Pinned</em> : null}
                        </button>
                      </li>
                    );
                  })
                ) : (
                  <li className="throne-search__none">
                    {board?.sync.status === "running" ? "Still pulling missing sets…" : "No tags match"}
                  </li>
                )}
                {hits.length > visible.length ? (
                  <li className="throne-search__more">Keep typing to narrow the list</li>
                ) : null}
              </ul>
            ) : null}
            </div>
            {!menuOpen ? (
              <p className="throne__hint">
                {loading
                  ? "Loading players you've played…"
                  : loadError
                    ? loadError
                    : board?.sync.status === "running"
                      ? board.sync.message || "Checking start.gg for missing sets…"
                      : played.length
                        ? "Type part of a tag to narrow the list."
                        : "No opponents in your history yet."}
              </p>
            ) : null}
            {actionError ? <p className="throne__error">{actionError}</p> : null}
          </div>
        </aside>
      </div>

      {editorPlayer ? (
        <FlashcardEditor
          player={editorPlayer}
          rosterError={rosterError}
          onClose={() => setEditorId("")}
          onCharacters={(slugs) => void saveRoster(editorPlayer, slugs)}
        />
      ) : null}

      {rosterTarget ? (
        <ThronePlayerSheet
          player={rosterTarget}
          rosterError={rosterError}
          onClose={() => setRosterTarget(null)}
          onCharacters={(slugs) => void saveRoster(rosterTarget, slugs)}
        />
      ) : null}

      {mergeTarget ? (
        <div
          className="throne-confirm"
          role="presentation"
          onMouseDown={() => {
            setMergeTarget(null);
            setMergePick(null);
          }}
        >
          <div
            className="throne-confirm__panel throne-merge"
            role="dialog"
            aria-modal="true"
            aria-labelledby="throne-merge-title"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <h2 id="throne-merge-title">Merge an alt into {tagOf(mergeTarget)}</h2>
            {mergePick ? (
              <>
                <p>
                  Merge {altAccountLabel(
                    { id: mergePick.id, gamerTag: mergePick.gamerTag, prefix: mergePick.prefix, name: mergePick.name },
                    tagOf(mergeTarget),
                  )}{" "}
                  into {tagOf(mergeTarget)}? Sets against both accounts count as one record.
                </p>
                <div className="throne-confirm__actions">
                  <button type="button" className="throne-confirm__yes" disabled={Boolean(busyId)} onClick={() => void confirmMerge()}>
                    Yes
                  </button>
                  <button type="button" onClick={() => setMergePick(null)}>
                    No
                  </button>
                </div>
              </>
            ) : (
              <>
                <p>Search the other account you have played.</p>
                <input
                  type="search"
                  value={mergeQuery}
                  placeholder="Type their tag"
                  autoFocus
                  onChange={(event) => setMergeQuery(event.target.value)}
                />
                <ul className="throne-merge__hits">
                  {mergeHits.length ? (
                    mergeHits.map((player) => (
                      <li key={player.id}>
                        <button type="button" onClick={() => setMergePick(player)}>
                          <span>{tagOf(player)}</span>
                          <small>
                            {[player.prefix, player.sets ? `${player.wins}–${player.losses}` : "no sets"]
                              .filter(Boolean)
                              .join(" · ")}
                          </small>
                        </button>
                      </li>
                    ))
                  ) : (
                    <li className="throne-merge__none">{mergeQuery.trim() ? "No tags match" : "Type part of a tag."}</li>
                  )}
                </ul>
              </>
            )}
          </div>
        </div>
      ) : null}

      {splitTarget ? (
        <div className="throne-confirm" role="presentation" onMouseDown={() => setSplitTarget(null)}>
          <div
            className="throne-confirm__panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="throne-split-title"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <h2 id="throne-split-title">Split account</h2>
            <p>
              Split {altAccountLabel(splitTarget.alt, tagOf(splitTarget.primary))} from {tagOf(splitTarget.primary)}?
              That account&apos;s sets go back to their own record.
            </p>
            <div className="throne-confirm__actions">
              <button type="button" className="throne-confirm__yes" disabled={Boolean(busyId)} onClick={() => void confirmSplit()}>
                Yes
              </button>
              <button type="button" onClick={() => setSplitTarget(null)}>
                No
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {unpinTarget ? (
        <div className="throne-confirm" role="presentation" onMouseDown={() => setUnpinTarget(null)}>
          <div
            className="throne-confirm__panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="throne-unpin-title"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <h2 id="throne-unpin-title">Unpin player</h2>
            <p>Are you sure you want to unpin {tagOf(unpinTarget)}?</p>
            <div className="throne-confirm__actions">
              <button type="button" className="throne-confirm__yes" onClick={() => void confirmUnpin()}>
                Yes
              </button>
              <button type="button" ref={noRef} onClick={() => setUnpinTarget(null)}>
                No
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
