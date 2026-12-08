import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { Link, Navigate, useOutletContext, useParams } from "react-router-dom";
import NoteEditor from "../components/NoteEditor";
import VodEmbedPlayer, { type VodEmbedHandle } from "../components/VodEmbedPlayer";
import { notesFighterPath, type MainSlug } from "../data/mains";
import { getVodNote, setVodNote } from "../lib/notes";
import { parseVideoUrl } from "../lib/videoEmbed";
import {
  firstStartSeconds,
  getVodResume,
  parseTimestamp,
  resumeSeekSeconds,
  setVodResume,
  spanRange,
  type Vod,
  type VodTimestamp,
} from "../lib/vods";
import { clipVod } from "../lib/vodsApi";
import type { VodsOutlet } from "./characterOutlet";
import "./VodsPanel.css";

const ARROW_SEEK_SECONDS = 2.5;
/** Smash Ultimate and most tournament VODs are 60fps; YouTube steps by the file's rate. */
const VOD_FPS = 60;
const VOD_FRAME_DURATION = 1 / VOD_FPS;
const SPLIT_KEY = "smash-grind.vod-watch-split";
const SPLIT_DEFAULT = 58;
const SPLIT_MIN = 28;
const SPLIT_MAX = 76;
const STACK_MQ = "(max-width: 900px)";
const RESUME_SAVE_MS = 5000;

function readSplit(): number {
  const n = Number(localStorage.getItem(SPLIT_KEY));
  return Number.isFinite(n) ? clampSplit(n) : SPLIT_DEFAULT;
}

function clampSplit(value: number): number {
  return Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, Math.round(value * 10) / 10));
}

function isTypingTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(target.closest("input, textarea, select, [contenteditable='true']"));
}

export default function VodWatchPage() {
  const { vodId = "" } = useParams();
  const { fighter, main, storeId, vods, ensureLocal, toggleDone, rename, removeVideo, setCookiesOpen } =
    useOutletContext<VodsOutlet>();
  const vod = vods.find((item) => item.id === vodId) ?? null;

  if (!vod) {
    return <Navigate to={notesFighterPath(main, fighter.slug, "vods")} replace />;
  }

  return (
    <VodWatch
      key={vod.id}
      vod={vod}
      main={main}
      fighterSlug={storeId}
      preferredSlug={fighter.slug}
      backTo={notesFighterPath(main, fighter.slug, "vods")}
      onToggleDone={() => void toggleDone(vod)}
      onRename={(title) => rename(vod, title)}
      onRemoveVideo={() => void removeVideo(vod)}
      onRetry={() => void ensureLocal({ ...vod, downloadStatus: "idle" })}
      onCookiesRequired={() => setCookiesOpen(true)}
    />
  );
}

function VodWatch({
  vod,
  main,
  fighterSlug,
  preferredSlug,
  backTo,
  onToggleDone,
  onRename,
  onRemoveVideo,
  onRetry,
  onCookiesRequired,
}: {
  vod: Vod;
  main: MainSlug;
  fighterSlug: string;
  preferredSlug: string;
  backTo: string;
  onToggleDone: () => void;
  onRename: (title: string) => void;
  onRemoveVideo: () => void;
  onRetry: () => void;
  onCookiesRequired: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const embedRef = useRef<VodEmbedHandle>(null);
  const panesRef = useRef<HTMLDivElement>(null);
  const stepTimeRef = useRef<number | null>(null);
  const steppingRef = useRef(false);
  const watchedEmbedRef = useRef(false);
  const canPersistResumeRef = useRef(false);
  const lastResumeSaveAtRef = useRef(0);
  const lastTimeRef = useRef(0);
  const lastDurationRef = useRef(Number.NaN);
  const [split, setSplit] = useState(readSplit);
  const [dragging, setDragging] = useState(false);
  const localReady =
    !vod.fileRemoved && (vod.origin === "upload" || (!vod.done && vod.downloadStatus === "ready"));
  const [useLocal, setUseLocal] = useState(localReady);
  const localSrc = vod.origin === "upload" ? vod.mediaUrl : `/api/vods/files/${vod.id}`;
  const parsed = vod.url ? parseVideoUrl(vod.url) : null;
  const canEmbed =
    !vod.fileRemoved &&
    vod.origin === "link" &&
    Boolean((parsed && parsed.kind !== "file") || vod.embedUrl);
  const stamps = vod.timestamps ?? [];
  const start = firstStartSeconds(stamps);
  const clipStart = spanRange(stamps).start ? parseTimestamp(spanRange(stamps).start) ?? 0 : 0;
  const embedStart = (() => {
    const saved = getVodResume(fighterSlug, vod.id) ?? vod.resumeSeconds;
    const resume = resumeSeekSeconds(saved);
    if (resume !== undefined) return clipStart > 0 ? clipStart + resume : resume;
    return start;
  })();
  const [note, setNote] = useState(() => getVodNote(fighterSlug, vod.id));
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [mediaGen, setMediaGen] = useState(0);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(vod.title);
  const titleRef = useRef<HTMLInputElement>(null);
  const titleCancelRef = useRef(false);

  useEffect(() => {
    if (!editingTitle) return;
    const input = titleRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, [editingTitle]);

  function beginTitleEdit() {
    titleCancelRef.current = false;
    setTitleDraft(vod.title);
    setEditingTitle(true);
  }

  function cancelTitleEdit() {
    titleCancelRef.current = true;
    setTitleDraft(vod.title);
    setEditingTitle(false);
  }

  function commitTitleEdit() {
    if (titleCancelRef.current) {
      titleCancelRef.current = false;
      return;
    }
    titleCancelRef.current = true;
    const next = titleDraft.trim();
    setEditingTitle(false);
    if (!next || next === vod.title) {
      setTitleDraft(vod.title);
      return;
    }
    setTitleDraft(next);
    onRename(next);
  }

  useEffect(() => {
    if (localReady && !useLocal && !watchedEmbedRef.current) {
      setUseLocal(true);
    } else if (!localReady && useLocal && vod.origin === "link") {
      setUseLocal(false);
    }
  }, [localReady, useLocal, vod.origin]);

  useEffect(() => {
    setNote(getVodNote(fighterSlug, vod.id));
    setMediaError(null);
    setMediaGen(0);
    canPersistResumeRef.current = false;
    lastResumeSaveAtRef.current = 0;
    lastTimeRef.current = 0;
    lastDurationRef.current = Number.NaN;
  }, [fighterSlug, vod.id, localSrc]);

  const persistResume = useCallback(
    (video?: HTMLVideoElement, force = false) => {
      if (video) {
        lastTimeRef.current = video.currentTime;
        lastDurationRef.current = video.duration;
      }
      if (!canPersistResumeRef.current) return;
      const now = Date.now();
      if (!force && now - lastResumeSaveAtRef.current < RESUME_SAVE_MS) return;
      lastResumeSaveAtRef.current = now;
      const time = lastTimeRef.current;
      const duration = lastDurationRef.current;
      if (!Number.isFinite(time)) return;
      const nearEnd = Number.isFinite(duration) && duration > 0 && time >= duration - 3;
      setVodResume(fighterSlug, vod.id, nearEnd ? undefined : time);
    },
    [fighterSlug, vod.id],
  );

  function applyResume(video: HTMLVideoElement) {
    const latest = getVodResume(fighterSlug, vod.id) ?? vod.resumeSeconds;
    const resume = resumeSeekSeconds(latest, video.duration);
    if (resume !== undefined) {
      video.currentTime = resume;
    } else if (start > 0 && clipStart === 0) {
      video.currentTime = start;
    }
    canPersistResumeRef.current = true;
  }

  const onClip = useCallback(
    async (clipStartText: string, clipEndText: string, onProgress?: (text: string) => void) => {
      const startSec = parseTimestamp(clipStartText);
      const endSec = parseTimestamp(clipEndText);
      if (startSec === null || endSec === null) {
        throw new Error("Need a start and end timestamp");
      }
      try {
        const media = await clipVod(
          {
            vodId: vod.id,
            start: String(startSec),
            end: String(endSec),
            title: vod.title,
            url: vod.url,
            mediaId: vod.mediaId,
            sourceOffset: useLocal ? clipStart : 0,
          },
          onProgress,
        );
        const offset = useLocal ? clipStart : 0;
        return {
          src: media.url,
          originUrl: vod.url,
          startSeconds: startSec + offset,
          endSeconds: endSec + offset,
        };
      } catch (err) {
        if (err && typeof err === "object" && "cookiesRequired" in err && err.cookiesRequired) {
          onCookiesRequired();
        }
        throw err;
      }
    },
    [clipStart, onCookiesRequired, useLocal, vod.id, vod.mediaId, vod.title, vod.url],
  );

  const persistEmbedTime = useCallback(
    (absolute: number, force = false) => {
      canPersistResumeRef.current = true;
      lastTimeRef.current = clipStart > 0 ? Math.max(0, absolute - clipStart) : absolute;
      persistResume(undefined, force);
    },
    [clipStart, persistResume],
  );

  function switchToLocal() {
    const absolute = embedRef.current?.getCurrentTime();
    if (absolute != null) persistEmbedTime(absolute, true);
    setUseLocal(true);
  }

  function switchToEmbed() {
    persistResume(videoRef.current ?? undefined, true);
    watchedEmbedRef.current = true;
    setUseLocal(false);
  }

  function flushNow() {
    if (useLocal) {
      persistResume(videoRef.current ?? undefined, true);
      return;
    }
    const absolute = embedRef.current?.getCurrentTime();
    if (absolute != null) persistEmbedTime(absolute, true);
  }

  function seekTo(stamp: VodTimestamp) {
    const absolute = parseTimestamp(stamp.start);
    if (absolute === null) return;
    if (useLocal && videoRef.current) {
      const offset = vod.origin === "link" && clipStart > 0 ? Math.max(0, absolute - clipStart) : absolute;
      stepTimeRef.current = offset;
      videoRef.current.currentTime = offset;
      void videoRef.current.play();
      return;
    }
    embedRef.current?.seekTo(absolute);
  }

  function stepFrame(direction: 1 | -1) {
    const video = videoRef.current;
    if (!video) return;
    video.pause();
    const duration = Number.isFinite(video.duration) ? video.duration : Number.POSITIVE_INFINITY;
    const from = stepTimeRef.current ?? video.currentTime;
    const next = Math.min(Math.max(0, from + direction * VOD_FRAME_DURATION), duration);
    steppingRef.current = true;
    stepTimeRef.current = next;
    video.currentTime = next;
  }

  function onSplitDown(event: PointerEvent<HTMLButtonElement>) {
    event.preventDefault();
    const host = panesRef.current;
    if (!host) return;
    const stacked = window.matchMedia(STACK_MQ).matches;
    const rect = host.getBoundingClientRect();
    const size = stacked ? rect.height : rect.width;
    const startPct = split;
    if (size <= 0) return;
    setDragging(true);
    const onMove = (move: globalThis.PointerEvent) => {
      const pos = stacked ? move.clientY : move.clientX;
      const origin = stacked ? rect.top : rect.left;
      setSplit(clampSplit(((pos - origin) / size) * 100));
    };
    const onUp = (up: globalThis.PointerEvent) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setDragging(false);
      const pos = stacked ? up.clientY : up.clientX;
      const origin = stacked ? rect.top : rect.left;
      const next = clampSplit(size > 0 ? ((pos - origin) / size) * 100 : startPct);
      setSplit(next);
      localStorage.setItem(SPLIT_KEY, String(next));
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  useEffect(() => {
    if (!useLocal) return;

    function onKeyDown(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (isTypingTarget(event.target)) return;
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        const video = videoRef.current;
        if (!video) return;
        // Capture phase + stopPropagation so the native <video> controls don't also seek.
        event.preventDefault();
        event.stopPropagation();
        const duration = Number.isFinite(video.duration) ? video.duration : Number.POSITIVE_INFINITY;
        video.currentTime = Math.min(
          Math.max(0, video.currentTime + (event.key === "ArrowRight" ? ARROW_SEEK_SECONDS : -ARROW_SEEK_SECONDS)),
          duration,
        );
        return;
      }
      if (event.defaultPrevented) return;
      if (event.code !== "Comma" && event.code !== "Period") return;
      event.preventDefault();
      stepFrame(event.code === "Period" ? 1 : -1);
    }

    function flushResume() {
      persistResume(videoRef.current ?? undefined, true);
    }

    window.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("visibilitychange", flushResume);
    window.addEventListener("pagehide", flushResume);
    return () => {
      flushResume();
      window.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("visibilitychange", flushResume);
      window.removeEventListener("pagehide", flushResume);
    };
  }, [persistResume, useLocal]);

  useEffect(() => {
    if (useLocal) return;
    function flushEmbed() {
      const absolute = embedRef.current?.getCurrentTime();
      if (absolute == null) return;
      persistEmbedTime(absolute, true);
    }
    document.addEventListener("visibilitychange", flushEmbed);
    window.addEventListener("pagehide", flushEmbed);
    return () => {
      flushEmbed();
      document.removeEventListener("visibilitychange", flushEmbed);
      window.removeEventListener("pagehide", flushEmbed);
    };
  }, [persistEmbedTime, useLocal]);

  return (
    <div className="hub__body hub__body--watch">
      <section className={`vod-watch${dragging ? " is-dragging" : ""}`} aria-label={vod.title}>
        <header className="vod-watch__bar">
          <Link className="vod-watch__back" to={backTo} aria-label="Back to VODs">
            ←
          </Link>
          <div className="vod-watch__title">
            <p className="vods__kicker">{vod.fileRemoved ? "Review" : vod.done ? "Done" : "Watching"}</p>
            <h2>
              {editingTitle ? (
                <input
                  ref={titleRef}
                  className="vod-watch__title-input"
                  value={titleDraft}
                  aria-label="VOD title"
                  onChange={(event) => setTitleDraft(event.target.value)}
                  onBlur={commitTitleEdit}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      commitTitleEdit();
                    } else if (event.key === "Escape") {
                      event.preventDefault();
                      cancelTitleEdit();
                    }
                  }}
                />
              ) : (
                <button type="button" className="vod-watch__title-hit" title="Rename" onClick={beginTitleEdit}>
                  {vod.title}
                </button>
              )}
            </h2>
          </div>
          <div className="vod-watch__actions">
            {localReady && canEmbed ? (
              <button
                type="button"
                className="vod-watch__source"
                onClick={useLocal ? switchToEmbed : switchToLocal}
              >
                {useLocal ? "Original player" : "Saved video"}
              </button>
            ) : null}
            <label className="vod-watch__done">
              <input
                type="checkbox"
                checked={vod.done}
                onChange={() => {
                  flushNow();
                  onToggleDone();
                }}
              />
              Mark done
            </label>
            {vod.fileRemoved ? null : (
              <button
                type="button"
                className="vod-watch__delete-video"
                onClick={() => {
                  flushNow();
                  onRemoveVideo();
                }}
              >
                Delete video
              </button>
            )}
          </div>
        </header>

        <div
          ref={panesRef}
          className="vod-watch__panes"
          style={{ "--vod-split": `${split}%` } as CSSProperties}
        >
          <div className="vod-watch__video">
            <div className="vod-watch__media">
              {vod.fileRemoved ? (
                <div className="vod-player__fallback">
                  <p>Main video removed. Notes and clips from this review are still here.</p>
                  {vod.url ? (
                    <a href={vod.url} target="_blank" rel="noreferrer">
                      Open original
                    </a>
                  ) : null}
                </div>
              ) : useLocal && localSrc ? (
                <>
                  <video
                    ref={videoRef}
                    key={`${vod.id}-${localSrc}-${mediaGen}`}
                    src={localSrc}
                    controls
                    playsInline
                    preload="metadata"
                    onLoadedMetadata={(event) => {
                      setMediaError(null);
                      stepTimeRef.current = null;
                      applyResume(event.currentTarget);
                    }}
                    onTimeUpdate={(event) => {
                      persistResume(event.currentTarget);
                    }}
                    onPause={(event) => {
                      persistResume(event.currentTarget, true);
                    }}
                    onEnded={(event) => {
                      persistResume(event.currentTarget, true);
                    }}
                    onPlay={() => {
                      stepTimeRef.current = null;
                    }}
                    onSeeked={(event) => {
                      lastTimeRef.current = event.currentTarget.currentTime;
                      lastDurationRef.current = event.currentTarget.duration;
                      if (steppingRef.current) {
                        steppingRef.current = false;
                        return;
                      }
                      stepTimeRef.current = event.currentTarget.paused ? event.currentTarget.currentTime : null;
                      persistResume(event.currentTarget, true);
                    }}
                    onError={() => {
                      const code = videoRef.current?.error?.code;
                      setMediaError(
                        code === 4
                          ? "This file is missing or the local stack is not serving it."
                          : "Could not play this video.",
                      );
                    }}
                  />
                  {mediaError ? (
                    <div className="vod-player__fallback vod-player__fallback--overlay">
                      <p>{mediaError}</p>
                      <button
                        type="button"
                        onClick={() => {
                          setMediaError(null);
                          setMediaGen((n) => n + 1);
                          onRetry();
                        }}
                      >
                        Retry
                      </button>
                    </div>
                  ) : null}
                </>
              ) : canEmbed ? (
                <VodEmbedPlayer
                  ref={embedRef}
                  title={vod.title}
                  parsed={parsed}
                  embedUrl={vod.embedUrl}
                  startSeconds={embedStart}
                  onPlaybackStart={() => {
                    watchedEmbedRef.current = true;
                  }}
                  onTime={persistEmbedTime}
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

            {vod.origin === "link" && !vod.done && !vod.fileRemoved && !useLocal ? (
              <DownloadChip
                vod={vod}
                localReady={localReady}
                onRetry={onRetry}
                onCookies={onCookiesRequired}
                onSwitch={switchToLocal}
              />
            ) : null}

            {stamps.length > 0 ? (
              <div className="vod-player__stamps">
                {stamps.map((stamp, index) => (
                  <button
                    key={`${stamp.start}-${stamp.end}-${index}`}
                    type="button"
                    disabled={!useLocal && !canEmbed}
                    onClick={() => seekTo(stamp)}
                  >
                    {stamp.label || `Clip ${index + 1}`}
                    {stamp.start || stamp.end ? ` · ${stamp.start || "0:00"}${stamp.end ? `–${stamp.end}` : ""}` : ""}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <button
            type="button"
            className="vod-watch__gutter"
            aria-label="Resize video and notes"
            title="Drag to resize · double-click to reset"
            onPointerDown={onSplitDown}
            onDoubleClick={() => {
              setSplit(SPLIT_DEFAULT);
              localStorage.setItem(SPLIT_KEY, String(SPLIT_DEFAULT));
            }}
          />

          <section className="vod-watch__notes" aria-label={`Notes — ${vod.title}`}>
            <div className="vod-watch__notes-head">
              <p className="vods__kicker">Notes</p>
            </div>
            <NoteEditor
              key={`${fighterSlug}-vod-${vod.id}`}
              docKey={`${fighterSlug}-vod-${vod.id}`}
              label={`Notes — ${vod.title}`}
              value={note}
              placeholder="What happened, what to lab, options you missed…"
              compact
              fighterSlug={preferredSlug}
              main={main}
              clip={vod.fileRemoved ? undefined : { onClip }}
              exportOriginUrl={vod.url}
              onChange={(value) => {
                setNote(value);
                setVodNote(fighterSlug, vod.id, value);
              }}
            />
          </section>
        </div>
      </section>
    </div>
  );
}

function DownloadChip({
  vod,
  localReady,
  onRetry,
  onCookies,
  onSwitch,
}: {
  vod: Vod;
  localReady: boolean;
  onRetry: () => void;
  onCookies: () => void;
  onSwitch: () => void;
}) {
  if (localReady) {
    return (
      <div className="vod-player__xfer">
        <span>Local copy ready — switch for frame-step and disk clips</span>
        <button type="button" onClick={onSwitch}>
          Switch
        </button>
      </div>
    );
  }
  if (vod.downloadStatus === "error") {
    return (
      <div className="vod-player__xfer is-error">
        <span>{vod.downloadError || "Could not save a local copy"}</span>
        <button type="button" onClick={onRetry}>
          Retry
        </button>
        {vod.cookiesRequired ? (
          <button type="button" onClick={onCookies}>
            YouTube login
          </button>
        ) : null}
      </div>
    );
  }
  return (
    <div className="vod-player__xfer">
      <span>{vod.downloadText || "Saving a local copy…"}</span>
      <span className="vod-player__xfer-bar" aria-hidden="true">
        <i style={{ width: `${Math.round(vod.downloadPercent)}%` }} />
      </span>
      <span>{Math.round(vod.downloadPercent)}%</span>
    </div>
  );
}
