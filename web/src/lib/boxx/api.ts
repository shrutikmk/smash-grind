import type { StudioDoc, StudioProfile } from "./types";

async function readError(res: Response): Promise<string> {
  try {
    const body = await res.json();
    if (typeof body?.detail === "string") return body.detail;
    if (body?.detail?.error) return String(body.detail.error);
    if (body?.detail?.errors) return (body.detail.errors as string[]).join("; ");
    if (Array.isArray(body?.detail)) {
      return body.detail.map((d: { msg?: string }) => d.msg ?? JSON.stringify(d)).join("; ");
    }
    if (body?.error) return String(body.error);
    return JSON.stringify(body);
  } catch {
    return res.statusText || `HTTP ${res.status}`;
  }
}

export async function fetchStudio(): Promise<StudioDoc> {
  const res = await fetch("/api/boxx/studio");
  if (!res.ok) throw new Error(await readError(res));
  return res.json();
}

export async function saveStudio(doc: StudioDoc): Promise<void> {
  const res = await fetch("/api/boxx/studio", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(doc),
  });
  if (!res.ok) throw new Error(await readError(res));
}

export async function createProfile(
  pluginHold: string,
  name?: string,
): Promise<{ profile: StudioProfile; studio: StudioDoc }> {
  const res = await fetch("/api/boxx/profiles", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pluginHold, name }),
  });
  if (!res.ok) throw new Error(await readError(res));
  return res.json();
}

export async function buildFirmware(): Promise<{ uf2: string; size: number }> {
  const res = await fetch("/api/boxx/build", { method: "POST" });
  if (!res.ok) throw new Error(await readError(res));
  return res.json();
}

export async function bootloaderStatus(): Promise<{
  mounted: boolean;
  path: string;
  hint: string;
}> {
  const res = await fetch("/api/boxx/bootloader");
  if (!res.ok) throw new Error(await readError(res));
  return res.json();
}

export async function flashFirmware(): Promise<{ ok: boolean; note?: string }> {
  const res = await fetch("/api/boxx/flash", { method: "POST" });
  if (!res.ok) throw new Error(await readError(res));
  return res.json();
}

export async function boxxHealth(): Promise<{
  ok: boolean;
  haybox: boolean;
  pio: boolean;
  bootloader: boolean;
}> {
  const res = await fetch("/api/boxx/health");
  if (!res.ok) throw new Error(await readError(res));
  return res.json();
}
