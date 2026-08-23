import { MAINS, type MainSlug } from "../data/mains";

export type LabItem = {
  id: string;
  text: string;
  done: boolean;
};

export type LabRoutine = {
  id: string;
  title: string;
  character: MainSlug | "";
  steps: LabItem[];
};

export type LabDoc = {
  inbox: LabItem[];
  characters: Record<MainSlug, LabItem[]>;
  routines: LabRoutine[];
};

function emptyDoc(): LabDoc {
  return {
    inbox: [],
    characters: { inkling: [], terry: [], hero: [] },
    routines: [],
  };
}

export function newLabId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `lab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function emptyItem(): LabItem {
  return { id: newLabId(), text: "", done: false };
}

export function emptyRoutine(character: MainSlug | "" = ""): LabRoutine {
  return { id: newLabId(), title: "", character, steps: [emptyItem()] };
}

export function normalizeLab(raw: Partial<LabDoc> | null | undefined): LabDoc {
  const doc = emptyDoc();
  if (!raw || typeof raw !== "object") return doc;
  if (Array.isArray(raw.inbox)) doc.inbox = raw.inbox.map(asItem).filter(Boolean) as LabItem[];
  for (const main of MAINS) {
    const list = raw.characters?.[main.slug];
    doc.characters[main.slug] = Array.isArray(list) ? (list.map(asItem).filter(Boolean) as LabItem[]) : [];
  }
  if (Array.isArray(raw.routines)) {
    doc.routines = raw.routines
      .map((row) => {
        if (!row || typeof row !== "object" || !row.id) return null;
        const character = MAINS.some((main) => main.slug === row.character) ? row.character : "";
        return {
          id: String(row.id),
          title: String(row.title || ""),
          character: character as MainSlug | "",
          steps: Array.isArray(row.steps) ? (row.steps.map(asItem).filter(Boolean) as LabItem[]) : [],
        };
      })
      .filter((row): row is LabRoutine => row !== null);
  }
  return doc;
}

function asItem(row: LabItem | null | undefined): LabItem | null {
  if (!row || typeof row !== "object" || !row.id) return null;
  return { id: String(row.id), text: String(row.text || ""), done: Boolean(row.done) };
}

export async function fetchLab(): Promise<LabDoc> {
  const res = await fetch("/api/stats/lab");
  const body = (await res.json().catch(() => ({}))) as LabDoc & { error?: string };
  if (!res.ok) throw new Error(body.error || `lab failed (${res.status})`);
  return normalizeLab(body);
}

export async function saveLab(doc: LabDoc): Promise<LabDoc> {
  const res = await fetch("/api/stats/lab", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(doc),
  });
  const body = (await res.json().catch(() => ({}))) as LabDoc & { error?: string };
  if (!res.ok) throw new Error(body.error || `lab save failed (${res.status})`);
  return normalizeLab(body);
}
