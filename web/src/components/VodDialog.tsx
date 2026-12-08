import { useEffect, useRef, useState } from "react";
import { uploadMedia } from "../lib/media";
import { isVideoFile } from "../lib/videoEmbed";
import {
  emptyTimestamp,
  formatTimestamp,
  type Vod,
  type VodTimestamp,
} from "../lib/vods";
import { fetchVodInfo, refreshYoutubeCookiesFromBrowser, uploadYoutubeCookies, type VodInfo } from "../lib/vodsApi";

type Mode = "link" | "upload";

type Props = {
  open: boolean;
  onClose: () => void;
  initialMode?: Mode;
  onCreate: (draft: {
    title: string;
    origin: Vod["origin"];
    url?: string;
    mediaId?: string;
    mediaUrl?: string;
    platform?: string;
    thumbnail?: string;
    durationLabel?: string;
    embedUrl?: string;
    timestamps: VodTimestamp[];
  }) => void;
};

export default function VodDialog({ open, onClose, onCreate, initialMode = "link" }: Props) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [timestamps, setTimestamps] = useState<VodTimestamp[]>([emptyTimestamp()]);
  const [info, setInfo] = useState<VodInfo | null>(null);
  const [error, setError] = useState("");
  const [loadingInfo, setLoadingInfo] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [fileName, setFileName] = useState("");
  const [cookiesRequired, setCookiesRequired] = useState(false);
  const [cookiesMessage, setCookiesMessage] = useState("");
  const titleRef = useRef<HTMLInputElement>(null);
  const urlRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const cookiesRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setMode(initialMode);
    setTitle("");
    setUrl("");
    setTimestamps([emptyTimestamp()]);
    setInfo(null);
    setError("");
    setLoadingInfo(false);
    setProgress(null);
    setFileName("");
    setCookiesRequired(false);
    setCookiesMessage("");
    const id = window.setTimeout(() => {
      if (initialMode === "upload") return;
      (urlRef.current ?? titleRef.current)?.focus();
    }, 20);
    return () => window.clearTimeout(id);
  }, [open, initialMode]);

  useEffect(() => {
    if (!open) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape" && progress === null) onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose, progress]);

  if (!open) return null;

  const uploading = progress !== null;

  async function loadInfo(raw: string) {
    const trimmed = raw.trim();
    if (!trimmed) {
      setInfo(null);
      return;
    }
    setLoadingInfo(true);
    setError("");
    setCookiesRequired(false);
    try {
      const next = await fetchVodInfo(trimmed);
      setInfo(next);
      setTitle((current) => current.trim() || next.title);
      if (next.start_seconds > 0) {
        setTimestamps((rows) => {
          if (rows.some((row) => row.start.trim() || row.end.trim())) return rows;
          return [{ start: formatTimestamp(next.start_seconds), end: "", label: "" }];
        });
      }
    } catch (err) {
      setInfo(null);
      setError(err instanceof Error ? err.message : "Could not load video");
      setCookiesRequired(Boolean(err && typeof err === "object" && "cookiesRequired" in err && err.cookiesRequired));
    } finally {
      setLoadingInfo(false);
    }
  }

  function updateStamp(index: number, patch: Partial<VodTimestamp>) {
    setTimestamps((rows) => rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  }

  async function onPickFile(file: File | undefined) {
    if (!file) return;
    if (!isVideoFile(file)) {
      setError("Choose a video file (mp4, webm, mov, mkv).");
      return;
    }
    setError("");
    setFileName(file.name);
    setProgress(0);
    try {
      const uploaded = await uploadMedia(file, (pct) => setProgress(pct));
      onCreate({
        title: title.trim() || file.name.replace(/\.[^.]+$/, ""),
        origin: "upload",
        mediaId: uploaded.id,
        mediaUrl: uploaded.url,
        timestamps: [],
      });
    } catch (err) {
      setProgress(null);
      setFileName("");
      setError(err instanceof Error ? err.message : "Upload failed");
    }
  }

  function submitLink() {
    const trimmed = url.trim();
    if (!trimmed) {
      setError("Paste a YouTube, Twitch, or X video link.");
      return;
    }
    if (loadingInfo) return;
    onCreate({
      title: title.trim() || info?.title || "Untitled VOD",
      origin: "link",
      url: info?.url || trimmed,
      platform: info?.platform,
      thumbnail: info?.thumbnail,
      durationLabel: info?.duration_label,
      embedUrl: info?.embed_url,
      timestamps: timestamps.filter((row) => row.start.trim() || row.end.trim() || row.label.trim()),
    });
  }

  async function onRefreshLogin() {
    setCookiesMessage("Reading the YouTube login from Chrome…");
    try {
      const result = await refreshYoutubeCookiesFromBrowser();
      if (!result.ok && !result.anonymous_ok) {
        setCookiesMessage("Chrome isn't signed into YouTube.");
        return;
      }
      setCookiesMessage(result.ok ? "Read a YouTube login from Chrome." : "Public videos are loading without a login.");
      setCookiesRequired(false);
      if (url.trim()) void loadInfo(url);
    } catch (err) {
      setCookiesMessage(err instanceof Error ? err.message : "Could not read Chrome");
    }
  }

  async function onCookies(file: File | undefined) {
    if (!file) return;
    setCookiesMessage("Checking that login…");
    try {
      const message = await uploadYoutubeCookies(file);
      setCookiesMessage(message);
      setCookiesRequired(false);
      if (url.trim()) void loadInfo(url);
    } catch (err) {
      setCookiesMessage(err instanceof Error ? err.message : "That file was rejected");
    }
  }

  return (
    <div className="video-dialog" role="presentation" onMouseDown={uploading ? undefined : onClose}>
      <div
        className="video-dialog__panel vod-dialog__panel"
        role="dialog"
        aria-labelledby="vod-dialog-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <h2 id="vod-dialog-title">Add VOD</h2>
        <p>Upload a file or paste a link. Link VODs are saved locally until you mark them done.</p>

        <label className="video-dialog__field">
          <span>Title</span>
          <input
            ref={titleRef}
            type="text"
            value={title}
            disabled={uploading}
            placeholder="Grand Finals — Losers side"
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>

        <div className="vod-dialog__modes" role="tablist" aria-label="Source">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "link"}
            className={mode === "link" ? "is-active" : ""}
            disabled={uploading}
            onClick={() => setMode("link")}
          >
            Link
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "upload"}
            className={mode === "upload" ? "is-active" : ""}
            disabled={uploading}
            onClick={() => setMode("upload")}
          >
            Upload
          </button>
        </div>

        {mode === "link" ? (
          <>
            <label className="video-dialog__field">
              <span>Video link</span>
              <input
                ref={urlRef}
                type="url"
                value={url}
                disabled={uploading || loadingInfo}
                placeholder="https://youtube.com/watch?v=… or twitch.tv/videos/…"
                onChange={(event) => {
                  setUrl(event.target.value);
                  setError("");
                }}
                onBlur={() => {
                  if (url.trim()) void loadInfo(url);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    if (url.trim()) void loadInfo(url);
                  }
                }}
              />
            </label>
            {loadingInfo ? <p className="vod-dialog__hint">Fetching title and duration…</p> : null}
            {info ? (
              <p className="vod-dialog__hint">
                {info.platform} · {info.duration_label}
                {info.is_live ? " · live" : ""}
              </p>
            ) : null}

            <div className="vod-dialog__stamps">
              <p>Timestamps</p>
              <span>Leave empty for the full video. Start/end like 1:23 or 1:02:03.</span>
              {timestamps.map((row, index) => (
                <div key={index} className="vod-dialog__stamp">
                  <input
                    type="text"
                    value={row.label}
                    placeholder={`Clip ${index + 1}`}
                    disabled={uploading}
                    onChange={(event) => updateStamp(index, { label: event.target.value })}
                  />
                  <input
                    type="text"
                    value={row.start}
                    placeholder="Start"
                    disabled={uploading}
                    onChange={(event) => updateStamp(index, { start: event.target.value })}
                  />
                  <input
                    type="text"
                    value={row.end}
                    placeholder="End"
                    disabled={uploading}
                    onChange={(event) => updateStamp(index, { end: event.target.value })}
                  />
                  {timestamps.length > 1 ? (
                    <button
                      type="button"
                      className="vod-dialog__icon-btn"
                      disabled={uploading}
                      aria-label="Remove timestamp"
                      onClick={() => setTimestamps((rows) => rows.filter((_, i) => i !== index))}
                    >
                      ×
                    </button>
                  ) : (
                    <span className="vod-dialog__icon-btn" aria-hidden="true" />
                  )}
                </div>
              ))}
              <button
                type="button"
                className="vod-dialog__add-stamp"
                disabled={uploading}
                onClick={() => setTimestamps((rows) => [...rows, emptyTimestamp()])}
              >
                + Add timestamp
              </button>
            </div>

            <div className="video-dialog__actions">
              <button type="button" className="video-dialog__primary" disabled={uploading || loadingInfo} onClick={submitLink}>
                Add link
              </button>
              <button type="button" disabled={uploading} onClick={onClose}>
                Cancel
              </button>
            </div>
          </>
        ) : (
          <>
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
              Choose a video file
            </button>
            <p className="video-dialog__hint">mp4, webm, mov, mkv — stays on this machine</p>
            <div className="video-dialog__actions">
              <button type="button" disabled={uploading} onClick={onClose}>
                Cancel
              </button>
            </div>
          </>
        )}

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

        {cookiesRequired ? (
          <div className="vod-dialog__cookies">
            <p>YouTube still blocked this link after reading Chrome. Sign in there, then try again.</p>
            <input
              ref={cookiesRef}
              type="file"
              accept=".txt,text/plain"
              hidden
              onChange={(event) => {
                void onCookies(event.target.files?.[0]);
                event.target.value = "";
              }}
            />
            <button type="button" onClick={() => void onRefreshLogin()}>
              Try again
            </button>
            <button type="button" onClick={() => cookiesRef.current?.click()}>
              Use a cookies file
            </button>
            {cookiesMessage ? <p>{cookiesMessage}</p> : null}
          </div>
        ) : null}

        {error ? <p className="video-dialog__error">{error}</p> : null}
      </div>
    </div>
  );
}
