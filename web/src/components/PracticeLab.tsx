import { useEffect, useRef, useState } from "react";
import { MAINS, type MainSlug } from "../data/mains";
import { fighterHeadSrc } from "../data/fighters";
import {
  emptyItem,
  emptyRoutine,
  fetchLab,
  normalizeLab,
  saveLab,
  type LabDoc,
  type LabItem,
  type LabRoutine,
} from "../lib/practiceLab";
import "./PracticeLab.css";

const SAVE_MS = 400;

function updateItems(list: LabItem[], id: string, patch: Partial<LabItem>): LabItem[] {
  return list.map((item) => (item.id === id ? { ...item, ...patch } : item));
}

function BulletList({
  items,
  placeholder,
  onChange,
}: {
  items: LabItem[];
  placeholder: string;
  onChange: (next: LabItem[]) => void;
}) {
  function add() {
    onChange([...items, emptyItem()]);
  }

  function change(id: string, patch: Partial<LabItem>) {
    onChange(updateItems(items, id, patch));
  }

  function remove(id: string) {
    onChange(items.filter((item) => item.id !== id));
  }

  return (
    <ul className="lab-list">
      {items.map((item) => (
        <li key={item.id} className={item.done ? "is-done" : ""}>
          <label className="lab-list__check">
            <input
              type="checkbox"
              checked={item.done}
              onChange={(event) => change(item.id, { done: event.target.checked })}
            />
            <span className="visually-hidden">Done</span>
          </label>
          <input
            type="text"
            value={item.text}
            placeholder={placeholder}
            onChange={(event) => change(item.id, { text: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                add();
              }
            }}
            onBlur={() => {
              if (!item.text.trim() && items.length > 1) remove(item.id);
            }}
          />
          <button type="button" className="lab-list__del" aria-label="Remove" onClick={() => remove(item.id)}>
            ×
          </button>
        </li>
      ))}
      <li className="lab-list__add">
        <button type="button" onClick={add}>
          + Add
        </button>
      </li>
    </ul>
  );
}

export default function PracticeLab() {
  const [doc, setDoc] = useState<LabDoc>(() => normalizeLab(null));
  const [main, setMain] = useState<MainSlug>("inkling");
  const [error, setError] = useState("");
  const timer = useRef(0);
  const skip = useRef(true);
  const ready = useRef(false);

  useEffect(() => {
    let cancelled = false;
    fetchLab()
      .then((next) => {
        if (cancelled) return;
        skip.current = true;
        ready.current = true;
        setDoc(next);
      })
      .catch((err) => {
        if (!cancelled) {
          ready.current = true;
          setError(err instanceof Error ? err.message : String(err));
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!ready.current || skip.current) {
      skip.current = false;
      return;
    }
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      saveLab(doc).catch((err) => setError(err instanceof Error ? err.message : String(err)));
    }, SAVE_MS);
    return () => window.clearTimeout(timer.current);
  }, [doc]);

  function setInbox(inbox: LabItem[]) {
    setDoc((prev) => ({ ...prev, inbox }));
  }

  function setCharacterItems(next: LabItem[]) {
    setDoc((prev) => ({
      ...prev,
      characters: { ...prev.characters, [main]: next },
    }));
  }

  function setRoutines(routines: LabRoutine[]) {
    setDoc((prev) => ({ ...prev, routines }));
  }

  function patchRoutine(id: string, patch: Partial<LabRoutine>) {
    setRoutines(doc.routines.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  }

  return (
    <aside className="lab" aria-label="Practice lab">
      <section className="lab__pane">
        <header>
          <p>Inbox</p>
          <h2>Need to practice</h2>
        </header>
        <BulletList items={doc.inbox} placeholder="Something to lab…" onChange={setInbox} />
      </section>

      <section className="lab__pane">
        <header>
          <p>Mains</p>
          <h2>By character</h2>
        </header>
        <div className="lab__mains" role="tablist" aria-label="Your characters">
          {MAINS.map((item) => (
            <button
              key={item.slug}
              type="button"
              role="tab"
              aria-selected={main === item.slug}
              className={main === item.slug ? "is-on" : ""}
              onClick={() => setMain(item.slug)}
            >
              <img src={fighterHeadSrc(item.slug)} alt="" width={28} height={28} />
              {item.name}
            </button>
          ))}
        </div>
        <BulletList
          items={doc.characters[main]}
          placeholder={`Drill for ${MAINS.find((item) => item.slug === main)?.name ?? "this character"}…`}
          onChange={setCharacterItems}
        />
      </section>

      <section className="lab__pane">
        <header className="lab__pane-head">
          <div>
            <p>Training mode</p>
            <h2>Routines</h2>
          </div>
          <button type="button" className="lab__ghost" onClick={() => setRoutines([...doc.routines, emptyRoutine(main)])}>
            + Routine
          </button>
        </header>
        {doc.routines.length ? (
          <ul className="lab-routines">
            {doc.routines.map((routine) => (
              <li key={routine.id} className="lab-routine">
                <div className="lab-routine__bar">
                  <input
                    type="text"
                    className="lab-routine__title"
                    value={routine.title}
                    placeholder="Routine name"
                    onChange={(event) => patchRoutine(routine.id, { title: event.target.value })}
                  />
                  <select
                    value={routine.character}
                    aria-label="Character"
                    onChange={(event) =>
                      patchRoutine(routine.id, { character: event.target.value as MainSlug | "" })
                    }
                  >
                    <option value="">Any</option>
                    {MAINS.map((item) => (
                      <option key={item.slug} value={item.slug}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="lab-list__del"
                    aria-label="Delete routine"
                    onClick={() => setRoutines(doc.routines.filter((row) => row.id !== routine.id))}
                  >
                    ×
                  </button>
                </div>
                <BulletList
                  items={routine.steps}
                  placeholder="Training step…"
                  onChange={(steps) => patchRoutine(routine.id, { steps })}
                />
              </li>
            ))}
          </ul>
        ) : (
          <p className="lab__empty">Name a routine, then add the training-mode steps in order.</p>
        )}
      </section>
      {error ? <p className="lab__error">{error}</p> : null}
    </aside>
  );
}
