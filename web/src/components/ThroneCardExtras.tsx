import { type FormEvent, useEffect, useState } from "react";
import { fighterHeadSrc } from "../data/fighters";
import { fetchPlayerH2H, type PlayerCharacter } from "../lib/stats";
import {
  addPracticeFor,
  assignPracticeFor,
  clearPracticeFor,
  readPracticeBoard,
  recentEvents,
  removePracticeFor,
  subscribePractice,
  type PracticePartner,
  type RecentEvent,
} from "../lib/throneDesk";

function CharacterMark({ slug, name }: { slug: string; name: string }) {
  const [broken, setBroken] = useState(false);
  if (broken) {
    return (
      <span className="throne-practice__mark throne-practice__mark--empty" aria-hidden="true">
        {name.slice(0, 1)}
      </span>
    );
  }
  return (
    <img
      className="throne-practice__mark"
      src={fighterHeadSrc(slug)}
      alt=""
      width={28}
      height={28}
      draggable={false}
      onError={() => setBroken(true)}
    />
  );
}

const EVENT_PREVIEW = 3;

export function ThroneEventLine({ playerId }: { playerId: string }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<{ id: string; status: "loading" | "ready" | "error"; lines: RecentEvent[] }>({
    id: "",
    status: "loading",
    lines: [],
  });

  useEffect(() => {
    let cancelled = false;
    setOpen(false);
    setState({ id: playerId, status: "loading", lines: [] });
    fetchPlayerH2H(playerId)
      .then((payload) => {
        if (cancelled) return;
        setState({ id: playerId, status: "ready", lines: recentEvents(payload.matches, Number.POSITIVE_INFINITY) });
      })
      .catch(() => {
        if (!cancelled) setState({ id: playerId, status: "error", lines: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [playerId]);

  const view = state.id === playerId ? state : { status: "loading" as const, lines: [] };
  const lines = view.lines;
  const shown = open ? lines : lines.slice(0, EVENT_PREVIEW);
  const more = lines.length > EVENT_PREVIEW;
  return (
    <section className="throne-section throne-events" aria-label="Recent events">
      <div className="throne-events__head">
        <h3 className="throne-section__title">Last events</h3>
        {more ? (
          <div className="throne-events__toggle" role="group" aria-label="Set history length">
            <button
              type="button"
              aria-pressed={!open}
              aria-label="Show the last few events"
              disabled={!open}
              onClick={() => setOpen(false)}
            >
              −
            </button>
            <button
              type="button"
              aria-pressed={open}
              aria-label="Show the full set history"
              disabled={open}
              onClick={() => setOpen(true)}
            >
              +
            </button>
          </div>
        ) : null}
      </div>
      {view.status === "loading" ? <p className="throne-events__empty">Loading set history…</p> : null}
      {view.status === "error" ? <p className="throne-events__empty">Set history unavailable.</p> : null}
      {view.status === "ready" && lines.length === 0 ? (
        <p className="throne-events__empty">No events logged.</p>
      ) : null}
      {view.status === "ready" && shown.length ? (
        <ul className="throne-events__list" data-open={open ? "1" : undefined}>
          {shown.map((line) => (
            <li key={line.key}>
              <span>{line.name}</span>
              <span className="throne-events__scores">
                {line.scores.map((score, index) => (
                  <span key={`${line.key}-${index}`} className={score.won ? "is-win" : "is-loss"}>
                    {score.text}
                  </span>
                ))}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

export function ThronePractice({
  playerId,
  characters,
  onEditCharacters,
}: {
  playerId: string;
  characters: PlayerCharacter[];
  onEditCharacters?: () => void;
}) {
  const slugs = characters.map((character) => character.slug);
  const slugKey = slugs.join("\0");
  const [partners, setPartners] = useState<PracticePartner[]>(() => readPracticeBoard(playerId, slugs));
  const [draft, setDraft] = useState("");

  useEffect(() => {
    const current = slugKey ? slugKey.split("\0") : [];
    setPartners(readPracticeBoard(playerId, current));
    setDraft("");
  }, [playerId, slugKey]);

  useEffect(() => {
    const current = slugKey ? slugKey.split("\0") : [];
    return subscribePractice(() => setPartners(readPracticeBoard(playerId, current)));
  }, [playerId, slugKey]);

  function addDraft(name: string) {
    setPartners(addPracticeFor(playerId, slugs, name));
    setDraft("");
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    addDraft(draft);
  }

  const known = new Set(characters.map((character) => character.slug));
  const pending = partners.filter((partner) => !known.has(partner.characterSlug));

  return (
    <section className="throne-section throne-practice" aria-label="People to practice with">
      <h3 className="throne-section__title">Practice with</h3>
      <form onSubmit={onSubmit}>
        <label className="visually-hidden" htmlFor={`throne-practice-${playerId}`}>
          Person to practice with
        </label>
        <input
          id={`throne-practice-${playerId}`}
          type="text"
          value={draft}
          placeholder="Name, then Enter"
          autoComplete="off"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            addDraft(event.currentTarget.value);
          }}
        />
      </form>
      {pending.length ? (
        <ul className="throne-practice__pending">
          {pending.map((partner) => (
            <li key={partner.id}>
              <span>{partner.name}</span>
              {characters.length ? (
                <span className="throne-practice__assign" role="group" aria-label={`Character for ${partner.name}`}>
                  {characters.map((character) => (
                    <button
                      key={character.slug}
                      type="button"
                      title={character.name}
                      aria-label={`File ${partner.name} under ${character.name}`}
                      onClick={() =>
                        setPartners(assignPracticeFor(playerId, slugs, partner.id, character.slug))
                      }
                    >
                      <CharacterMark slug={character.slug} name={character.name} />
                    </button>
                  ))}
                </span>
              ) : (
                <button type="button" className="throne-practice__need" onClick={onEditCharacters}>
                  Set their characters
                </button>
              )}
              <button
                type="button"
                className="throne-practice__remove"
                aria-label={`Remove ${partner.name}`}
                onClick={() => setPartners(removePracticeFor(playerId, slugs, partner.id))}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {characters.length ? (
        <ul className="throne-practice__rows">
          {characters.map((character) => {
            const filed = partners.filter((partner) => partner.characterSlug === character.slug);
            return (
              <li key={character.slug}>
                <CharacterMark slug={character.slug} name={character.name} />
                <span className="throne-practice__who">{character.name}</span>
                {filed.length ? (
                  <ul className="throne-practice__tags">
                    {filed.map((partner) => (
                      <li key={partner.id}>
                        {characters.length > 1 ? (
                          <button
                            type="button"
                            title="Move to another character"
                            onClick={() => setPartners(clearPracticeFor(playerId, slugs, partner.id))}
                          >
                            {partner.name}
                          </button>
                        ) : (
                          <span>{partner.name}</span>
                        )}
                        <button
                          type="button"
                          aria-label={`Remove ${partner.name}`}
                          onClick={() => setPartners(removePracticeFor(playerId, slugs, partner.id))}
                        >
                          ×
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <span className="throne-practice__none">No one yet</span>
                )}
              </li>
            );
          })}
        </ul>
      ) : pending.length === 0 ? (
        <p className="throne-events__empty">
          Add their characters, then file each person under the one they play.
        </p>
      ) : null}
    </section>
  );
}
