import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useOutletContext } from "react-router-dom";
import VodDialog from "../components/VodDialog";
import { deleteMedia } from "../lib/media";
import { embedSrc, parseVideoUrl } from "../lib/videoEmbed";
import {
  firstStartSeconds,
  listVods,
  newVodId,
  parseTimestamp,
  removeVod,
  saveVods,
  spanRange,
  upsertVod,
  type Vod,
  type VodTimestamp,
} from "../lib/vods";
import {
  deleteVodFile,
  startVodDownload,
  uploadYoutubeCookies,
  vodFileStatus,
  watchVodDownload,
} from "../lib/vodsApi";
import type { CharacterOutlet } from "./characterOutlet";
import "./VodsPanel.css";

export default function VodsPanel() {
  const { fighter } = useOutletContext<CharacterOutlet>();
  const [vods, setVods] = useState<Vod[]>([]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [cookiesOpen, setCookiesOpen] = useState(false);
  const ensuring = useRef(new Set<string>());

  useEffect(() => {
    setVods(listVods(fighter.slug));
    setActiveId(null);
    ensuring.current.clear();
  }, [fighter.slug]);

  const persist = useCallback(
    (next: Vod[]) => {
      setVods(next);
      saveVods(fighter.slug, next);
    },
    [fighter.slug],
  );

  const patch = useCallback(
    (id: string, update: Partial<Vod> | ((current: Vod) => Partial<Vod>)) => {
      setVods((current) => {
        const next = current.map((vod) => {
          if (vod.id !== id) return vod;
          const extra = typeof update === "function" ? update(vod) : update;
          return { ...vod, ...extra };
        });
        saveVods(fighter.slug, next);
        return next;
      });
    },
    [fighter.slug],
  );

  const ensureLocal = useCallback(
    async (vod: Vod) => {
      if (vod.origin !== "link" || vod.done || !vod.url) return;
      if (ensuring.current.has(vod.id)) return;
      ensuring.current.add(vod.id);
      try {
        const status = await vodFileStatus(vod.id);
        if (status.exists) {
          patch(vod.id, { downloadStatus: "ready", downloadPercent: 100, downloadText: "Saved locally", downloadError: undefined });
          return;
        }
        patch(vod.id, {
          downloadStatus: "downloading",
          downloadPercent: 0,
          downloadText: "Starting download…",
          downloadError: undefined,
          cookiesRequired: false,
        });
        const range = spanRange(vod.timestamps);
        const job = await startVodDownload({
          id: vod.id,
          url: vod.url,
          title: vod.title,
          start: range.start,
          end: range.end,
        });
        await new Promise<void>((resolve) => {
          const stop = watchVodDownload(job.job_id, (event) => {
            if (event.type === "progress") {
              patch(vod.id, (current) =>
                current.done
                  ? {}
                  : {
                      downloadStatus: "downloading",
                      downloadPercent: event.percent ?? 0,
                      downloadText: event.status_text || "Downloading…",
                    },
              );
            }
            if (event.type === "segment_error") {
              patch(vod.id, (current) =>
                current.done
                  ? {}
                  : {
                      downloadStatus: "error",
                      downloadError: event.message || "Download failed",
                      downloadText: event.message || "Download failed",
                      cookiesRequired: Boolean(event.cookies_required),
                    },
              );
              if (event.cookies_required) setCookiesOpen(true);
              stop();
              resolve();
            }
            if (event.type === "segment_done" || event.type === "job_done") {
              if (event.error) {
                patch(vod.id, (current) =>
                  current.done
                    ? {}
                    : {
                        downloadStatus: "error",
                        downloadError: event.error,
                        downloadText: event.error,
                      },
                );
              } else {
                patch(vod.id, (current) =>
                  current.done
                    ? {}
                    : {
                        downloadStatus: "ready",
                        downloadPercent: 100,
                        downloadText: "Saved locally",
                        downloadError: undefined,
                      },
                );
              }
              stop();
              resolve();
            }
          });
        });
      } catch (err) {
        const cookiesRequired = Boolean(err && typeof err === "object" && "cookiesRequired" in err && err.cookiesRequired);
        patch(vod.id, {
          downloadStatus: "error",
          downloadError: err instanceof Error ? err.message : "Download failed",
          downloadText: err instanceof Error ? err.message : "Download failed",
          cookiesRequired,
        });
        if (cookiesRequired) setCookiesOpen(true);
      } finally {
        ensuring.current.delete(vod.id);
      }
    },
    [patch],
  );

  useEffect(() => {
    for (const vod of vods) {
      if (vod.origin === "link" && !vod.done && vod.downloadStatus === "idle") {
        void ensureLocal(vod);
      }
    }
  }, [vods, ensureLocal]);

  const active = useMemo(() => vods.find((vod) => vod.id === activeId) ?? null, [vods, activeId]);

  function onCreate(draft: {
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
  }) {
    const vod: Vod = {
      id: newVodId(),
      title: draft.title,
      createdAt: Date.now(),
      done: false,
      origin: draft.origin,
      mediaId: draft.mediaId,
      mediaUrl: draft.mediaUrl,
      url: draft.url,
      platform: draft.platform,
      thumbnail: draft.thumbnail,
      durationLabel: draft.durationLabel,
      embedUrl: draft.embedUrl,
      timestamps: draft.timestamps,
      downloadStatus: draft.origin === "upload" ? "ready" : "idle",
      downloadPercent: draft.origin === "upload" ? 100 : 0,
      downloadText: draft.origin === "upload" ? "Uploaded" : "",
    };
    persist(upsertVod(fighter.slug, vod));
    setDialogOpen(false);
    setActiveId(vod.id);
    if (vod.origin === "link") void ensureLocal(vod);
  }

  async function toggleDone(vod: Vod) {
    const nextDone = !vod.done;
    if (vod.origin === "link") {
      if (nextDone) {
        try {
          await deleteVodFile(vod.id);
        } catch {
          /* keep going — the card should still flip to the link */
        }
        ensuring.current.delete(vod.id);
        patch(vod.id, {
          done: true,
          downloadStatus: "idle",
          downloadPercent: 0,
          downloadText: "Watching via link",
          downloadError: undefined,
        });
        return;
      }
      patch(vod.id, { done: false, downloadStatus: "idle", downloadText: "" });
      const updated = { ...vod, done: false, downloadStatus: "idle" as const };
      void ensureLocal(updated);
      return;
    }
    patch(vod.id, { done: nextDone });
  }

  async function onDelete(vod: Vod) {
    ensuring.current.delete(vod.id);
    if (vod.origin === "link") {
      try {
        await deleteVodFile(vod.id);
      } catch {
        /* ignore */
      }
    } else if (vod.mediaId) {
      try {
        await deleteMedia(vod.mediaId);
      } catch {
        /* ignore */
      }
    }
    const next = removeVod(fighter.slug, vod.id);
    persist(next);
    if (activeId === vod.id) setActiveId(null);
  }

  return (
    <div className="hub__body">
      <section className="vods">
        <header className="vods__head">
          <div>
            <p className="vods__kicker">Film study</p>
            <h2>VODs — {fighter.name}</h2>
            <p className="vods__lede">
              Queue sets to review. Link VODs are saved on disk while they are open; marking one done
              deletes the file and plays the original link.
            </p>
          </div>
          <button type="button" className="vods__add" aria-label="Add VOD" onClick={() => setDialogOpen(true)}>
            +
          </button>
        </header>

        {vods.length === 0 ? (
          <div className="vods__empty">
            <span className="placeholder__mark" aria-hidden="true">
              ▶
            </span>
            <p>No VODs yet. Hit + to upload a file or paste a YouTube / Twitch / X link.</p>
          </div>
        ) : (
          <ul className="vods__grid">
            {vods.map((vod) => (
              <li key={vod.id}>
                <VodCard
                  vod={vod}
                  selected={vod.id === activeId}
                  onOpen={() => setActiveId(vod.id)}
                  onToggleDone={() => void toggleDone(vod)}
                  onDelete={() => void onDelete(vod)}
                  onRetry={() => void ensureLocal({ ...vod, downloadStatus: "idle" })}
                />
              </li>
            ))}
          </ul>
        )}
      </section>

      {active ? (
        <VodPlayer
          vod={active}
          onClose={() => setActiveId(null)}
          onToggleDone={() => void toggleDone(active)}
          onRetry={() => void ensureLocal({ ...active, downloadStatus: "idle" })}
        />
      ) : null}

      <VodDialog open={dialogOpen} onClose={() => setDialogOpen(false)} onCreate={onCreate} />
      {cookiesOpen ? <CookiesPrompt onClose={() => setCookiesOpen(false)} /> : null}
    </div>
  );
}

function VodCard({
  vod,
  selected,
  onOpen,
  onToggleDone,
  onDelete,
  onRetry,
}: {
  vod: Vod;
  selected: boolean;
  onOpen: () => void;
  onToggleDone: () => void;
  onDelete: () => void;
  onRetry: () => void;
}) {
  const source = vod.origin === "upload" ? "Upload" : vod.platform || "Link";
  return (
    <article className={`vod-card${selected ? " is-selected" : ""}${vod.done ? " is-done" : ""}`}>
      <button type="button" className="vod-card__hit" onClick={onOpen}>
        <div className="vod-card__thumb">
          {vod.thumbnail ? <img src={vod.thumbnail} alt="" /> : <span aria-hidden="true">▶</span>}
          {vod.done ? <em>Done</em> : null}
        </div>
        <div className="vod-card__body">
          <h3>{vod.title}</h3>
          <p>
            {source}
            {vod.durationLabel ? ` · ${vod.durationLabel}` : ""}
            {vod.timestamps.length > 0 ? ` · ${vod.timestamps.length} stamp${vod.timestamps.length === 1 ? "" : "s"}` : ""}
          </p>
          <StatusLine vod={vod} />
        </div>
      </button>
      <div className="vod-card__tools">
        <label>
          <input type="checkbox" checked={vod.done} onChange={onToggleDone} />
          Done
        </label>
        {vod.downloadStatus === "error" ? (
          <button type="button" onClick={onRetry}>
            Retry
          </button>
        ) : null}
        <button type="button" onClick={onDelete}>
          Delete
        </button>
      </div>
    </article>
  );
}

function StatusLine({ vod }: { vod: Vod }) {
  if (vod.origin === "upload") {
    return <span className="vod-card__status">{vod.done ? "Kept on disk" : "Local file"}</span>;
  }
  if (vod.done) {
    return <span className="vod-card__status">Link only — local file removed</span>;
  }
  if (vod.downloadStatus === "downloading") {
    return (
      <span className="vod-card__status">
        Saving {Math.round(vod.downloadPercent)}%{vod.downloadText ? ` — ${vod.downloadText}` : ""}
      </span>
    );
  }
  if (vod.downloadStatus === "error") {
    return <span className="vod-card__status is-error">{vod.downloadError || "Download failed"}</span>;
  }
  if (vod.downloadStatus === "ready") {
    return <span className="vod-card__status">Saved locally</span>;
  }
  return <span className="vod-card__status">Queued</span>;
}

function VodPlayer({
  vod,
  onClose,
  onToggleDone,
  onRetry,
}: {
  vod: Vod;
  onClose: () => void;
  onToggleDone: () => void;
  onRetry: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const useLocalFile = vod.origin === "upload" || (!vod.done && vod.downloadStatus === "ready");
  const localSrc = vod.origin === "upload" ? vod.mediaUrl : `/api/vods/files/${vod.id}`;
  const parsed = vod.url ? parseVideoUrl(vod.url) : null;
  const start = firstStartSeconds(vod.timestamps);
  const clipStart = spanRange(vod.timestamps).start ? parseTimestamp(spanRange(vod.timestamps).start) ?? 0 : 0;

  function seekTo(stamp: VodTimestamp) {
    const absolute = parseTimestamp(stamp.start);
    if (absolute === null || !videoRef.current) return;
    const offset = vod.origin === "link" && clipStart > 0 ? Math.max(0, absolute - clipStart) : absolute;
    videoRef.current.currentTime = offset;
    void videoRef.current.play();
  }

  return (
    <div className="vod-player" role="dialog" aria-label={vod.title}>
      <div className="vod-player__bar">
        <div>
          <p className="vods__kicker">{vod.done ? "Done" : "Watching"}</p>
          <h3>{vod.title}</h3>
        </div>
        <div className="vod-player__actions">
          <label>
            <input type="checkbox" checked={vod.done} onChange={onToggleDone} />
            Mark done
          </label>
          <button type="button" onClick={onClose}>
            Close
          </button>
        </div>
      </div>

      <div className="vod-player__frame">
        {useLocalFile && localSrc ? (
          <video
            ref={videoRef}
            key={`${vod.id}-${localSrc}`}
            src={localSrc}
            controls
            playsInline
            preload="metadata"
            onLoadedMetadata={(event) => {
              if (start > 0 && clipStart === 0) {
                event.currentTarget.currentTime = start;
              }
            }}
          />
        ) : vod.done && parsed && parsed.kind !== "file" ? (
          <iframe
            key={`${vod.id}-embed-${start}`}
            src={embedSrc(parsed.kind, parsed.src, window.location.hostname, start)}
            title={vod.title}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
            allowFullScreen
          />
        ) : vod.done && vod.embedUrl ? (
          <iframe
            key={`${vod.id}-embed-url`}
            src={vod.embedUrl}
            title={vod.title}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
            allowFullScreen
          />
        ) : vod.done && vod.url ? (
          <div className="vod-player__fallback">
            <p>This source plays in the browser via its original link.</p>
            <a href={vod.url} target="_blank" rel="noreferrer">
              Open original
            </a>
          </div>
        ) : vod.downloadStatus === "error" ? (
          <div className="vod-player__fallback">
            <p>{vod.downloadError || "Download failed"}</p>
            <button type="button" onClick={onRetry}>
              Retry download
            </button>
          </div>
        ) : (
          <div className="vod-player__fallback">
            <p>{vod.downloadText || "Saving a local copy…"}</p>
            <div className="video-dialog__bar">
              <i style={{ width: `${Math.round(vod.downloadPercent)}%` }} />
            </div>
          </div>
        )}
      </div>

      {vod.timestamps.length > 0 ? (
        <div className="vod-player__stamps">
          {vod.timestamps.map((stamp, index) => (
            <button
              key={`${stamp.start}-${stamp.end}-${index}`}
              type="button"
              disabled={!useLocalFile}
              onClick={() => seekTo(stamp)}
            >
              {stamp.label || `Clip ${index + 1}`}
              {stamp.start || stamp.end ? ` · ${stamp.start || "0:00"}${stamp.end ? `–${stamp.end}` : ""}` : ""}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function CookiesPrompt({ onClose }: { onClose: () => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState("");

  async function onPick(file: File | undefined) {
    if (!file) return;
    setMessage("Validating…");
    try {
      setMessage(await uploadYoutubeCookies(file));
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Upload failed");
    }
  }

  return (
    <div className="video-dialog" role="presentation" onMouseDown={onClose}>
      <div className="video-dialog__panel" role="dialog" aria-labelledby="vod-cookies-title" onMouseDown={(event) => event.stopPropagation()}>
        <h2 id="vod-cookies-title">YouTube cookies</h2>
        <p>Export a Netscape cookies.txt while logged into YouTube, then upload it here.</p>
        <input
          ref={inputRef}
          type="file"
          accept=".txt,text/plain"
          hidden
          onChange={(event) => {
            void onPick(event.target.files?.[0]);
            event.target.value = "";
          }}
        />
        <button type="button" className="video-dialog__upload" onClick={() => inputRef.current?.click()}>
          Upload cookies.txt
        </button>
        {message ? <p className="vod-dialog__hint">{message}</p> : null}
        <div className="video-dialog__actions">
          <button type="button" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
