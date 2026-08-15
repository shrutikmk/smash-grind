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

export async function startVodDownload(body: {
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
