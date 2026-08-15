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
