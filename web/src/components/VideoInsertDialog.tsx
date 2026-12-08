import { useCallback, useEffect, useRef, useState } from "react";
import { ingestMediaUrl, uploadMedia } from "../lib/media";
import { isDiscordMediaUrl, normalizePastedUrl, parseVideoUrl, type ParsedVideo } from "../lib/videoEmbed";

type Props = {
  open: boolean;
  initialUrl?: string;
  onClose: () => void;
  onInsert: (video: ParsedVideo) => void;
  onInsertImage?: (src: string, name: string) => void;
};

export default function VideoInsertDialog({ open, initialUrl, onClose, onInsert, onInsertImage }: Props) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [fileName, setFileName] = useState("");
  const [busyLabel, setBusyLabel] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const submitLinkRef = useRef<(raw: string) => Promise<void>>(async () => {});

  const submitLink = useCallback(
    async (raw: string) => {
      const trimmed = normalizePastedUrl(raw);
      if (isDiscordMediaUrl(trimmed)) {
        setError("");
        setFileName("Discord clip");
        setBusyLabel("Downloading from Discord…");
        setProgress(0);
        try {
          const uploaded = await ingestMediaUrl(trimmed);
          const isImage = (uploaded.kind || "") === "images" || uploaded.mime.startsWith("image/");
          if (isImage) {
            if (!onInsertImage) {
              setProgress(null);
              setFileName("");
              setBusyLabel("");
              setError("That Discord link is an image — paste it into the note instead.");
              return;
            }
            onInsertImage(uploaded.url, uploaded.name);
            return;
          }
          onInsert({ kind: "file", src: uploaded.url });
        } catch (err) {
          setProgress(null);
          setFileName("");
          setBusyLabel("");
          setError(err instanceof Error ? err.message : "Download failed");
        }
        return;
      }

      const parsed = parseVideoUrl(trimmed);
      if (!parsed) {
        setError("Paste a YouTube, Twitch, Vimeo, Discord, or direct video link.");
        return;
      }
      onInsert(parsed);
    },
    [onInsert, onInsertImage],
  );
  submitLinkRef.current = submitLink;

  useEffect(() => {
    if (!open) return;
    const seed = normalizePastedUrl(initialUrl ?? "");
    setUrl(seed);
    setError("");
    setProgress(null);
    setFileName("");
    setBusyLabel("");
    const id = window.setTimeout(() => {
      inputRef.current?.focus();
      if (seed && (isDiscordMediaUrl(seed) || parseVideoUrl(seed))) {
        void submitLinkRef.current(seed);
      }
    }, 20);
    return () => window.clearTimeout(id);
  }, [open, initialUrl]);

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
    void submitLink(url);
  }

  async function onPickFile(file: File | undefined) {
    if (!file) return;
    setError("");
    setFileName(file.name);
    setBusyLabel("");
    setProgress(0);
    try {
      const uploaded = await uploadMedia(file, (pct) => setProgress(pct));
      onInsert({ kind: "file", src: uploaded.url });
    } catch (err) {
      setProgress(null);
      setFileName("");
      setBusyLabel("");
      setError(err instanceof Error ? err.message : "Upload failed");
    }
  }

  const uploading = progress !== null;
  const discordLink = isDiscordMediaUrl(url);

  return (
    <div className="video-dialog" role="presentation" onMouseDown={uploading ? undefined : onClose}>
      <div
        className="video-dialog__panel"
        role="dialog"
        aria-labelledby="video-dialog-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <h2 id="video-dialog-title">Insert video</h2>
        <p>Paste a YouTube, Twitch, Vimeo, Discord, or direct clip link — or upload a local VOD.</p>

        <label className="video-dialog__field">
          <span className="visually-hidden">Video link</span>
          <input
            ref={inputRef}
            type="url"
            value={url}
            disabled={uploading}
            placeholder="YouTube, Twitch, or Discord media link"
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
            {discordLink ? "Add to notes" : "Embed link"}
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
        <p className="video-dialog__hint">mp4, webm, mov, mkv — stored on this machine. Discord links are downloaded so they do not expire.</p>

        {uploading ? (
          <div className="video-dialog__progress" aria-live="polite">
            <span>
              {busyLabel || `Uploading ${fileName}…`}
              {!busyLabel && progress !== null ? ` ${Math.round(progress * 100)}%` : ""}
            </span>
            <div className={`video-dialog__bar${busyLabel ? " is-busy" : ""}`}>
              <i style={{ width: busyLabel ? undefined : `${Math.round((progress ?? 0) * 100)}%` }} />
            </div>
          </div>
        ) : null}

        {error ? <p className="video-dialog__error">{error}</p> : null}
      </div>
    </div>
  );
}
