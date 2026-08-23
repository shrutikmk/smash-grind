export type BooyahListItem = {
  text: string;
  nested: string[];
  notes: string[];
};

export type BooyahBlock =
  | { type: "p"; text: string }
  | { type: "lead"; text: string }
  | { type: "quote"; lines: string[] }
  | { type: "table"; headers: string[]; rows: string[][] }
  | { type: "list"; items: BooyahListItem[] };

export type BooyahSection = {
  id: string;
  title: string;
  blocks: BooyahBlock[];
  variants: { title: string; blocks: BooyahBlock[] }[];
};

export type BooyahDoc = {
  name: string;
  number: string;
  slug: string;
  glance: { setup: string; window: string }[];
  sections: BooyahSection[];
  sourceHref?: string;
};

export type BooyahChoice = {
  key: string;
  label: string;
};

const RAW = import.meta.glob("../../../booyah/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

const BY_SLUG = new Map<string, string>();
for (const [filePath, text] of Object.entries(RAW)) {
  const file = filePath.split("/").pop() ?? "";
  if (file === "README.md") continue;
  BY_SLUG.set(file.replace(/\.md$/, ""), text);
}

const MULTI: Record<string, BooyahChoice[]> = {
  "pokemon-trainer": [
    { key: "squirtle", label: "Squirtle" },
    { key: "ivysaur", label: "Ivysaur" },
    { key: "charizard", label: "Charizard" },
  ],
  "pyra-mythra": [
    { key: "pyra", label: "Pyra" },
    { key: "mythra", label: "Mythra" },
  ],
  samus: [
    { key: "samus", label: "Samus" },
    { key: "dark_samus", label: "Dark Samus" },
  ],
  pit: [
    { key: "pit", label: "Pit" },
    { key: "dark_pit", label: "Dark Pit" },
  ],
  peach: [
    { key: "peach", label: "Peach" },
    { key: "daisy", label: "Daisy" },
  ],
  belmonts: [
    { key: "simon", label: "Simon" },
    { key: "richter", label: "Richter" },
  ],
};

export function booyahChoicesFor(fighterSlug: string): BooyahChoice[] {
  return MULTI[fighterSlug] ?? [{ key: fighterSlug.replaceAll("-", "_"), label: "" }];
}

export function loadBooyahDoc(key: string): BooyahDoc | undefined {
  const raw = BY_SLUG.get(key);
  if (!raw) return undefined;
  return parseBooyahDoc(raw, key);
}

function slugify(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function parseFrontmatter(raw: string): { meta: Record<string, string>; body: string } {
  if (!raw.startsWith("---\n")) return { meta: {}, body: raw };
  const end = raw.indexOf("\n---\n", 4);
  if (end < 0) return { meta: {}, body: raw };
  const meta: Record<string, string> = {};
  for (const line of raw.slice(4, end).split("\n")) {
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    meta[line.slice(0, colon).trim()] = line.slice(colon + 1).trim().replace(/^"|"$/g, "");
  }
  return { meta, body: raw.slice(end + 5) };
}

function splitCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((cell) => cell.trim());
}

function isDivider(line: string): boolean {
  return /^\|?\s*:?-{3,}/.test(line.trim());
}

function isLead(text: string): boolean {
  const t = text.trim();
  if (t.startsWith("Guaranteed kill at")) return true;
  if (/^\*\*[^*]+\*\*/.test(t) && t.length < 80) return true;
  return false;
}

function parseBlocks(lines: string[]): BooyahBlock[] {
  const blocks: BooyahBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (!line.trim()) {
      i += 1;
      continue;
    }

    if (line.trim().startsWith("|")) {
      const chunk: string[] = [];
      while (i < lines.length && (lines[i] ?? "").trim().startsWith("|")) {
        chunk.push((lines[i] ?? "").trim());
        i += 1;
      }
      if (chunk.length >= 2 && isDivider(chunk[1] ?? "")) {
        blocks.push({
          type: "table",
          headers: splitCells(chunk[0] ?? ""),
          rows: chunk.slice(2).map(splitCells),
        });
      }
      continue;
    }

    if (line.trim().startsWith(">")) {
      const quotes: string[] = [];
      while (i < lines.length && (lines[i] ?? "").trim().startsWith(">")) {
        quotes.push((lines[i] ?? "").replace(/^\s*>\s?/, ""));
        i += 1;
      }
      blocks.push({ type: "quote", lines: quotes.filter(Boolean) });
      continue;
    }

    if (/^(\s*-\s|  )/.test(line) && (line.startsWith("- ") || line.startsWith("  "))) {
      const items: BooyahListItem[] = [];
      let current: BooyahListItem | undefined;
      while (i < lines.length) {
        const row = lines[i] ?? "";
        if (!row.trim()) {
          i += 1;
          if (current && items.at(-1) !== current) items.push(current);
          break;
        }
        if (row.startsWith("- ")) {
          if (current) items.push(current);
          current = { text: row.slice(2), nested: [], notes: [] };
          i += 1;
          continue;
        }
        if (row.startsWith("  - ") && current) {
          current.nested.push(row.slice(4));
          i += 1;
          continue;
        }
        if (row.startsWith("  ") && current) {
          current.notes.push(row.trim());
          i += 1;
          continue;
        }
        break;
      }
      if (current && items.at(-1) !== current) items.push(current);
      if (items.length) blocks.push({ type: "list", items });
      continue;
    }

    const text = line.trim();
    blocks.push({ type: isLead(text) ? "lead" : "p", text });
    i += 1;
  }

  return blocks;
}

export function parseBooyahDoc(raw: string, fallbackSlug: string): BooyahDoc {
  const { meta, body } = parseFrontmatter(raw);
  const lines = body.split("\n");
  let glance: { setup: string; window: string }[] = [];
  const sections: BooyahSection[] = [];
  let sourceHref: string | undefined;
  let glanceSection: BooyahSection | undefined;

  let current: BooyahSection | undefined;
  let variantTitle: string | undefined;
  let bucket: string[] = [];

  const flush = () => {
    const blocks = parseBlocks(bucket);
    bucket = [];
    if (!current) return;
    if (variantTitle) {
      current.variants.push({ title: variantTitle, blocks });
      variantTitle = undefined;
      return;
    }
    current.blocks.push(...blocks);
  };

  for (const line of lines) {
    const source = line.match(/^Source:\s*\[.*?\]\((https?:\/\/[^)]+)\)/);
    if (source) {
      sourceHref = source[1];
      continue;
    }
    if (line.trim() === "---") continue;
    if (line.startsWith("# ")) continue;
    if (/^Fighter\s+\*\*/.test(line)) continue;

    if (line.startsWith("## ")) {
      flush();
      const title = line.slice(3).trim();
      if (title === "At a glance") {
        current = { id: "at-a-glance", title, blocks: [], variants: [] };
        glanceSection = current;
        continue;
      }
      current = { id: slugify(title) || "section", title, blocks: [], variants: [] };
      sections.push(current);
      continue;
    }

    if (line.startsWith("### ")) {
      flush();
      variantTitle = line.slice(4).trim();
      continue;
    }

    if (current) bucket.push(line);
  }
  flush();

  const glanceTable = glanceSection?.blocks.find((block) => block.type === "table");
  if (glanceTable && glanceTable.type === "table") {
    glance = glanceTable.rows.map((row) => ({
      setup: row[0] ?? "",
      window: row[1] ?? "",
    }));
  }

  return {
    name: meta.name ?? fallbackSlug,
    number: meta.number ?? "",
    slug: meta.slug ?? fallbackSlug,
    glance,
    sections,
    sourceHref,
  };
}
