import type { Editor } from "@tiptap/react";

export type NotePassage = {
  id: string;
  from: number;
  to: number;
  text: string;
};

export type NoteTopic = {
  id: string;
  label: string;
  colorIndex: number;
  color: string;
  spans: { from: number; to: number }[];
};

const MIN_CHARS = 12;

export function passageFingerprint(passages: Pick<NotePassage, "text">[]): string {
  return passages.map((p) => p.text).join("\n");
}

export function extractNotePassages(editor: Editor): NotePassage[] {
  const out: NotePassage[] = [];
  let heading = "";
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === "heading") {
      heading = node.textContent.replace(/\s+/g, " ").trim();
      return;
    }
    if (node.type.name === "paragraph" || node.type.name === "blockquote") {
      const body = node.textContent.replace(/\s+/g, " ").trim();
      if (body.length >= MIN_CHARS) {
        const text = heading ? `${heading} · ${body}` : body;
        const from = pos + 1;
        const to = pos + node.nodeSize - 1;
        if (from < to) out.push({ id: String(out.length), from, to, text });
      }
    }
  });
  return out.slice(0, 80);
}

export async function scanNoteTopics(
  body: {
    passages: { id: string; text: string }[];
    main?: string;
    opponent?: string;
  },
  signal?: AbortSignal,
): Promise<{ topics: { id: string; label: string; passage_ids: string[] }[]; backend?: string }> {
  const res = await fetch("/api/coach/topics", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (res.status === 429) {
    throw new Error("Coach is busy — wait a moment and retry.");
  }
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || `topics failed ${res.status}`);
  }
  return res.json();
}
