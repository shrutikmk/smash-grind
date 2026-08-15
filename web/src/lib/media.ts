export type UploadedMedia = {
  id: string;
  url: string;
  mime: string;
  name: string;
  size: number;
};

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
