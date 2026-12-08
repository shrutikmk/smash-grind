import { useState } from "react";
import {
  BOXX_BUTTONS,
  BUTTON_LABELS,
  DIGITAL_OPTIONS,
  PLUGIN_BUTTON_NAMES,
  STICK_OPTIONS,
  applyMacros,
  canonicalChord,
  chordKey,
  macrosOf,
  type BoxxButtonId,
  type DigitalOut,
  type MacroFrame,
  type StickOctant,
  type StudioMacro,
  type StudioProfile,
} from "../../lib/boxx/types";
import ButtonAddRow from "./ButtonAddRow";
import "./MacroBoard.css";

type Props = {
  profile: StudioProfile;
  onChange: (profile: StudioProfile) => void;
};

const DIGITAL_LABELS: Record<DigitalOut, string> = {
  a: "A",
  b: "B",
  x: "X",
  y: "Y",
  z: "Z",
  l: "L",
  r: "R",
  start: "Start",
  lsClick: "LS click",
  rsClick: "RS click",
};

const DIGITAL_CHOICES = DIGITAL_OPTIONS.map((id) => ({ id, label: DIGITAL_LABELS[id] }));
const TRIGGER_CHOICES = BOXX_BUTTONS.map((id) => ({ id, label: PLUGIN_BUTTON_NAMES[id] }));

function orderedDigital(current: readonly DigitalOut[], add?: DigitalOut): DigitalOut[] {
  const next = new Set<DigitalOut>(current);
  if (add) next.add(add);
  return DIGITAL_OPTIONS.filter((item) => next.has(item));
}

function freshMacro(): StudioMacro {
  return {
    id: `macro-${Date.now()}`,
    trigger: [],
    kind: "holdLoop",
    frames: [{ stick: "neutral", digital: [] }],
  };
}

export default function MacroBoard({ profile, onChange }: Props) {
  const macros = macrosOf(profile);

  const commit = (next: StudioMacro[]) => {
    onChange(applyMacros(profile, next));
  };

  return (
    <section className="macro-board" aria-label="Macros">
      <header className="macro-board__head">
        <div>
          <h2>Macros</h2>
          <p>Every button stays stock RoA unless a card below claims it.</p>
        </div>
        <button type="button" className="macro-board__add" onClick={() => commit([...macros, freshMacro()])}>
          + Macro
        </button>
      </header>

      {macros.length === 0 ? (
        <p className="macro-board__empty">No macros yet. Add one for a button, or for several buttons held together.</p>
      ) : (
        <div className="macro-board__grid">
          {macros.map((macro) => (
            <MacroCard
              key={macro.id}
              macro={macro}
              others={macros.filter((item) => item.id !== macro.id)}
              onChange={(next) => commit(macros.map((item) => (item.id === macro.id ? next : item)))}
              onRemove={() => commit(macros.filter((item) => item.id !== macro.id))}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function MacroCard({
  macro,
  others,
  onChange,
  onRemove,
}: {
  macro: StudioMacro;
  others: StudioMacro[];
  onChange: (macro: StudioMacro) => void;
  onRemove: () => void;
}) {
  const [clash, setClash] = useState<string | null>(null);
  const trigger = canonicalChord(macro.trigger);
  const frames = macro.frames ?? [];

  const setTrigger = (next: BoxxButtonId[]) => {
    const canonical = canonicalChord(next);
    const key = chordKey(canonical);
    if (key) {
      const taken = others.find((item) => chordKey(item.trigger) === key);
      if (taken) {
        setClash(key.split("+").map((id) => PLUGIN_BUTTON_NAMES[id as BoxxButtonId]).join(" + "));
        return;
      }
    }
    setClash(null);
    onChange({ ...macro, trigger: canonical });
  };

  const setKind = (kind: StudioMacro["kind"]) => {
    if (kind === "remap") {
      onChange({ ...macro, kind, remapTo: macro.remapTo ?? "a", frames: undefined });
      return;
    }
    onChange({
      ...macro,
      kind,
      remapTo: undefined,
      frames: frames.length > 0 ? frames : [{ stick: "neutral", digital: [] }],
    });
  };

  const updateFrame = (index: number, frame: MacroFrame) => {
    const next = frames.slice();
    next[index] = frame;
    onChange({ ...macro, frames: next });
  };

  return (
    <article className="macro-card">
      <div className="macro-card__top">
        <h3>{trigger.length === 0 ? "New macro" : trigger.map((id) => PLUGIN_BUTTON_NAMES[id]).join(" + ")}</h3>
        <button type="button" className="macro-card__remove" onClick={onRemove}>
          Remove
        </button>
      </div>

      <div className="macro-card__trigger">
        <span className="macro-card__label">When held</span>
        <div className="macro-card__chips">
          {trigger.map((id) => (
            <span key={id} className="macro-card__chip">
              {BUTTON_LABELS[id]}
              <button type="button" aria-label={`Remove ${PLUGIN_BUTTON_NAMES[id]}`} onClick={() => setTrigger(trigger.filter((button) => button !== id))}>
                −
              </button>
            </span>
          ))}
        </div>
        <ButtonAddRow
          options={TRIGGER_CHOICES}
          taken={trigger}
          label="Trigger button"
          onAdd={(id) => setTrigger([...trigger, id])}
        />
        <p className={`macro-card__hint ${clash ? "macro-card__hint--clash" : ""}`}>
          {clash
            ? `${clash} already has a macro.`
            : trigger.length === 0
              ? "Pick a button, or several that must be held together."
              : trigger.length === 1
                ? "This button runs the macro. Everything else stays stock."
                : "All of these must be held together. A longer combination wins over a shorter one."}
        </p>
      </div>

      <label className="macro-card__label">
        Plays
        <select value={macro.kind} onChange={(event) => setKind(event.target.value as StudioMacro["kind"])}>
          <option value="holdLoop">Hold loop</option>
          <option value="oneShot">One-shot</option>
          <option value="remap">Remap</option>
        </select>
      </label>

      {macro.kind === "remap" ? (
        <label className="macro-card__label">
          Output
          <select
            value={macro.remapTo ?? "a"}
            onChange={(event) => onChange({ ...macro, remapTo: event.target.value as DigitalOut })}
          >
            {DIGITAL_OPTIONS.map((digital) => (
              <option key={digital} value={digital}>
                {digital}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <div className="macro-card__frames">
          <div className="macro-card__top">
            <span className="macro-card__label">Frames</span>
            <button
              type="button"
              className="macro-card__text"
              onClick={() => onChange({ ...macro, frames: [...frames, { stick: "neutral", digital: [] }] })}
            >
              + Frame
            </button>
          </div>
          {frames.map((frame, index) => (
            <div key={index} className="macro-card__frame">
              <span>F{index + 1}</span>
              <select
                value={frame.stick}
                aria-label={`Frame ${index + 1} stick`}
                onChange={(event) => updateFrame(index, { ...frame, stick: event.target.value as StickOctant })}
              >
                {STICK_OPTIONS.map((stick) => (
                  <option key={stick} value={stick}>
                    {stick}
                  </option>
                ))}
              </select>
              <div className="macro-card__inputs">
                <div className="macro-card__chips">
                  {orderedDigital(frame.digital).map((digital) => (
                      <span key={digital} className="macro-card__chip">
                        {DIGITAL_LABELS[digital]}
                        <button
                          type="button"
                          aria-label={`Remove ${DIGITAL_LABELS[digital]}`}
                          onClick={() =>
                            updateFrame(index, {
                              ...frame,
                              digital: frame.digital.filter((item) => item !== digital),
                            })
                          }
                        >
                          −
                        </button>
                      </span>
                    ))}
                </div>
                <ButtonAddRow
                  options={DIGITAL_CHOICES}
                  taken={frame.digital}
                  label={`Frame ${index + 1} input`}
                  placeholder="Choose an input"
                  onAdd={(id) => updateFrame(index, { ...frame, digital: orderedDigital(frame.digital, id) })}
                />
              </div>
              <button type="button" className="macro-card__text" onClick={() => onChange({ ...macro, frames: frames.filter((_, item) => item !== index) })}>
                Remove frame
              </button>
            </div>
          ))}
          <p className="macro-card__hint">
            {macro.kind === "holdLoop"
              ? "Loops while the trigger is held. Releasing stops it."
              : "Plays once. Release the trigger before it can run again."}
          </p>
        </div>
      )}
    </article>
  );
}
