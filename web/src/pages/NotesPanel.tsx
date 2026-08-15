import { useEffect, useState } from "react";
import { useOutletContext } from "react-router-dom";
import NoteEditor from "../components/NoteEditor";
import { migrateCharacterNote, setCharacterNote } from "../lib/notes";
import type { CharacterOutlet } from "./characterOutlet";

export default function NotesPanel() {
  const { fighter } = useOutletContext<CharacterOutlet>();
  const [html, setHtml] = useState("");

  useEffect(() => {
    setHtml(migrateCharacterNote(fighter.slug));
  }, [fighter]);

  return (
    <div className="hub__body hub__body--doc">
      <NoteEditor
        key={fighter.slug}
        docKey={fighter.slug}
        label={`Notes — ${fighter.name}`}
        value={html}
        placeholder="Combos, movement habits, stage picks, what to lab this week…"
        onChange={(value) => {
          setHtml(value);
          setCharacterNote(fighter.slug, value);
        }}
      />
    </div>
  );
}
