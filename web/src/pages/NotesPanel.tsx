import { useState } from "react";
import { useOutletContext } from "react-router-dom";
import NoteEditor from "../components/NoteEditor";
import type { Fighter } from "../data/fighters";
import { migrateCharacterNote, setCharacterNote } from "../lib/notes";
import type { CharacterOutlet } from "./characterOutlet";

export default function NotesPanel() {
  const { fighter, storeId } = useOutletContext<CharacterOutlet>();
  return <CharacterNotes key={storeId} fighter={fighter} storeId={storeId} />;
}

function CharacterNotes({ fighter, storeId }: { fighter: Fighter; storeId: string }) {
  const [html, setHtml] = useState(() => migrateCharacterNote(storeId));

  return (
    <div className="hub__body hub__body--doc">
      <NoteEditor
        docKey={storeId}
        label={`Notes — ${fighter.name}`}
        value={html}
        placeholder="Combos, movement habits, stage picks, what to lab this week…"
        fighterSlug={fighter.slug}
        reviewClipsFrom={storeId}
        onChange={(value) => {
          setHtml(value);
          setCharacterNote(storeId, value);
        }}
      />
    </div>
  );
}
