export type CatalogFighterRef = {
  slug: string;
  id: string;
  name: string;
};

export type CatalogPlayer = {
  id: number;
  name: string;
  characters: { id: string; name: string }[];
};

export type CatalogVod = {
  id: string;
  url: string;
  thumbnail: string;
  embedUrl: string;
  platform: string;
  title: string;
  tournament: string;
  round: string;
  uploadedAt: number;
  source?: string;
  channel: { id: string; name: string };
  players: CatalogPlayer[];
};

export type CatalogPlayerOption = {
  id: number;
  name: string;
  count: number;
};

export type CatalogMatchup = {
  source: string;
  main: CatalogFighterRef;
  vs: CatalogFighterRef;
  query?: string;
  total: number;
  archiveTotal: number;
  youtubeTotal: number;
  startggTotal?: number;
  newestUpload: number | null;
  players: CatalogPlayerOption[];
  items: CatalogVod[];
};

export async function fetchMatchupCatalog(
  main: string,
  vs: string,
  opts?: { refresh?: boolean; query?: string },
): Promise<CatalogMatchup> {
  const params = new URLSearchParams({ main, vs });
  if (opts?.refresh) params.set("refresh", "1");
  if (opts?.query?.trim()) params.set("q", opts.query.trim());
  const res = await fetch(`/api/catalog/matchup?${params}`);
  const body = (await res.json().catch(() => ({}))) as CatalogMatchup & { error?: string };
  if (!res.ok) {
    throw new Error(body.error || `catalog failed (${res.status})`);
  }
  return {
    source: body.source || "smasharchives",
    main: body.main,
    vs: body.vs,
    query: typeof body.query === "string" ? body.query : "",
    total: Number(body.total) || 0,
    archiveTotal: Number(body.archiveTotal) || 0,
    youtubeTotal: Number(body.youtubeTotal) || 0,
    startggTotal: Number(body.startggTotal) || 0,
    newestUpload: typeof body.newestUpload === "number" ? body.newestUpload : null,
    players: Array.isArray(body.players) ? body.players : [],
    items: Array.isArray(body.items) ? body.items : [],
  };
}

export function libraryHasYoutube(urls: Array<string | undefined>, youtubeId: string): boolean {
  const needle = youtubeId.toLowerCase();
  return urls.some((value) => (value || "").toLowerCase().includes(needle));
}

export function formatCatalogDate(uploadedAt: number): string {
  if (!uploadedAt) return "";
  return new Date(uploadedAt).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}
