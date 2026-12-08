export type VodInfo = {
  id: string;
  title: string;
  thumbnail: string;
  duration_seconds: number;
  duration_label: string;
  embed_url: string;
  url: string;
  platform: string;
  is_clip: boolean;
  is_live: boolean;
  live_status: string | null;
  start_seconds: number;
};

export type DownloadEvent = {
  type: string;
  index?: number;
  percent?: number;
  status_text?: string;
  message?: string;
  cookies_required?: boolean;
  file_path?: string;
  error?: string;
  id?: string;
  url?: string;
  mime?: string;
  name?: string;
  size?: number;
};

type ApiErrorBody = {
  detail?: string | { message?: string; cookies_required?: boolean };
  message?: string;
};

function apiMessage(data: ApiErrorBody, fallback: string): string {
  const detail = data.detail;
  if (typeof detail === "string" && detail) return detail;
  if (detail && typeof detail === "object" && detail.message) return detail.message;
  if (data.message) return data.message;
  return fallback;
}

export function apiCookiesRequired(data: ApiErrorBody): boolean {
  const detail = data.detail;
  return Boolean(detail && typeof detail === "object" && detail.cookies_required);
}

export async function clipVod(
  body: {
    vodId: string;
    start: string;
    end: string;
    title?: string;
    url?: string;
    mediaId?: string;
    sourceOffset?: number;
  },
  onProgress?: (text: string) => void,
): Promise<{ id: string; url: string; mime: string; name: string; size: number }> {
  const res = await fetch("/api/vods/clip", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      vod_id: body.vodId,
      start: body.start,
      end: body.end,
      title: body.title ?? "",
      url: body.url ?? "",
      media_id: body.mediaId ?? "",
      source_offset: body.sourceOffset ?? 0,
    }),
  });
  const data = (await res.json()) as {
    job_id?: string;
    id?: string;
    url?: string;
    mime?: string;
    name?: string;
    size?: number;
  } & ApiErrorBody;
  if (!res.ok) {
    const error = new Error(apiMessage(data, "Clip failed")) as Error & { cookiesRequired?: boolean };
    error.cookiesRequired = apiCookiesRequired(data);
    throw error;
  }
  if (data.id && data.url && !data.job_id) {
    return {
      id: data.id,
      url: data.url,
      mime: data.mime ?? "video/mp4",
      name: data.name ?? "clip.mp4",
      size: data.size ?? 0,
    };
  }
  if (!data.job_id) {
    throw new Error("Clip failed to start");
  }

  return new Promise((resolve, reject) => {
    const stop = watchVodDownload(data.job_id as string, (event) => {
      if (event.type === "progress") {
        onProgress?.(event.status_text || `Clipping ${Math.round(event.percent ?? 0)}%`);
      }
      if (event.type === "clip_done" && event.id && event.url) {
        stop();
        resolve({
          id: event.id,
          url: event.url,
          mime: event.mime ?? "video/mp4",
          name: event.name ?? "clip.mp4",
          size: event.size ?? 0,
        });
      }
      if (event.type === "segment_error") {
        stop();
        const error = new Error(event.message || "Clip failed") as Error & { cookiesRequired?: boolean };
        error.cookiesRequired = Boolean(event.cookies_required);
        reject(error);
      }
      if (event.type === "job_done" && event.error) {
        stop();
        reject(new Error(event.error));
      }
    });
  });
}

export async function fetchVodInfo(url: string): Promise<VodInfo> {
  const res = await fetch("/api/vods/info", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url }),
  });
  const data = (await res.json()) as VodInfo & ApiErrorBody;
  if (!res.ok) {
    const error = new Error(apiMessage(data, "Could not load video")) as Error & {
      cookiesRequired?: boolean;
    };
    error.cookiesRequired = apiCookiesRequired(data);
    throw error;
  }
  return data;
}

const pendingStarts = new Map<string, Promise<{ job_id: string; id: string }>>();

async function startVodDownloadRequest(body: {
  id: string;
  url: string;
  title: string;
  start: string;
  end: string;
}): Promise<{ job_id: string; id: string }> {
  const res = await fetch("/api/vods/download", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as { job_id: string; id: string } & ApiErrorBody;
  if (!res.ok) {
    const error = new Error(apiMessage(data, "Download failed to start")) as Error & {
      cookiesRequired?: boolean;
    };
    error.cookiesRequired = apiCookiesRequired(data);
    throw error;
  }
  return data;
}

export async function startVodDownload(body: {
  id: string;
  url: string;
  title: string;
  start: string;
  end: string;
}): Promise<{ job_id: string; id: string }> {
  const pending = pendingStarts.get(body.id);
  if (pending) return pending;
  const request = startVodDownloadRequest(body);
  pendingStarts.set(body.id, request);
  try {
    return await request;
  } finally {
    if (pendingStarts.get(body.id) === request) pendingStarts.delete(body.id);
  }
}

export function watchVodDownload(
  jobId: string,
  onEvent: (event: DownloadEvent) => void,
): () => void {
  const source = new EventSource(`/api/vods/download/${jobId}/events`);
  source.onmessage = (message) => {
    try {
      onEvent(JSON.parse(message.data) as DownloadEvent);
    } catch {
      /* ignore malformed events */
    }
  };
  source.onerror = () => {
    source.close();
  };
  return () => source.close();
}

export type StockTake = {
  index: number;
  t: number;
  clock: string;
  side: "left" | "right";
  from_count: number;
  to_count: number;
  source?: "hud" | "overlay" | "both";
  confirmed?: boolean;
};

export type AnalyzedGame = {
  index: number;
  t_start: number;
  clock_start: string;
  t_end: number | null;
  clock_end: string | null;
  open: boolean;
  left: string | null;
  right: string | null;
  left_name: string | null;
  right_name: string | null;
  left_form: string | null;
  right_form: string | null;
  left_form_name: string | null;
  right_form_name: string | null;
  left_confidence: number;
  right_confidence: number;
  matchup: string;
};

export type AnalyzeEvent = DownloadEvent & {
  stage?: string;
  clock?: string;
  in_game?: boolean;
  left?: number;
  right?: number;
  left_note?: string;
  right_note?: string;
  left_fighter?: string | null;
  right_fighter?: string | null;
  left_name?: string | null;
  right_name?: string | null;
  left_form?: string | null;
  right_form?: string | null;
  left_form_name?: string | null;
  right_form_name?: string | null;
  left_confidence?: number;
  right_confidence?: number;
  matchup?: string | null;
  overlay_visible?: boolean;
  overlay_left?: number | null;
  overlay_right?: number | null;
  overlay_note?: string;
  preview_seq?: number;
  side?: "left" | "right";
  from_count?: number;
  to_count?: number;
  source?: "hud" | "overlay" | "both";
  confirmed?: boolean;
  t?: number;
  t_start?: number;
  clock_start?: string;
  t_end?: number | null;
  clock_end?: string | null;
  open?: boolean;
  takes?: StockTake[];
  games?: AnalyzedGame[];
  title?: string;
  platform?: string;
  duration_label?: string;
  total?: number;
  command?: string;
  path?: string;
  video_url?: string;
};

export type LocalVideoFile = {
  kind: "vod" | "analyze" | "media" | "clip";
  id: string;
  title: string;
  name: string;
  size: number;
  mtime: number;
  group: string;
};

export type AnalyzeSource =
  | { url: string }
  | { kind: LocalVideoFile["kind"]; fileId: string; title?: string };

export async function fetchLocalVideos(): Promise<LocalVideoFile[]> {
  const res = await fetch("/api/vods/local");
  const data = (await res.json().catch(() => ({}))) as { files?: LocalVideoFile[] };
  if (!res.ok || !Array.isArray(data.files)) return [];
  return data.files;
}

export async function startStockAnalyze(source: AnalyzeSource): Promise<{ job_id: string; reused: boolean }> {
  const body =
    "url" in source
      ? { url: source.url }
      : { kind: source.kind, file_id: source.fileId, title: source.title ?? "" };
  const res = await fetch("/api/vods/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as { job_id?: string; reused?: boolean } & ApiErrorBody;
  if (!res.ok || !data.job_id) {
    const error = new Error(apiMessage(data, res.status === 502 ? "VOD service is down" : "Analyze failed to start")) as Error & {
      cookiesRequired?: boolean;
    };
    error.cookiesRequired = apiCookiesRequired(data);
    throw error;
  }
  return { job_id: data.job_id, reused: Boolean(data.reused) };
}

export async function cancelStockAnalyze(jobId: string): Promise<void> {
  await fetch(`/api/vods/analyze/${jobId}/cancel`, { method: "POST" });
}

export function watchStockAnalyze(jobId: string, onEvent: (event: AnalyzeEvent) => void): () => void {
  const source = new EventSource(`/api/vods/analyze/${jobId}/events`);
  source.onmessage = (message) => {
    try {
      onEvent(JSON.parse(message.data) as AnalyzeEvent);
    } catch {
      /* ignore malformed events */
    }
  };
  source.onerror = () => {
    source.close();
  };
  return () => source.close();
}

export async function vodFileStatus(id: string): Promise<{ exists: boolean; size: number; url?: string }> {
  const res = await fetch(`/api/vods/files/${id}/status`);
  if (!res.ok) return { exists: false, size: 0 };
  return (await res.json()) as { exists: boolean; size: number; url?: string };
}

export async function deleteVodFile(id: string): Promise<void> {
  const res = await fetch(`/api/vods/files/${id}`, { method: "DELETE" });
  if (!res.ok && res.status !== 404) {
    throw new Error("Could not delete saved VOD");
  }
}

export async function uploadYoutubeCookies(file: File): Promise<string> {
  const form = new FormData();
  form.append("file", file, file.name);
  const res = await fetch("/api/vods/youtube/cookies", { method: "POST", body: form });
  const data = (await res.json()) as { message?: string } & ApiErrorBody;
  if (!res.ok) {
    throw new Error(apiMessage(data, "Cookies upload failed"));
  }
  return data.message || "Cookies saved.";
}

export type YoutubeCookiesStatus = {
  configured: boolean;
  path?: string | null;
  source?: "smash-grind" | "video-scraper" | "custom" | null;
  auto_enabled?: boolean;
  login_profile?: boolean;
  anonymous_ok?: boolean;
  browsers?: string[];
  last_browser?: string | null;
  last_error?: string | null;
};

export async function connectYoutubeAccount(): Promise<void> {
  const res = await fetch("/api/vods/youtube/cookies/connect", { method: "POST" });
  if (!res.ok) throw new Error("Could not open Chrome for YouTube sign-in.");
}

export async function refreshYoutubeCookiesFromBrowser(): Promise<YoutubeCookiesStatus & { ok: boolean }> {
  const res = await fetch("/api/vods/youtube/cookies/refresh", { method: "POST" });
  if (!res.ok) return { ok: false, configured: false, last_error: "Refresh request failed." };
  return (await res.json()) as YoutubeCookiesStatus & { ok: boolean };
}

export async function fetchYoutubeCookiesStatus(): Promise<YoutubeCookiesStatus> {
  const res = await fetch("/api/vods/youtube/cookies/status");
  if (!res.ok) return { configured: false };
  return (await res.json()) as YoutubeCookiesStatus;
}
