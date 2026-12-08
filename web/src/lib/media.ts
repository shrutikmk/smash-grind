export type UploadedMedia = {
  id: string;
  url: string;
  mime: string;
  name: string;
  size: number;
  kind?: string;
};

export async function ingestMediaUrl(url: string): Promise<UploadedMedia> {
  const res = await fetch("/api/media/from-url", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url }),
  });
  if (res.ok) {
    return (await res.json()) as UploadedMedia;
  }
  let message = "Download failed";
  try {
    message = ((await res.json()) as { error?: string }).error || message;
  } catch {
    /* keep default */
  }
  throw new Error(message);
}

export async function uploadMedia(
  file: File,
  onProgress?: (pct: number) => void,
): Promise<UploadedMedia> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/media");
    xhr.setRequestHeader("X-Filename", file.name);
    xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        onProgress(event.loaded / event.total);
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(JSON.parse(xhr.responseText) as UploadedMedia);
        return;
      }
      let message = "Upload failed";
      try {
        message = (JSON.parse(xhr.responseText) as { error?: string }).error || message;
      } catch {
        /* keep default */
      }
      reject(new Error(message));
    };
    xhr.onerror = () => reject(new Error("Upload failed — is the local stack running?"));
    xhr.send(file);
  });
}

export async function deleteMedia(id: string): Promise<void> {
  const res = await fetch(`/api/media/${id}`, { method: "DELETE" });
  if (res.status === 404) return;
  if (!res.ok) {
    throw new Error("Could not delete uploaded file");
  }
}

export function mediaIdFromUrl(src: string): string | null {
  const match = /\/api\/media\/([a-f0-9]{8,64})(?:[/?#]|$)/i.exec(src);
  return match ? match[1] : null;
}

/** Local media ids referenced in note HTML (clips, uploads, pasted images). */
export function mediaIdsInHtml(html: string): string[] {
  const ids = new Set<string>();
  const re = /\/api\/media\/([a-f0-9]{8,64})(?:[/?#]|$)/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html))) {
    if (match[1]) ids.add(match[1]);
  }
  return [...ids];
}

function storedNoteHtmlKeys(): string[] {
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    if (!key) continue;
    if (key.startsWith("smash-grind.notes.") || key.includes(".note.")) {
      keys.push(key);
    }
  }
  return keys;
}

function storedKeysWithMedia(id: string): string[] {
  return storedNoteHtmlKeys().filter((key) => mediaIdsInHtml(localStorage.getItem(key) ?? "").includes(id));
}

/** True if a clip/image is still embedded in live editor HTML or another stored note. */
export function mediaStillNeeded(id: string, liveHtml?: string): boolean {
  if (liveHtml && mediaIdsInHtml(liveHtml).includes(id)) return true;
  // The open editor's localStorage copy is often one keystroke behind. A single
  // stored hit is treated as that stale copy when live HTML no longer has it.
  return storedKeysWithMedia(id).length >= 2;
}

/** True if any stored note other than `exceptKeys` still embeds this file. */
export function mediaReferencedOutside(id: string, exceptKeys: string[]): boolean {
  const skip = new Set(exceptKeys);
  return storedKeysWithMedia(id).some((key) => !skip.has(key));
}
