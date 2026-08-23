import { getFighter, type Fighter } from "./fighters";

export const MAINS = [
  { slug: "inkling", name: "Inkling" },
  { slug: "terry", name: "Terry" },
  { slug: "hero", name: "Hero" },
] as const;

export type MainSlug = (typeof MAINS)[number]["slug"];

export const DEFAULT_MAIN: MainSlug = "inkling";

export function isMainSlug(value: string): value is MainSlug {
  return MAINS.some((main) => main.slug === value);
}

export function parseMainSlug(value: string): MainSlug | null {
  const lower = value.toLowerCase();
  return isMainSlug(lower) ? lower : null;
}

export function getMain(slug: string): (typeof MAINS)[number] | undefined {
  return MAINS.find((main) => main.slug === slug);
}

export function mainFighter(slug: MainSlug): Fighter {
  const fighter = getFighter(slug);
  if (!fighter) {
    throw new Error(`Missing main fighter: ${slug}`);
  }
  return fighter;
}

/** Store id for data/notes/{id}.json. Inkling keeps existing keys; other mains are namespaced. */
export function storeId(main: MainSlug, fighterSlug: string): string {
  return main === DEFAULT_MAIN ? fighterSlug : `${main}--${fighterSlug}`;
}

export function parseStoreId(id: string): { main: MainSlug; fighterSlug: string } | null {
  if (!id) return null;
  for (const item of MAINS) {
    if (item.slug === DEFAULT_MAIN) continue;
    const prefix = `${item.slug}--`;
    if (id.startsWith(prefix)) {
      const fighterSlug = id.slice(prefix.length);
      return fighterSlug ? { main: item.slug, fighterSlug } : null;
    }
  }
  return { main: DEFAULT_MAIN, fighterSlug: id };
}

export function notesRosterPath(main: MainSlug): string {
  return `/notes/${main}`;
}

export function notesFighterPath(main: MainSlug, fighterSlug: string, section = ""): string {
  const base = `/notes/${main}/${fighterSlug}`;
  return section ? `${base}/${section}` : base;
}

export function notesVodPath(main: MainSlug, fighterSlug: string, vodId: string): string {
  return `${notesFighterPath(main, fighterSlug, "vods")}/${vodId}`;
}

export function notesPlayerPath(main: MainSlug, fighterSlug: string, playerId: string): string {
  return `${notesFighterPath(main, fighterSlug, "players")}/${playerId}`;
}
