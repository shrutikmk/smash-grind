import { FormEvent, useEffect, useRef, useState } from "react";
import YoutubeCookiesDialog from "../components/YoutubeCookiesDialog";
import {
  cancelStockAnalyze,
  fetchLocalVideos,
  startStockAnalyze,
  watchStockAnalyze,
  type AnalyzedGame,
  type AnalyzeEvent,
  type AnalyzeSource,
  type LocalVideoFile,
  type StockTake,
} from "../lib/vodsApi";
import { libraryVodTitle } from "../lib/vods";
import "./TestingPage.css";

const STAGES = [
  { id: "parse", label: "Parse URL" },
  { id: "info", label: "Fetch metadata (yt-dlp)" },
  { id: "download", label: "Download local copy" },
  { id: "frames", label: "Sample frames (ffmpeg)" },
  { id: "scan", label: "Read HUD and remaining-stock banner" },
  { id: "done", label: "Emit takes and games" },
] as const;

type StageId = (typeof STAGES)[number]["id"];
type StageState = "idle" | "active" | "done" | "error";

function lineFor(event: AnalyzeEvent): string | null {
  if (event.message) return event.message;
  if (event.status_text) return event.status_text;
  if (event.type === "progress") {
    const pct = event.percent != null ? `${Math.round(event.percent)}%` : "";
    return `Download progress ${pct}`.trim();
  }
  if (event.type === "job_done" && event.error) return event.error;
  return null;
}

function mergeLogs(prev: AnalyzeEvent[], incoming: AnalyzeEvent[]): AnalyzeEvent[] {
  const next = prev.concat(incoming);
  if (next.length <= 420) return next;
  const kept: AnalyzeEvent[] = [];
  let scans = 0;
  for (let i = next.length - 1; i >= 0; i -= 1) {
    const row = next[i]!;
    if (row.type === "scan") {
      if (scans >= 140) continue;
      scans += 1;
    }
    kept.push(row);
  }
  return kept.reverse();
}

function formatPlayhead(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00.0";
  const tenths = Math.round(seconds * 10) / 10;
  const hours = Math.floor(tenths / 3600);
  const minutes = Math.floor((tenths % 3600) / 60);
  const secs = tenths % 60;
  const body = `${minutes}:${secs.toFixed(1).padStart(4, "0")}`;
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${secs.toFixed(1).padStart(4, "0")}` : body;
}

function formatBytes(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)} GB`;
  if (n >= 1_000_000) return `${Math.round(n / 1_000_000)} MB`;
  if (n >= 1_000) return `${Math.round(n / 1_000)} KB`;
  return `${n} B`;
}

function fileLabel(file: LocalVideoFile): string {
  if (file.kind === "vod") return libraryVodTitle(file.id) || file.title;
  return file.title;
}

function gameIconSrc(fighter: string | null, form: string | null): string | null {
  const slug = form || fighter;
  return slug ? `/icons/${slug}.png` : null;
}

function gameFromEvent(event: AnalyzeEvent, fallbackIndex: number): AnalyzedGame | null {
  if (event.index == null || event.clock_start == null || event.t_start == null) return null;
  return {
    index: event.index ?? fallbackIndex,
    t_start: event.t_start,
    clock_start: event.clock_start,
    t_end: event.t_end ?? null,
    clock_end: event.clock_end ?? null,
    open: Boolean(event.open),
    left: event.left_fighter ?? null,
    right: event.right_fighter ?? null,
    left_name: event.left_name ?? null,
    right_name: event.right_name ?? null,
    left_form: event.left_form ?? null,
    right_form: event.right_form ?? null,
    left_form_name: event.left_form_name ?? null,
    right_form_name: event.right_form_name ?? null,
    left_confidence: event.left_confidence ?? 0,
    right_confidence: event.right_confidence ?? 0,
    matchup: event.matchup || "Unknown vs Unknown",
  };
}

const LOCAL_GROUPS = ["Study VODs", "Analyze cache", "Uploads", "Clips"] as const;

export default function TestingPage() {
  const [url, setUrl] = useState("");
  const [jobId, setJobId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [cookiesOpen, setCookiesOpen] = useState(false);
  const [logs, setLogs] = useState<AnalyzeEvent[]>([]);
  const [now, setNow] = useState<AnalyzeEvent | null>(null);
  const [takes, setTakes] = useState<StockTake[]>([]);
  const [games, setGames] = useState<AnalyzedGame[]>([]);
  const [localFiles, setLocalFiles] = useState<LocalVideoFile[]>([]);
  const [localFilter, setLocalFilter] = useState("");
  const [localOpen, setLocalOpen] = useState(false);
  const [pickedKey, setPickedKey] = useState<string | null>(null);
  const [stages, setStages] = useState<Record<StageId, StageState>>(() =>
    Object.fromEntries(STAGES.map((row) => [row.id, "idle"])) as Record<StageId, StageState>,
  );
  const [downloadPct, setDownloadPct] = useState<number | null>(null);
  const [info, setInfo] = useState<{ title?: string; platform?: string; duration?: string }>({});
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [activeTake, setActiveTake] = useState<number | null>(null);
  const [activeGame, setActiveGame] = useState<number | null>(null);
  const [playhead, setPlayhead] = useState(0);
  const logRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const pendingRef = useRef<AnalyzeEvent[]>([]);
  const stopRef = useRef<(() => void) | null>(null);
  const jobRef = useRef<string | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => {
      const batch = pendingRef.current;
      if (!batch.length) return;
      pendingRef.current = [];
      setLogs((prev) => mergeLogs(prev, batch));
      const lastScan = [...batch].reverse().find((row) => row.type === "scan");
      if (lastScan) setNow(lastScan);
      setTakes((prev) => {
        const next = [...prev];
        for (const event of batch) {
          if (event.type !== "stock_take") continue;
          if (event.clock == null || event.side == null || event.from_count == null || event.to_count == null) {
            continue;
          }
          const row: StockTake = {
            index: event.index ?? next.length + 1,
            t: event.t ?? 0,
            clock: event.clock,
            side: event.side,
            from_count: event.from_count,
            to_count: event.to_count,
            source: event.source,
            confirmed: event.confirmed,
          };
          const existing = next.findIndex((item) => item.index === row.index);
          if (existing >= 0) {
            next[existing] = row;
          } else if (!next.some((item) => item.clock === row.clock && item.side === row.side && item.from_count === row.from_count)) {
            next.push(row);
          }
        }
        const done = batch.find((row) => row.type === "job_done" && row.takes);
        if (done?.takes?.length) return done.takes;
        return next;
      });
      setGames((prev) => {
        const next = [...prev];
        for (const event of batch) {
          if (!event.type.startsWith("game_")) continue;
          const row = gameFromEvent(event, next.length + 1);
          if (!row) continue;
          const existing = next.findIndex((item) => item.index === row.index);
          if (existing >= 0) next[existing] = row;
          else next.push(row);
        }
        const done = batch.find((row) => row.type === "job_done" && row.games);
        if (done?.games?.length) return done.games;
        return next;
      });
      setStages((prev) => {
        const next = { ...prev };
        for (const event of batch) {
          if (event.type === "progress") {
            next.download = "active";
            if (event.percent != null) setDownloadPct(event.percent);
          }
          if (event.stage && STAGES.some((row) => row.id === event.stage)) {
            const stage = event.stage as StageId;
            next[stage] = event.type === "segment_error" ? "error" : "active";
            const idx = STAGES.findIndex((row) => row.id === stage);
            for (let i = 0; i < idx; i += 1) next[STAGES[i]!.id] = "done";
          }
          if (event.type === "stock_take" || event.type.startsWith("game_")) next.scan = "active";
          if (event.type === "job_done" && !event.error) {
            for (const row of STAGES) next[row.id] = "done";
          }
          if (event.type === "segment_error" || (event.type === "job_done" && event.error)) {
            const current = STAGES.find((row) => next[row.id] === "active");
            if (current) next[current.id] = "error";
          }
          if (event.title) {
            setInfo({
              title: event.title,
              platform: event.platform,
              duration: event.duration_label,
            });
          }
          if (event.type === "video_ready" && event.video_url) {
            setVideoUrl(event.video_url);
          }
          if (event.type === "job_done" && !event.error) {
            const url = event.video_url || (jobRef.current ? `/api/vods/analyze/${jobRef.current}/video` : null);
            if (url) setVideoUrl(url);
          }
        }
        return next;
      });
    }, 80);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const node = logRef.current;
    if (!node) return;
    node.scrollTop = node.scrollHeight;
  }, [logs, now]);

  useEffect(() => {
    return () => stopRef.current?.();
  }, []);

  useEffect(() => {
    void fetchLocalVideos().then(setLocalFiles);
  }, []);

  function pushLocal(message: string, extra: Partial<AnalyzeEvent> = {}) {
    pendingRef.current.push({ type: "log", message, ...extra });
  }

  function seekTo(seconds: number, takeIndex?: number, gameIndex?: number) {
    const t = Math.max(0, seconds);
    if (takeIndex != null) setActiveTake(takeIndex);
    if (gameIndex != null) setActiveGame(gameIndex);
    const src = videoUrl ?? (jobRef.current ? `/api/vods/analyze/${jobRef.current}/video` : null);
    if (!src) {
      pushLocal("No local VOD to seek yet — wait until the download finishes.");
      return;
    }
    if (!videoUrl) setVideoUrl(src);
    pushLocal(`Seeking player to ${formatPlayhead(t)}.`);

    const apply = (el: HTMLVideoElement) => {
      el.currentTime = t;
      setPlayhead(t);
      void el.play();
    };

    const existing = videoRef.current;
    if (existing && existing.readyState >= 1) {
      apply(existing);
      return;
    }
    window.setTimeout(() => {
      const el = videoRef.current;
      if (!el) return;
      if (el.readyState >= 1) {
        apply(el);
        return;
      }
      el.addEventListener("loadedmetadata", () => apply(el), { once: true });
    }, 0);
  }

  async function beginAnalyze(source: AnalyzeSource, label: string) {
    if (busy) return;
    stopRef.current?.();
    stopRef.current = null;
    jobRef.current = null;
    setJobId(null);
    setBusy(true);
    setError("");
    setLogs([]);
    setNow(null);
    setTakes([]);
    setGames([]);
    setDownloadPct(null);
    setInfo({});
    setVideoUrl(null);
    setActiveTake(null);
    setActiveGame(null);
    setPlayhead(0);
    setStages(Object.fromEntries(STAGES.map((row) => [row.id, "idle"])) as Record<StageId, StageState>);
    pendingRef.current = [];
    pushLocal(`You submitted: ${label}`);
    pushLocal(
      "url" in source
        ? "POST /api/vods/analyze — this reuses parse_video_url + yt-dlp + ffmpeg from the VOD service."
        : `POST /api/vods/analyze with local ${source.kind} ${source.fileId} — skip yt-dlp, scan the file already on disk.`,
    );
    try {
      const started = await startStockAnalyze(source);
      setJobId(started.job_id);
      jobRef.current = started.job_id;
      pushLocal(
        started.reused
          ? `Joined in-flight job ${started.job_id} (same source already running). Replaying its log.`
          : `Job ${started.job_id} started. Opening SSE /api/vods/analyze/${started.job_id}/events`,
      );
      stopRef.current = watchStockAnalyze(started.job_id, (incoming) => {
        pendingRef.current.push(incoming);
        if (incoming.cookies_required) setCookiesOpen(true);
        if (incoming.type === "segment_error" || (incoming.type === "job_done" && incoming.error)) {
          setError(incoming.message || incoming.error || "Analyze failed");
          setBusy(false);
        }
        if (incoming.type === "job_done" && !incoming.error) {
          setBusy(false);
        }
      });
    } catch (err) {
      const cookies = Boolean(err && typeof err === "object" && "cookiesRequired" in err && err.cookiesRequired);
      const message = err instanceof Error ? err.message : "Analyze failed to start";
      setError(message);
      pushLocal(`Failed before a job started: ${message}`);
      if (cookies) setCookiesOpen(true);
      setBusy(false);
    }
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmed = url.trim();
    if (!trimmed) return;
    setPickedKey(null);
    await beginAnalyze({ url: trimmed }, trimmed);
  }

  async function onPickLocal(file: LocalVideoFile) {
    const title = fileLabel(file);
    setPickedKey(`${file.kind}:${file.id}`);
    setLocalOpen(false);
    await beginAnalyze({ kind: file.kind, fileId: file.id, title }, `${file.group}: ${title}`);
  }

  async function onStop() {
    const id = jobRef.current;
    if (!id) return;
    pushLocal("POST cancel — killing ffmpeg/yt-dlp for this job.");
    await cancelStockAnalyze(id);
  }

  const previewSeq = now?.preview_seq;
  const previewSrc =
    jobId && previewSeq != null ? `/api/vods/analyze/${jobId}/preview?v=${previewSeq}` : "";
  const query = localFilter.trim().toLowerCase();
  const visibleLocal = localFiles.filter((file) => {
    if (!query) return true;
    const hay = `${fileLabel(file)} ${file.name} ${file.group} ${file.id}`.toLowerCase();
    return hay.includes(query);
  });
  const pickedFile = pickedKey
    ? localFiles.find((file) => `${file.kind}:${file.id}` === pickedKey)
    : undefined;

  return (
    <div className="testing-desk">
      <header className="testing-desk__bar">
        <div className="testing-desk__brand">
          <h1>Testing</h1>
          <p>Stock takes, games, and characters</p>
        </div>
      </header>

      <div className="testing-desk__shell">
        <main className="testing-desk__main">
          <form className="testing-desk__prompt" onSubmit={onSubmit}>
            <label>
              <span>VOD URL</span>
              <input
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                placeholder="YouTube, Twitch, or X link"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                disabled={busy}
              />
            </label>
            <button type="submit" disabled={busy || !url.trim()}>
              {busy ? "Working…" : "Read stocks"}
            </button>
            {busy ? (
              <button type="button" className="testing-desk__stop" onClick={() => void onStop()}>
                Stop
              </button>
            ) : null}
          </form>

          <section className={`testing-desk__local${localOpen ? " is-open" : ""}`}>
            <div className="testing-desk__local-head">
              <button
                type="button"
                className="testing-desk__local-toggle"
                aria-expanded={localOpen}
                aria-controls="testing-local-menu"
                onClick={() => setLocalOpen((open) => !open)}
              >
                <h2>Local files</h2>
                {localFiles.length ? (
                  <span className="testing-desk__local-count">{localFiles.length}</span>
                ) : null}
                <span className="testing-desk__local-chevron" aria-hidden="true" />
              </button>
              {localOpen ? (
                <input
                  className="testing-desk__local-filter"
                  value={localFilter}
                  onChange={(event) => setLocalFilter(event.target.value)}
                  placeholder="Name or id"
                  aria-label="Filter local files"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                />
              ) : pickedFile ? (
                <p className="testing-desk__local-picked">{fileLabel(pickedFile)}</p>
              ) : null}
            </div>
            {localOpen ? (
              <div id="testing-local-menu" className="testing-desk__local-menu">
                {visibleLocal.length ? (
                  LOCAL_GROUPS.map((group) => {
                    const rows = visibleLocal.filter((file) => file.group === group);
                    if (!rows.length) return null;
                    return (
                      <details key={group} className="testing-desk__local-group" open>
                        <summary>
                          {group} · {rows.length}
                        </summary>
                        <ol>
                          {rows.map((file) => {
                            const key = `${file.kind}:${file.id}`;
                            return (
                              <li key={key}>
                                <button
                                  type="button"
                                  className={`testing-desk__local-pick${pickedKey === key ? " is-on" : ""}`}
                                  disabled={busy}
                                  onClick={() => void onPickLocal(file)}
                                >
                                  <strong>{fileLabel(file)}</strong>
                                  <span>
                                    {formatBytes(file.size)} · {file.name}
                                  </span>
                                </button>
                              </li>
                            );
                          })}
                        </ol>
                      </details>
                    );
                  })
                ) : (
                  <p className="testing-desk__hint">
                    {localFiles.length
                      ? "No local files match that filter."
                      : "No downloaded mp4/webm/mov files in data/vods, analyze cache, uploads, or clips."}
                  </p>
                )}
              </div>
            ) : null}
          </section>

          {error ? <p className="testing-desk__error">{error}</p> : null}
          {info.title ? (
            <p className="testing-desk__meta">
              {info.platform} · {info.title}
              {info.duration ? ` · ${info.duration}` : ""}
            </p>
          ) : null}

          <ol className="testing-desk__stages">
            {STAGES.map((stage) => (
              <li key={stage.id} data-state={stages[stage.id]}>
                <span className="testing-desk__mark" aria-hidden="true" />
                <span>
                  {stage.label}
                  {stage.id === "download" && downloadPct != null && stages.download === "active"
                    ? ` ${Math.round(downloadPct)}%`
                    : ""}
                </span>
              </li>
            ))}
          </ol>

          <div className="testing-desk__grid">
            <section className="testing-desk__now" aria-live="polite">
              <h2>Now</h2>
              {now ? (
                <>
                  <p className="testing-desk__now-line">
                    {now.clock ?? "—"} · {now.in_game ? "in-game HUD" : "not in-game"} · left{" "}
                    {now.left ?? "—"} / right {now.right ?? "—"}
                    {now.matchup ? ` · ${now.matchup}` : ""}
                    {now.overlay_visible
                      ? ` · center ${now.overlay_left}-${now.overlay_right}`
                      : " · no big center numbers"}
                  </p>
                  <p className="testing-desk__note">{now.left_note}</p>
                  <p className="testing-desk__note">{now.right_note}</p>
                  {now.overlay_note ? <p className="testing-desk__note">{now.overlay_note}</p> : null}
                  {previewSrc ? (
                    <img src={previewSrc} alt="Annotated HUD frame the scanner is looking at" />
                  ) : (
                    <p className="testing-desk__hint">HUD preview appears once ffmpeg emits a frame.</p>
                  )}
                </>
              ) : (
                <p className="testing-desk__hint">
                  Paste a 1v1 Ultimate VOD. The log will narrate parse → yt-dlp download → ffmpeg 2 fps
                  sample → left/right HUD blob counts. Games start when damage percents hold, and
                  characters come from the vanilla HUD stock icons. After a death, Ultimate also
                  flashes remaining stocks as large numbers in the center (2-2, 1-2, 3-1 — not only
                  3-2). On tournament VODs that banner is the death clock; vanilla HUD drops of 2+
                  stocks still count and merge when they agree. The local file plays on the right
                  once the download finishes — click a timestamp or game to seek.
                </p>
              )}
            </section>

            <div className="testing-desk__results">
            <section className="testing-desk__takes">
              <h2>Stock takes</h2>
              {takes.length ? (
                <ol>
                  {takes.map((take) => (
                    <li key={`${take.index}-${take.clock}-${take.side}`}>
                      <button
                        type="button"
                        className={
                          (activeTake === take.index ? "is-on" : "") +
                          (take.confirmed || take.source === "both" ? " is-confirmed" : "")
                        }
                        onClick={() => seekTo(take.t, take.index)}
                      >
                        <strong>{take.clock}</strong>
                        <span>
                          {take.side} {take.from_count}→{take.to_count}
                          {take.source === "both" || take.confirmed
                            ? " · HUD + center"
                            : take.source === "overlay"
                              ? " · center"
                              : " · HUD"}
                        </span>
                      </button>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="testing-desk__hint">Timestamps land here as soon as a drop holds. Click one to seek the player.</p>
              )}
            </section>

            <section className="testing-desk__games">
              <h2>Games</h2>
              {games.length ? (
                <ol>
                  {games.map((game) => {
                    const leftSrc = gameIconSrc(game.left, game.left_form);
                    const rightSrc = gameIconSrc(game.right, game.right_form);
                    return (
                    <li key={game.index}>
                      <button
                        type="button"
                        className={activeGame === game.index ? "is-on" : ""}
                        onClick={() => seekTo(game.t_start, undefined, game.index)}
                      >
                        <span className="testing-desk__cast">
                          {leftSrc ? (
                            <img src={leftSrc} alt="" />
                          ) : (
                            <span className="testing-desk__cast-empty" aria-hidden="true" />
                          )}
                          {rightSrc ? (
                            <img src={rightSrc} alt="" />
                          ) : (
                            <span className="testing-desk__cast-empty" aria-hidden="true" />
                          )}
                        </span>
                        <span className="testing-desk__game-meta">
                          <strong>
                            Game {game.index} · {game.matchup}
                          </strong>
                          <span>
                            {game.clock_start}
                            {game.clock_end ? ` – ${game.clock_end}` : " – in progress"}
                          </span>
                        </span>
                      </button>
                    </li>
                    );
                  })}
                </ol>
              ) : (
                <p className="testing-desk__hint">
                  Game start/end and the two HUD characters land here. Click a game to seek to its start.
                </p>
              )}
            </section>
            </div>
          </div>

          <section className="testing-desk__log-wrap">
            <h2>What is happening</h2>
            <div className="testing-desk__log" ref={logRef} aria-label="Analyzer log">
              {logs.length ? (
                logs.map((event, index) => {
                  const text = lineFor(event);
                  if (!text) return null;
                  const kind =
                    event.type === "stock_take"
                      ? "take"
                      : event.type.startsWith("game_")
                        ? "game"
                        : event.type === "scan"
                          ? "scan"
                          : event.type === "segment_error"
                            ? "error"
                            : "log";
                  return (
                    <p key={`${index}-${event.type}-${event.clock ?? event.clock_start ?? ""}`} data-kind={kind}>
                      {(event.type === "stock_take" || event.type.startsWith("game_")) &&
                      (event.t != null || event.t_start != null) ? (
                        <button
                          type="button"
                          onClick={() =>
                            seekTo(
                              (event.t ?? event.t_start) as number,
                              event.type === "stock_take" ? event.index : undefined,
                              event.type.startsWith("game_") ? event.index : undefined,
                            )
                          }
                        >
                          {text}
                        </button>
                      ) : (
                        text
                      )}
                    </p>
                  );
                })
              ) : (
                <p data-kind="log">Idle. Nothing has been sent to the VOD service yet.</p>
              )}
            </div>
          </section>
        </main>

        <aside className="testing-desk__viewer">
          <h2>VOD</h2>
          {videoUrl ? (
            <>
              <video
                ref={videoRef}
                key={videoUrl}
                src={videoUrl}
                controls
                playsInline
                preload="metadata"
                onTimeUpdate={(event) => setPlayhead(event.currentTarget.currentTime)}
                onSeeked={(event) => setPlayhead(event.currentTarget.currentTime)}
              />
              <p className="testing-desk__playhead">Playhead {formatPlayhead(playhead)}</p>
              <p className="testing-desk__hint">Click a stock take or game to jump the player to that timestamp.</p>
            </>
          ) : (
            <div className="testing-desk__viewer-empty">
              <p>The local copy appears here as soon as yt-dlp finishes — you can watch while the HUD scan runs.</p>
            </div>
          )}
        </aside>
      </div>

      {cookiesOpen ? (
        <YoutubeCookiesDialog
          onClose={() => setCookiesOpen(false)}
          onSaved={() => {
            setCookiesOpen(false);
            setError("Cookies saved. Submit the URL again.");
          }}
        />
      ) : null}
    </div>
  );
}
