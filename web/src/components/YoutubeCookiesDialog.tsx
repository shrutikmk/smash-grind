import { useEffect, useRef, useState } from "react";
import { connectYoutubeAccount, fetchYoutubeCookiesStatus, refreshYoutubeCookiesFromBrowser, uploadYoutubeCookies } from "../lib/vodsApi";

function sourceLabel(source: string | null | undefined, configured: boolean): string | null {
  if (!configured) return null;
  if (source === "video-scraper") return "Using the login saved by the video downloader.";
  if (source === "smash-grind") return "A YouTube login is already saved on this machine.";
  if (source === "custom") return "Using a login file you chose.";
  return "A YouTube login is already saved.";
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
  const [showFile, setShowFile] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void fetchYoutubeCookiesStatus().then((status) => {
      if (!cancelled) setHint(sourceLabel(status.source, status.configured));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function onConnect() {
    setBusy(true);
    setOk(false);
    try {
      await connectYoutubeAccount();
      setOk(true);
      setMessage("Chrome is open. Sign into YouTube, close that window, then try again.");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Could not open Chrome");
    } finally {
      setBusy(false);
    }
  }

  async function onSync() {
    setBusy(true);
    setOk(false);
    setMessage("Reading the YouTube login from Chrome…");
    try {
      const result = await refreshYoutubeCookiesFromBrowser();
      const usable = result.ok || Boolean(result.anonymous_ok);
      setOk(usable);
      setMessage(
        result.ok
          ? "Read a YouTube login from Chrome. Try the download again."
          : result.anonymous_ok
            ? "Public videos are loading without a login. Try the download again."
            : "Chrome isn't signed into YouTube.",
      );
      if (usable) onSaved?.();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Could not read Chrome");
    } finally {
      setBusy(false);
    }
  }

  async function onUpload() {
    const file = inputRef.current?.files?.[0];
    if (!file) {
      setOk(false);
      setMessage("Choose a cookies file first.");
      return;
    }
    setBusy(true);
    setMessage("Checking that login…");
    setOk(false);
    try {
      const next = await uploadYoutubeCookies(file);
      setOk(true);
      setMessage(next);
      setHint("Saved on this machine.");
      onSaved?.();
    } catch (err) {
      setOk(false);
      setMessage(err instanceof Error ? err.message : "That file was rejected");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="video-dialog" role="presentation" onMouseDown={onClose}>
      <div
        className="video-dialog__panel vod-cookies-dialog"
        role="dialog"
        aria-labelledby="vod-cookies-title"
        aria-modal="true"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <h2 id="vod-cookies-title">YouTube login</h2>
        <p>
          Smash Grind already reads the YouTube session from Chrome and retries on its own. This video still failed
          after that. Sign into YouTube in Chrome, then try again.
        </p>
        {hint ? <p className="vod-dialog__hint">{hint}</p> : null}
        {message ? <p className={`vod-dialog__hint${ok ? " is-ok" : ""}`}>{message}</p> : null}
        <div className="video-dialog__actions">
          <button type="button" onClick={onClose}>
            Close
          </button>
          <button type="button" disabled={busy} onClick={() => void onConnect()}>
            Open Chrome
          </button>
          <button type="button" className="video-dialog__primary" disabled={busy} onClick={() => void onSync()}>
            Try again
          </button>
        </div>
        {showFile ? (
          <div className="vod-cookies-dialog__file">
            <input
              id="vod-cookies-file"
              ref={inputRef}
              type="file"
              accept=".txt,text/plain"
              disabled={busy}
            />
            <button type="button" disabled={busy} onClick={() => void onUpload()}>
              Use this file
            </button>
          </div>
        ) : (
          <button type="button" className="vod-cookies-dialog__quiet" disabled={busy} onClick={() => setShowFile(true)}>
            Use a cookies file instead
          </button>
        )}
      </div>
    </div>
  );
}
