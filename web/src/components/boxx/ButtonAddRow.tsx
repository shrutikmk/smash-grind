import { useState } from "react";
import "./ButtonAddRow.css";

type Option<T extends string> = { id: T; label: string };

type Props<T extends string> = {
  options: readonly Option<T>[];
  taken: readonly T[];
  onAdd: (id: T) => void;
  label: string;
  placeholder?: string;
};

export default function ButtonAddRow<T extends string>({
  options,
  taken,
  onAdd,
  label,
  placeholder = "Choose a button",
}: Props<T>) {
  const [pick, setPick] = useState<T | "">("");
  const used = new Set<string>(taken);
  const available = options.filter((option) => !used.has(option.id));
  const choice = available.some((option) => option.id === pick) ? pick : "";
  const chosen = available.find((option) => option.id === choice);

  return (
    <div className="button-add">
      <select
        aria-label={label}
        value={choice}
        disabled={available.length === 0}
        onChange={(event) => setPick(event.target.value as T | "")}
      >
        <option value="">{placeholder}</option>
        {available.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
      <button
        type="button"
        aria-label={chosen ? `Add ${chosen.label}` : `Add ${label}`}
        disabled={!choice}
        onClick={() => {
          if (!choice) return;
          onAdd(choice);
          setPick("");
        }}
      >
        +
      </button>
    </div>
  );
}
