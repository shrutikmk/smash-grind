import { useEffect, useRef, useState } from "react";
import { uploadMedia } from "../lib/media";
import { parseVideoUrl, type ParsedVideo } from "../lib/videoEmbed";

type Props = {
  open: boolean;
  onClose: () => void;
  onInsert: (video: ParsedVideo) => void;
};

export default function VideoInsertDialog({ open, onClose, onInsert }: Props) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [fileName, setFileName] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setUrl("");
    setError("");
    setProgress(null);
    setFileName("");
    const id = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(id);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape" && progress === null) onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose, progress]);

  if (!open) return null;

  function embedLink() {
    const parsed = parseVideoUrl(url);
    if (!parsed) {
      setError("Paste a YouTube, Twitch, Vimeo, or direct video link.");
      return;
    }
    onInsert(parsed);
  }

  async function onPickFile(file: File | undefined) {
    if (!file) return;
    setError("");
    setFileName(file.name);
    setProgress(0);
    try {
      const uploaded = await uploadMedia(file, (pct) => setProgress(pct));
      onInsert({ kind: "file", src: uploaded.url });
    } catch (err) {
      setProgress(null);
      setFileName("");
      setError(err instanceof Error ? err.message : "Upload failed");
    }
  }

  const uploading = progress !== null;

  return (
    <div className="video-dialog" role="presentation" onMouseDown={uploading ? undefined : onClose}>
      <div
        className="video-dialog__panel"
        role="dialog"
        aria-labelledby="video-dialog-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <h2 id="video-dialog-title">Insert video</h2>
        <p>Paste a YouTube, Twitch, Vimeo, or direct clip link — or upload a local VOD.</p>

        <label className="video-dialog__field">
          <span className="visually-hidden">Video link</span>
          <input
            ref={inputRef}
            type="url"
            value={url}
            disabled={uploading}
            placeholder="https://youtube.com/watch?v=… or twitch.tv/videos/…"
            onChange={(event) => {
              setUrl(event.target.value);
              setError("");
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                embedLink();
              }
            }}
          />
        </label>

        <div className="video-dialog__actions">
          <button type="button" className="video-dialog__primary" disabled={uploading} onClick={embedLink}>
            Embed link
          </button>
          <button type="button" disabled={uploading} onClick={onClose}>
            Cancel
          </button>
        </div>

        <p className="video-dialog__or">or</p>

        <input
          ref={fileRef}
          type="file"
          accept="video/mp4,video/webm,video/quicktime,video/x-matroska,.mp4,.webm,.mov,.mkv,.m4v"
          hidden
          onChange={(event) => {
            void onPickFile(event.target.files?.[0]);
            event.target.value = "";
          }}
        />
        <button
          type="button"
          className="video-dialog__upload"
          disabled={uploading}
          onClick={() => fileRef.current?.click()}
        >
          Upload a video file
        </button>
        <p className="video-dialog__hint">mp4, webm, mov, mkv — stored on this machine</p>

        {uploading ? (
          <div className="video-dialog__progress" aria-live="polite">
            <span>
              Uploading {fileName}… {Math.round((progress ?? 0) * 100)}%
            </span>
            <div className="video-dialog__bar">
              <i style={{ width: `${Math.round((progress ?? 0) * 100)}%` }} />
            </div>
          </div>
        ) : null}

        {error ? <p className="video-dialog__error">{error}</p> : null}
      </div>
    </div>
  );
}
