export type HekateRelease = {
  tag: string;
  name: string;
  htmlUrl: string;
  publishedAt: string;
  repoUrl: string;
  nyx: string | null;
  asset: {
    name: string;
    size: number;
    downloadUrl: string;
  };
};

export const HEKATE_REPO_URL = "https://github.com/CTCaer/hekate";

export async function fetchLatestHekate(): Promise<HekateRelease> {
  const res = await fetch("/api/hekate/latest");
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) {
    throw new Error(body.error || `Hekate lookup failed (${res.status})`);
  }
  return body as HekateRelease;
}

export async function loadLatestHekatePayload(): Promise<Uint8Array> {
  const res = await fetch("/api/hekate/payload");
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || "Couldn't download the latest Hekate payload.");
  }
  return new Uint8Array(await res.arrayBuffer());
}
