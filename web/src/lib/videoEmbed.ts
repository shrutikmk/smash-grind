export type VideoKind = "youtube" | "twitch" | "twitch-clip" | "vimeo" | "file";

export type ParsedVideo = {
  kind: VideoKind;
  src: string;
};

const VIDEO_FILE = /\.(mp4|webm|mov|m4v|mkv|ogv)(\?|#|$)/i;

function hostname(url: URL): string {
  return url.hostname.replace(/^www\./, "").toLowerCase();
}

export function parseVideoUrl(raw: string): ParsedVideo | null {
  const trimmed = raw.trim();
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
    return id ? { kind: "youtube", src: id } : null;
  }

  if (host === "youtube.com" || host === "m.youtube.com" || host === "youtube-nocookie.com") {
    const fromQuery = url.searchParams.get("v");
    if (fromQuery) return { kind: "youtube", src: fromQuery };
    const parts = path.split("/").filter(Boolean);
    if (parts[0] === "embed" || parts[0] === "shorts" || parts[0] === "live") {
      return parts[1] ? { kind: "youtube", src: parts[1] } : null;
    }
  }

  if (host === "twitch.tv" || host === "m.twitch.tv") {
    const parts = path.split("/").filter(Boolean);
    const videosAt = parts.indexOf("videos");
    if (videosAt >= 0 && parts[videosAt + 1]) {
      return { kind: "twitch", src: parts[videosAt + 1] };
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
    return id && /^\d+$/.test(id) ? { kind: "vimeo", src: id } : null;
  }

  if (VIDEO_FILE.test(path) || VIDEO_FILE.test(trimmed)) {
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

export function isImageFile(file: File): boolean {
  return file.type.startsWith("image/") || /\.(png|jpe?g|gif|webp|avif|bmp)$/i.test(file.name);
}

export function isVideoFile(file: File): boolean {
  return file.type.startsWith("video/") || /\.(mp4|webm|mov|m4v|mkv|ogv)$/i.test(file.name);
}
