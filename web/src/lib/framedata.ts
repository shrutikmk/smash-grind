export type FrameAsset = {
  id: number;
  sort_index: number;
  label: string | null;
  variant: string;
  source_url: string;
  rel_path: string;
  kind: string;
  bytes: number | null;
  url: string;
};

export type FrameMove = {
  id: number;
  category: string;
  category_label: string;
  sort_index: number;
  name: string;
  startup: string | null;
  total_frames: string | null;
  landing_lag: string | null;
  notes: string | null;
  base_damage: string | null;
  shield_lag: string | null;
  shield_stun: string | null;
  which_hitbox: string | null;
  advantage: string | null;
  active_frames: string | null;
  end_lag: string | null;
  hops_autocancel: string | null;
  hops_actionable: string | null;
  extra_json: string | null;
  ufd_slug: string;
  fighter_slug: string;
  form: string | null;
  character_name: string;
  source_url: string;
  assets: FrameAsset[];
};

export type FrameStat = { key: string; value: string };

export type FramePage = {
  id: number;
  ufd_slug: string;
  fighter_slug: string;
  form: string | null;
  name: string;
  source_url: string;
  scraped_at: string;
  stats: FrameStat[];
  moves: FrameMove[];
};

export type FrameCharacterResponse = {
  fighter_slug: string;
  pages: FramePage[];
};

export async function fetchFrameData(fighterSlug: string): Promise<FrameCharacterResponse | null> {
  const res = await fetch(`/api/framedata/characters/${encodeURIComponent(fighterSlug)}`);
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`framedata ${res.status}`);
  }
  return (await res.json()) as FrameCharacterResponse;
}

export function pageLabel(page: FramePage): string {
  if (page.form) {
    return page.form.replace(/-/g, " ");
  }
  return page.name;
}

export const FRAME_MOVE_FIELDS: { key: keyof FrameMove; label: string }[] = [
  { key: "startup", label: "Startup" },
  { key: "active_frames", label: "Active" },
  { key: "total_frames", label: "Total" },
  { key: "end_lag", label: "End lag" },
  { key: "landing_lag", label: "Landing" },
  { key: "advantage", label: "On shield" },
  { key: "base_damage", label: "Damage" },
  { key: "shield_lag", label: "Shield lag" },
  { key: "shield_stun", label: "Shield stun" },
  { key: "which_hitbox", label: "Hitbox" },
  { key: "hops_autocancel", label: "AC hops" },
  { key: "hops_actionable", label: "Act hops" },
];

export type FrameMoveEmbedField = { key: string; label: string; value: string };

export type FrameMoveEmbedGif = { url: string; label: string | null };

export type FrameMoveEmbed = {
  moveId: number;
  fighterSlug: string;
  characterName: string;
  moveName: string;
  categoryLabel: string;
  form: string | null;
  notes: string | null;
  fields: FrameMoveEmbedField[];
  gifs: FrameMoveEmbedGif[];
};

export function frameMoveGifs(move: FrameMove, idHitboxes = false): FrameAsset[] {
  const gifs = move.assets.filter((asset) => {
    if (asset.kind !== "gif" && asset.kind !== "png") return false;
    if (idHitboxes) return asset.variant === "id" || (asset.variant !== "standard" && asset.variant !== "id");
    return asset.variant !== "id";
  });
  return gifs.length > 0 ? gifs : move.assets.filter((asset) => asset.variant !== "id");
}

export function toFrameMoveEmbed(move: FrameMove): FrameMoveEmbed {
  return {
    moveId: move.id,
    fighterSlug: move.fighter_slug,
    characterName: move.character_name,
    moveName: move.name,
    categoryLabel: move.category_label,
    form: move.form,
    notes: move.notes,
    fields: FRAME_MOVE_FIELDS.flatMap(({ key, label }) => {
      const value = move[key];
      return value && typeof value === "string" ? [{ key, label, value }] : [];
    }),
    gifs: frameMoveGifs(move).map((asset) => ({ url: asset.url, label: asset.label })),
  };
}

export function parseFrameMoveEmbed(raw: string): FrameMoveEmbed | null {
  try {
    const value = JSON.parse(raw) as FrameMoveEmbed;
    if (!value || typeof value.moveName !== "string" || !Array.isArray(value.fields) || !Array.isArray(value.gifs)) {
      return null;
    }
    return value;
  } catch {
    return null;
  }
}
