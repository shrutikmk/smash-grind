import { useState } from "react";
import {
  BOXX_BUTTONS,
  BUTTON_LABELS,
  PLUGIN_BUTTON_NAMES,
  canonicalChord,
  chordCaption,
  chordKey,
  pluginButtonsOf,
  type BoxxButtonId,
  type StudioProfile,
} from "../../lib/boxx/types";
import ButtonAddRow from "./ButtonAddRow";
import "./PluginHoldMenu.css";

type Props = {
  buttons: BoxxButtonId[];
  others: StudioProfile[];
  onChange: (buttons: BoxxButtonId[]) => void;
};

export default function PluginHoldMenu({ buttons, others, onChange }: Props) {
  const [clash, setClash] = useState<string | null>(null);
  const chord = canonicalChord(buttons);

  const apply = (next: BoxxButtonId[]) => {
    const canonical = canonicalChord(next);
    const key = chordKey(canonical);
    if (key) {
      const taken = others.find(
        (profile) => profile.archived !== true && chordKey(pluginButtonsOf(profile)) === key,
      );
      if (taken) {
        setClash(taken.name);
        return;
      }
    }
    setClash(null);
    onChange(canonical);
  };

  return (
    <fieldset className="hold-menu">
      <legend>Plugin hold</legend>
      <div className="hold-menu__row">
        {chord.map((id) => (
          <span key={id} className="hold-menu__chip">
            {BUTTON_LABELS[id]}
            <button
              type="button"
              aria-label={`Remove ${PLUGIN_BUTTON_NAMES[id]}`}
              onClick={() => apply(chord.filter((button) => button !== id))}
            >
              −
            </button>
          </span>
        ))}
      </div>
      <ButtonAddRow
        options={BOXX_BUTTONS.map((id) => ({ id, label: PLUGIN_BUTTON_NAMES[id] }))}
        taken={chord}
        label="Plug-in button"
        onAdd={(id) => apply([...chord, id])}
      />
      <p className={`hold-menu__hint ${clash ? "hold-menu__hint--clash" : ""}`}>
        {clash
          ? `That chord is already used by ${clash}.`
          : chord.length === 0
            ? "No plug-in hold. This profile is not selected when you plug in."
            : `${chordCaption(chord)}. The longest matching chord wins.`}
      </p>
    </fieldset>
  );
}
