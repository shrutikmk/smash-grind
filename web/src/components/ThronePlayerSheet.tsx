import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import FighterPicker, { toggleSlug } from "./FighterPicker";
import { fighterHeadSrc, getFighter } from "../data/fighters";
import {
  DEFAULT_MAIN,
  MAINS,
  getMain,
  isMainSlug,
  notesFighterPath,
  notesPlayerPath,
  notesVodPath,
  storeId,
  type MainSlug,
} from "../data/mains";
import { addPlayer } from "../lib/players";
import { type PlayerCharacter, type PlayerWinrate } from "../lib/stats";
import { playerNoteTarget, readDeskVods, rememberDeskVod, type DeskVod } from "../lib/throneDesk";
import { createLinkedVod, formatTimestamp, syncVodCharacters } from "../lib/vods";
import { fetchVodInfo, startVodDownload } from "../lib/vodsApi";
import "./VodCharacterEditor.css";

function tagOf(player: PlayerWinrate): string {
  return player.gamerTag.trim() || player.name.trim() || player.id;
}

function charactersOf(player: PlayerWinrate): PlayerCharacter[] {
  if (Array.isArray(player.characters)) return player.characters;
  return player.character ? [player.character] : [];
}

export function ThroneDeskActions({ player }: { player: PlayerWinrate }) {
  const navigate = useNavigate();
  const tag = tagOf(player);
  const characters = charactersOf(player);
  const firstSlug = useRef(characters[0]?.slug ?? "");
  firstSlug.current = characters[0]?.slug ?? "";
  const oppLabel = useId();
  const [pane, setPane] = useState<"" | "vod" | "note" | "character">("");
  const [url, setUrl] = useState("");
  const [meSlugs, setMeSlugs] = useState<MainSlug[]>([DEFAULT_MAIN]);
  const [oppSlugs, setOppSlugs] = useState<string[]>(() => (characters[0] ? [characters[0].slug] : []));
  const [vodError, setVodError] = useState("");
  const [vodBusy, setVodBusy] = useState(false);
  const [reviews, setReviews] = useState<DeskVod[]>(() => readDeskVods(player.id));
  const [noteError, setNoteError] = useState("");
  const [noteLink, setNoteLink] = useState<{ name: string; href: string } | null>(null);

  useEffect(() => {
    setPane("");
    setUrl("");
    setMeSlugs([DEFAULT_MAIN]);
    setOppSlugs(firstSlug.current ? [firstSlug.current] : []);
    setVodError("");
    setVodBusy(false);
    setReviews(readDeskVods(player.id));
    setNoteError("");
    setNoteLink(null);
  }, [player.id]);

  function fileNote() {
    const home = playerNoteTarget(characters);
    if (!home) {
      setNoteLink(null);
      setNoteError("Add their characters first. The note goes under the first one.");
      setPane("note");
      return;
    }
    const created = addPlayer(storeId(DEFAULT_MAIN, home.slug), tag);
    if (!created) {
      setNoteLink(null);
      setNoteError("Could not create that note.");
      setPane("note");
      return;
    }
    setNoteError("");
    setNoteLink({ name: home.name, href: notesPlayerPath(DEFAULT_MAIN, home.slug, created.id) });
    setPane("note");
  }

  async function submitVod(event: FormEvent) {
    event.preventDefault();
    const trimmed = url.trim();
    if (!trimmed || vodBusy) return;
    if (!meSlugs.length || !oppSlugs.length) {
      setVodError("Pick your character and one of theirs.");
      return;
    }
    setVodBusy(true);
    setVodError("");
    try {
      const info = await fetchVodInfo(trimmed);
      const primaryMe = meSlugs[0];
      const primaryOpp = oppSlugs[0];
      const sid = storeId(primaryMe, primaryOpp);
      const stamps =
        info.start_seconds > 0 ? [{ start: formatTimestamp(info.start_seconds), end: "", label: "" }] : [];
      const vod = createLinkedVod(sid, {
        title: info.title || `${tag} VOD`,
        url: info.url || trimmed,
        platform: info.platform,
        thumbnail: info.thumbnail,
        durationLabel: info.duration_label,
        embedUrl: info.embed_url,
        timestamps: stamps,
        meSlugs,
        oppSlugs,
      });
      syncVodCharacters(sid, vod, meSlugs, oppSlugs);
      void startVodDownload({
        id: vod.id,
        url: vod.url || trimmed,
        title: vod.title,
        start: stamps[0]?.start || "",
        end: "",
      }).catch(() => undefined);
      const saved: DeskVod = {
        id: vod.id,
        title: vod.title,
        meSlug: primaryMe,
        oppSlug: primaryOpp,
        createdAt: vod.createdAt,
      };
      setReviews(rememberDeskVod(player.id, saved));
      setUrl("");
      setPane("");
    } catch (err) {
      setVodError(err instanceof Error ? err.message : "Could not add that VOD");
    } finally {
      setVodBusy(false);
    }
  }

  return (
    <section className="throne-section throne-desk" aria-label="Player tools">
      <div className="throne-sheet__menu">
        <button
          type="button"
          aria-expanded={pane === "vod"}
          onClick={() => {
            setOppSlugs((prev) => (prev.length ? prev : characters[0] ? [characters[0].slug] : []));
            setPane((current) => (current === "vod" ? "" : "vod"));
          }}
        >
          Review a VOD
        </button>
        <button type="button" aria-expanded={pane === "note"} onClick={fileNote}>
          Player note
        </button>
        <button
          type="button"
          aria-expanded={pane === "character"}
          disabled={!characters.length}
          onClick={() => {
            if (characters.length === 1) {
              navigate(notesFighterPath(DEFAULT_MAIN, characters[0].slug));
              return;
            }
            setPane((current) => (current === "character" ? "" : "character"));
          }}
        >
          Character note
        </button>
      </div>

      {pane === "character" ? (
        <div className="throne-sheet__characters" role="group" aria-label="Choose a character note">
          {characters.map((character) => (
            <button
              key={character.slug}
              type="button"
              onClick={() => navigate(notesFighterPath(DEFAULT_MAIN, character.slug))}
            >
              <img src={fighterHeadSrc(character.slug)} alt="" width={28} height={28} />
              <span>{character.name}</span>
            </button>
          ))}
        </div>
      ) : null}

      {pane === "vod" ? (
        <form className="throne-sheet__vod" onSubmit={(event) => void submitVod(event)}>
          <label>
            <span className="visually-hidden">Video link</span>
            <input
              type="url"
              value={url}
              placeholder="YouTube, Twitch, or X link"
              autoComplete="off"
              onChange={(event) => setUrl(event.target.value)}
            />
          </label>
          <div className="throne-sheet__chars">
            <div className="vod-chars__mains" role="group" aria-label="Your characters">
              {MAINS.map((item) => (
                <button
                  key={item.slug}
                  type="button"
                  className={meSlugs.includes(item.slug) ? "is-on" : ""}
                  title={item.name}
                  aria-pressed={meSlugs.includes(item.slug)}
                  onClick={() => {
                    const next = toggleSlug(meSlugs, item.slug).filter(isMainSlug);
                    if (!next.length) return;
                    setMeSlugs(next);
                  }}
                >
                  <img src={fighterHeadSrc(item.slug)} alt="" width={22} height={22} />
                  <span className="visually-hidden">{item.name}</span>
                </button>
              ))}
            </div>
            <span className="vod-chars__vs" aria-hidden="true">
              vs
            </span>
            <div className="throne-sheet__opp">
              <span className="visually-hidden" id={oppLabel}>
                Characters in this VOD
              </span>
              <FighterPicker compact minCount={1} values={oppSlugs} labelledBy={oppLabel} onChange={setOppSlugs} />
            </div>
          </div>
          {vodError ? <p className="throne-sheet__error">{vodError}</p> : null}
          <button type="submit" disabled={vodBusy || !url.trim() || !oppSlugs.length}>
            {vodBusy ? "Adding…" : "Add to review"}
          </button>
        </form>
      ) : null}

      {pane === "note" ? (
        <div className="throne-sheet__note">
          {noteError ? <p className="throne-sheet__error">{noteError}</p> : null}
          {noteLink ? (
            <p>
              Filed under {noteLink.name}.{" "}
              <a href={noteLink.href} target="_blank" rel="noopener noreferrer">
                Open
              </a>
            </p>
          ) : null}
        </div>
      ) : null}

      {reviews.length ? (
        <ul className="throne-sheet__reviews">
          {reviews.map((review) => {
            const me = getMain(review.meSlug)?.name || review.meSlug;
            const opp = getFighter(review.oppSlug)?.name || review.oppSlug;
            const href = notesVodPath(
              isMainSlug(review.meSlug) ? review.meSlug : DEFAULT_MAIN,
              review.oppSlug,
              review.id,
            );
            return (
              <li key={review.id}>
                <span>
                  <strong>{review.title}</strong>
                  <small>
                    {me} vs {opp}
                  </small>
                </span>
                <a href={href} target="_blank" rel="noopener noreferrer">
                  Open
                </a>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}

export default function ThronePlayerSheet({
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
  const tag = tagOf(player);
  const characters = charactersOf(player);
  const dialogRef = useRef<HTMLDivElement>(null);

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
        className="throne-confirm__panel throne-roster throne-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="throne-roster-title"
        ref={dialogRef}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <h2 id="throne-roster-title">{tag}</h2>
        <p>Add the characters they play, and remove any they dropped.</p>
        <FighterPicker values={characters.map((character) => character.slug)} onChange={onCharacters} />
        {rosterError ? <p className="throne-sheet__error">{rosterError}</p> : null}

        <div className="throne-confirm__actions">
          <button type="button" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
