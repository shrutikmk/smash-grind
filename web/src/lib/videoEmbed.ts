export type VideoKind = "youtube" | "twitch" | "twitch-clip" | "vimeo" | "file";

export type ParsedVideo = {
  kind: VideoKind;
  src: string;
  startSeconds?: number;
};

const VIDEO_FILE = /\.(mp4|webm|mov|m4v|mkv|ogv)(\?|#|$)/i;
const DISCORD_MEDIA_HOSTS = new Set(["cdn.discordapp.com", "media.discordapp.net"]);
const DISCORD_ATTACHMENT_PATH = /\/(?:ephemeral-)?attachments\//i;

function hostname(url: URL): string {
  return url.hostname.replace(/^www\./, "").toLowerCase();
}

/** Strip Discord markdown wrappers / trailing punctuation from a pasted URL. */
export function normalizePastedUrl(raw: string): string {
  let value = raw.trim();
  if (value.startsWith("<") && value.endsWith(">")) {
    value = value.slice(1, -1).trim();
  }
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1).trim();
  }
  return value.replace(/[),.\]]+$/, "");
}

export function isDiscordMediaUrl(raw: string): boolean {
  const trimmed = normalizePastedUrl(raw);
  if (!trimmed) return false;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  return DISCORD_MEDIA_HOSTS.has(hostname(url)) && DISCORD_ATTACHMENT_PATH.test(url.pathname);
}

/** Parse YouTube/Twitch/Vimeo start params: 83, 83s, 1m23s, 1h2m3s, 1:23. */
export function parseMediaTime(raw: string | null | undefined): number | undefined {
  if (!raw) return undefined;
  const value = raw.trim();
  if (!value) return undefined;
  if (/^\d+(?:\.\d+)?s?$/i.test(value)) return Math.max(0, Math.floor(Number(value.replace(/s$/i, ""))));
  const hms = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?$/i.exec(value);
  if (hms && (hms[1] || hms[2] || hms[3])) {
    const hours = Number(hms[1] || 0);
    const minutes = Number(hms[2] || 0);
    const seconds = Number(hms[3] || 0);
    return Math.max(0, Math.floor(hours * 3600 + minutes * 60 + seconds));
  }
  const parts = value.split(":");
  if (parts.length >= 2 && parts.length <= 3 && parts.every((part) => /^\d+(?:\.\d+)?$/.test(part))) {
    return Math.max(0, Math.floor(parts.reduce((total, part) => total * 60 + Number(part), 0)));
  }
  return undefined;
}

function startFromSearch(url: URL): number | undefined {
  return parseMediaTime(url.searchParams.get("t") ?? url.searchParams.get("start") ?? url.searchParams.get("time"));
}

export function parseVideoUrl(raw: string): ParsedVideo | null {
  const trimmed = normalizePastedUrl(raw);
  if (!trimmed) return null;

  if (trimmed.startsWith("/api/media/")) {
    return { kind: "file", src: trimmed };
  }

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") return null;

  const host = hostname(url);
  const path = url.pathname;

  if (host === "youtu.be") {
    const id = path.split("/").filter(Boolean)[0];
    if (!id) return null;
    const startSeconds = startFromSearch(url);
    return startSeconds != null ? { kind: "youtube", src: id, startSeconds } : { kind: "youtube", src: id };
  }

  if (host === "youtube.com" || host === "m.youtube.com" || host === "youtube-nocookie.com") {
    const fromQuery = url.searchParams.get("v");
    const parts = path.split("/").filter(Boolean);
    const id = fromQuery || ((parts[0] === "embed" || parts[0] === "shorts" || parts[0] === "live") ? parts[1] : undefined);
    if (!id) return null;
    const startSeconds = startFromSearch(url);
    return startSeconds != null ? { kind: "youtube", src: id, startSeconds } : { kind: "youtube", src: id };
  }

  if (host === "twitch.tv" || host === "m.twitch.tv") {
    const parts = path.split("/").filter(Boolean);
    const videosAt = parts.indexOf("videos");
    if (videosAt >= 0 && parts[videosAt + 1]) {
      const startSeconds = startFromSearch(url);
      return startSeconds != null
        ? { kind: "twitch", src: parts[videosAt + 1], startSeconds }
        : { kind: "twitch", src: parts[videosAt + 1] };
    }
    const clipAt = parts.indexOf("clip");
    if (clipAt >= 0 && parts[clipAt + 1]) {
      return { kind: "twitch-clip", src: parts[clipAt + 1] };
    }
  }

  if (host === "clips.twitch.tv") {
    const slug = path.split("/").filter(Boolean)[0];
    return slug ? { kind: "twitch-clip", src: slug } : null;
  }

  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const parts = path.split("/").filter(Boolean);
    const id = parts[0] === "video" ? parts[1] : parts[0];
    if (!id || !/^\d+$/.test(id)) return null;
    const fromHash = parseMediaTime(url.hash.replace(/^#t=/, ""));
    const startSeconds = startFromSearch(url) ?? fromHash;
    return startSeconds != null ? { kind: "vimeo", src: id, startSeconds } : { kind: "vimeo", src: id };
  }

  if (VIDEO_FILE.test(path) || VIDEO_FILE.test(trimmed)) {
    return { kind: "file", src: trimmed };
  }

  if (isDiscordMediaUrl(trimmed)) {
    return { kind: "file", src: trimmed };
  }

  return null;
}

export function youtubeWatchEmbedSrc(videoId: string, startSeconds = 0): string {
  const start = Math.max(0, Math.floor(startSeconds));
  const params = new URLSearchParams();
  if (start > 0) params.set("start", String(start));
  params.set("rel", "0");
  params.set("modestbranding", "1");
  params.set("playsinline", "1");
  const query = params.toString();
  return `https://www.youtube.com/embed/${encodeURIComponent(videoId)}${query ? `?${query}` : ""}`;
}

export function embedSrc(
  kind: VideoKind,
  src: string,
  parent = window.location.hostname,
  startSeconds = 0,
): string {
  const start = Math.max(0, Math.floor(startSeconds));
  switch (kind) {
    case "youtube": {
      const base = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(src)}`;
      return start > 0 ? `${base}?start=${start}` : base;
    }
    case "twitch": {
      let url = `https://player.twitch.tv/?video=${encodeURIComponent(src)}&parent=${encodeURIComponent(parent)}&autoplay=false`;
      if (start > 0) {
        const hours = Math.floor(start / 3600);
        const minutes = Math.floor((start % 3600) / 60);
        const seconds = start % 60;
        url += `&time=${hours}h${minutes}m${seconds}s`;
      }
      return url;
    }
    case "twitch-clip":
      return `https://clips.twitch.tv/embed?clip=${encodeURIComponent(src)}&parent=${encodeURIComponent(parent)}`;
    case "vimeo": {
      const base = `https://player.vimeo.com/video/${encodeURIComponent(src)}`;
      return start > 0 ? `${base}#t=${start}s` : base;
    }
    case "file":
      return src;
  }
}

export function watchUrl(kind: VideoKind, src: string): string | null {
  switch (kind) {
    case "youtube":
      return `https://www.youtube.com/watch?v=${encodeURIComponent(src)}`;
    case "twitch":
      return `https://www.twitch.tv/videos/${encodeURIComponent(src)}`;
    case "twitch-clip":
      return `https://clips.twitch.tv/${encodeURIComponent(src)}`;
    case "vimeo":
      return `https://vimeo.com/${encodeURIComponent(src)}`;
    case "file":
      return null;
  }
}

export function timestampedWatchUrl(url: string, startSeconds: number): string {
  const start = Math.max(0, Math.floor(startSeconds));
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  const host = hostname(parsed);
  if (start <= 0) return parsed.toString();
  if (host.includes("youtu")) {
    parsed.searchParams.set("t", `${start}s`);
    return parsed.toString();
  }
  if (host.includes("twitch.tv") && !host.startsWith("clips.")) {
    const hours = Math.floor(start / 3600);
    const minutes = Math.floor((start % 3600) / 60);
    const seconds = start % 60;
    parsed.searchParams.set("t", `${hours}h${minutes}m${seconds}s`);
    return parsed.toString();
  }
  if (host.includes("vimeo.com")) {
    parsed.hash = `t=${start}s`;
    return parsed.toString();
  }
  parsed.searchParams.set("t", String(start));
  return parsed.toString();
}

export function isImageFile(file: File): boolean {
  return file.type.startsWith("image/") || /\.(png|jpe?g|gif|webp|avif|bmp)$/i.test(file.name);
}

export function isVideoFile(file: File): boolean {
  return file.type.startsWith("video/") || /\.(mp4|webm|mov|m4v|mkv|ogv)$/i.test(file.name);
}
