import { listVodNotes } from "./notes";
import type { VideoKind } from "./videoEmbed";
import { listVods } from "./vods";

const VIDEO_KINDS = new Set<string>(["youtube", "twitch", "twitch-clip", "vimeo", "file"]);

export type ReviewClip = {
  id: string;
  vodId: string;
  vodTitle: string;
  vodThumbnail?: string;
  src: string;
  kind: VideoKind;
  width: number;
  caption: string;
  originUrl?: string;
  startSeconds?: number;
  endSeconds?: number;
};

function isVideoKind(value: string | null): value is VideoKind {
  return Boolean(value && VIDEO_KINDS.has(value));
}

function optionalSeconds(value: string | null): number | undefined {
  if (value == null || value.trim() === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

function clipWidth(value: string | null): number {
  const n = Number.parseFloat(value ?? "");
  if (!Number.isFinite(n)) return 100;
  return Math.min(100, Math.max(32, Math.round(n)));
}

function nearbyCaption(el: Element): string {
  const walk = (start: Element | null, next: (node: Element) => Element | null): string => {
    let node = start;
    while (node) {
      if (!node.hasAttribute("data-video-block")) {
        const text = (node.textContent ?? "").replace(/\s+/g, " ").trim();
        if (text) return text;
      }
      node = next(node);
    }
    return "";
  };
  return walk(el.previousElementSibling, (node) => node.previousElementSibling) ||
    walk(el.nextElementSibling, (node) => node.nextElementSibling);
}

export function extractVideoBlocks(html: string): Omit<ReviewClip, "id" | "vodId" | "vodTitle" | "vodThumbnail">[] {
  if (!html.trim() || typeof DOMParser === "undefined") return [];
  const doc = new DOMParser().parseFromString(html, "text/html");
  const blocks: Omit<ReviewClip, "id" | "vodId" | "vodTitle" | "vodThumbnail">[] = [];
  const seen = new Set<string>();
  for (const el of doc.querySelectorAll("[data-video-block]")) {
    const src = el.getAttribute("data-src")?.trim() ?? "";
    const kind = el.getAttribute("data-kind");
    if (!src || !isVideoKind(kind)) continue;
    const key = `${kind}:${src}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const originUrl = el.getAttribute("data-origin-url")?.trim() || undefined;
    const startSeconds = optionalSeconds(el.getAttribute("data-start"));
    const endSeconds = optionalSeconds(el.getAttribute("data-end"));
    blocks.push({
      src,
      kind,
      width: clipWidth(el.getAttribute("data-width")),
      caption: nearbyCaption(el),
      ...(originUrl ? { originUrl } : {}),
      ...(startSeconds != null ? { startSeconds } : {}),
      ...(endSeconds != null ? { endSeconds } : {}),
    });
  }
  return blocks;
}

export function listReviewClips(storeId: string): ReviewClip[] {
  const vods = listVods(storeId);
  const vodById = new Map(vods.map((vod) => [vod.id, vod]));
  const notes = [...listVodNotes(storeId)].sort((a, b) => {
    const left = vodById.get(a.vodId)?.createdAt ?? 0;
    const right = vodById.get(b.vodId)?.createdAt ?? 0;
    return right - left;
  });

  const clips: ReviewClip[] = [];
  for (const { vodId, html } of notes) {
    const vod = vodById.get(vodId);
    let index = 0;
    for (const block of extractVideoBlocks(html)) {
      index += 1;
      clips.push({
        id: `${vodId}:${index}:${block.kind}:${block.src}`,
        vodId,
        vodTitle: vod?.title.trim() || "Untitled review",
        vodThumbnail: vod?.thumbnail,
        ...block,
        originUrl: block.originUrl || vod?.url,
      });
    }
  }
  return clips;
}

export function reviewClipMatches(clip: ReviewClip, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    clip.vodTitle.toLowerCase().includes(q) ||
    clip.caption.toLowerCase().includes(q) ||
    clip.kind.toLowerCase().includes(q)
  );
}
