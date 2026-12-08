import { useEffect, useRef, useState, type CSSProperties } from "react";
import { getMain, mainFighter, type MainSlug } from "../data/mains";
import {
  PRACTICE_CLOCK_EVENT,
  PRACTICE_CLOCK_STORAGE_KEY,
  commitPracticeClock,
  defaultPracticeClockMs,
  formatPracticeClock,
  liveRemainingMs,
  parseTimerClockInput,
  pausePracticeClock,
  readPracticeClock,
  hydratePracticeClocks,
  resetPracticeClock,
  settlePracticeClocks,
  startPracticeClock,
  writePracticeClock,
  type PracticeClock as Clock,
} from "../lib/practiceClock";
import "./PracticeClock.css";

type Props = {
  main: MainSlug;
};

function playLabelFor(clock: Clock, editing: boolean, idle: boolean): string {
  if (editing) return "Start";
  if (clock.running) return "Pause";
  if (clock.done) return "Restart";
  if (idle) return "Start";
  return "Continue";
}

export default function PracticeClock({ main }: Props) {
  const name = getMain(main)?.name ?? "Character";
  const fighter = mainFighter(main);
  const [clock, setClock] = useState<Clock>(() => readPracticeClock(main));
  const [now, setNow] = useState(() => Date.now());
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const rootRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const editingRef = useRef(false);
  const draftRef = useRef("");
  editingRef.current = editing;
  draftRef.current = draft;

  useEffect(() => {
    editingRef.current = false;
    setEditing(false);
    setClock(readPracticeClock(main));
  }, [main]);

  useEffect(() => {
    let cancelled = false;
    void hydratePracticeClocks().then((adopted) => {
      if (cancelled || !adopted) return;
      setClock(readPracticeClock(main));
      setNow(Date.now());
    });
    return () => {
      cancelled = true;
    };
  }, [main]);

  useEffect(() => {
    const id = window.setInterval(() => {
      const changed = settlePracticeClocks();
      setNow(Date.now());
      if (changed) setClock(readPracticeClock(main));
    }, 250);
    const sync = () => setClock(readPracticeClock(main));
    const onStorage = (event: StorageEvent) => {
      if (event.key !== PRACTICE_CLOCK_STORAGE_KEY && event.key !== null) return;
      sync();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(PRACTICE_CLOCK_EVENT, sync);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(PRACTICE_CLOCK_EVENT, sync);
    };
  }, [main]);

  useEffect(() => {
    if (!editing) return;
    inputRef.current?.select();
  }, [editing]);

  const defaultLabel = formatPracticeClock(defaultPracticeClockMs(main));
  const remaining = liveRemainingMs(clock, now);
  const idle = !clock.running && !clock.done && !clock.customized && clock.remainingMs >= clock.durationMs;
  const playLabel = playLabelFor(clock, editing, idle);
  const shown = editing ? draft : formatPracticeClock(clock.running ? remaining : clock.remainingMs);

  function beginEdit() {
    if (editingRef.current) return;
    const current = readPracticeClock(main);
    const paused = pausePracticeClock(current);
    if (paused !== current) {
      writePracticeClock(main, paused);
      setClock(paused);
    }
    const text = formatPracticeClock(paused.remainingMs);
    draftRef.current = text;
    setDraft(text);
    editingRef.current = true;
    setEditing(true);
  }

  function finishEdit(startAfter: boolean) {
    if (!editingRef.current) return;
    editingRef.current = false;
    setEditing(false);
    const ms = parseTimerClockInput(draftRef.current);
    if (ms == null) return;
    let next = commitPracticeClock(main, ms);
    if (startAfter) next = startPracticeClock(next);
    writePracticeClock(main, next);
    setClock(next);
    setNow(Date.now());
  }

  function toggle() {
    if (editingRef.current) {
      finishEdit(true);
      return;
    }
    const current = readPracticeClock(main);
    const next = current.running ? pausePracticeClock(current) : startPracticeClock(current);
    writePracticeClock(main, next);
    setClock(next);
    setNow(Date.now());
  }

  function restart() {
    editingRef.current = false;
    setEditing(false);
    const next = resetPracticeClock(main);
    writePracticeClock(main, next);
    setClock(next);
    setNow(Date.now());
  }

  const stateClass = [
    "practice-clock",
    "practice-clock--inline",
    editing ? "is-editing" : "",
    clock.running && !editing ? "is-running" : "",
    !clock.running && !clock.done ? "is-paused" : "",
    idle && !editing ? "is-idle" : "",
    clock.done && !editing ? "is-done" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <section
      ref={rootRef}
      className={stateClass}
      aria-label={`${name} practice timer`}
      style={
        {
          "--mode-c": fighter.color,
        } as CSSProperties
      }
    >
      <div className="practice-clock__controls">
        <button
          type="button"
          className="practice-clock__btn practice-clock__play"
          aria-label={`${playLabel} ${name} timer`}
          title={`${playLabel} timer`}
          aria-pressed={clock.running && !editing}
          onMouseDown={(event) => event.preventDefault()}
          onClick={toggle}
        >
          {clock.running && !editing ? "⏸" : "▶"}
        </button>
        <input
          ref={inputRef}
          className="practice-clock__time"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          aria-label={`Edit ${name} timer. Type a time, then press play or Enter.`}
          title="Click to type a time, then press play"
          value={shown}
          onFocus={beginEdit}
          onClick={beginEdit}
          onChange={(event) => {
            draftRef.current = event.target.value;
            setDraft(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              finishEdit(true);
              inputRef.current?.blur();
            } else if (event.key === "Escape") {
              event.preventDefault();
              editingRef.current = false;
              setEditing(false);
              inputRef.current?.blur();
            }
          }}
          onBlur={() => {
            window.setTimeout(() => {
              if (!editingRef.current) return;
              if (rootRef.current?.contains(document.activeElement)) return;
              finishEdit(false);
            }, 0);
          }}
        />
        <button
          type="button"
          className="practice-clock__btn practice-clock__restart"
          aria-label={`Restart ${name} timer at ${defaultLabel}`}
          title={`Restart at ${defaultLabel}`}
          onMouseDown={(event) => event.preventDefault()}
          onClick={restart}
        >
          ↺
        </button>
      </div>
    </section>
  );
}
