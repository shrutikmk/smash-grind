import { useEffect, useRef, useState } from "react";
import { fetchYoutubeCookiesStatus, uploadYoutubeCookies } from "../lib/vodsApi";

function sourceLabel(source: string | null | undefined, configured: boolean): string | null {
  if (!configured) return null;
  if (source === "video-scraper") return "Using the video downloader cookies file.";
  if (source === "smash-grind") return "Cookies are saved in the local library.";
  if (source === "custom") return "Using YOUTUBE_COOKIES_FILE.";
  return "A cookies file is already configured.";
}

export default function YoutubeCookiesDialog({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved?: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState("");
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [hint, setHint] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetchYoutubeCookiesStatus().then((status) => {
      if (!cancelled) setHint(sourceLabel(status.source, status.configured));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function onUpload() {
    const file = inputRef.current?.files?.[0];
    if (!file) {
      setOk(false);
      setMessage("Choose a cookies.txt file first.");
      return;
    }
    setBusy(true);
    setMessage("Validating cookies…");
    setOk(false);
    try {
      const next = await uploadYoutubeCookies(file);
      setOk(true);
      setMessage(next);
      setHint("Cookies saved in the local library and shared with the video downloader.");
      onSaved?.();
    } catch (err) {
      setOk(false);
      setMessage(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="video-dialog" role="presentation" onMouseDown={onClose}>
      <div
        className="video-dialog__panel"
        role="dialog"
        aria-labelledby="vod-cookies-title"
        aria-modal="true"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <h2 id="vod-cookies-title">YouTube cookies required</h2>
        <p>
          YouTube rejected the request. Export a Netscape <code>cookies.txt</code> while logged into YouTube
          (browser extension or dev tools), then upload it here. The file is validated immediately.
        </p>
        {hint ? <p className="vod-dialog__hint">{hint}</p> : null}
        <label className="vod-dialog__cookies-label" htmlFor="vod-cookies-file">
          Cookies file
        </label>
        <input
          id="vod-cookies-file"
          ref={inputRef}
          type="file"
          accept=".txt,text/plain"
          disabled={busy}
        />
        {message ? <p className={`vod-dialog__hint${ok ? " is-ok" : ""}`}>{message}</p> : null}
        <div className="video-dialog__actions">
          <button type="button" onClick={onClose}>
            Close
          </button>
          <button type="button" className="video-dialog__primary" disabled={busy} onClick={() => void onUpload()}>
            Upload and validate
          </button>
        </div>
      </div>
    </div>
  );
}
