import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { fighterHeadSrc, getFighter } from "../data/fighters";
import { MAINS, getMain, isMainSlug, notesVodPath, storeId, type MainSlug } from "../data/mains";
import {
  fetchTournamentSets,
  formatSetDate,
  type TournamentSet,
} from "../lib/stats";
import {
  formatPlacement,
  formatTournamentDate,
  type StartggTournament,
} from "../lib/startgg";
import {
  createLinkedVod,
  emptyTimestamp,
  formatTimestamp,
  listVodsForSet,
  subscribeVodsChanged,
  upsertVod,
  type QueuedVod,
  type VodTimestamp,
} from "../lib/vods";
import { fetchVodInfo, type VodInfo } from "../lib/vodsApi";
import FighterPicker, { toggleSlug } from "./FighterPicker";
import YoutubeCookiesDialog from "./YoutubeCookiesDialog";
import "./TournamentPortal.css";

type VideoDraft = {
  url: string;
  timestamps: VodTimestamp[];
  info: VodInfo | null;
  loading: boolean;
  error: string;
  cookiesRequired: boolean;
};

type FoundWindow = {
  start: number;
  end: number;
  url: string;
  tags: string[];
  characters: string[];
  round: string;
};

type SetDraft = {
  meSlugs: MainSlug[];
  oppSlugs: string[];
  videos: VideoDraft[];
  suggestions: FoundWindow[];
};

type FoundSet = {
  setId: string;
  url: string;
  startSeconds: number | null;
  endSeconds: number | null;
  source: string;
  queue: boolean;
  note: string;
  suggestions?: FoundWindow[];
};

type FoundPlan = {
  type?: string;
  message?: string;
  sharedUrl?: string;
  streamLabel?: string;
  sets: FoundSet[];
  warnings?: string[];
};

type SavedDraft = {
  sharedUrl: string;
  sets: Record<
    string,
    {
      meSlug?: string;
      meSlugs?: string[];
      oppSlug?: string;
      oppSlugs?: string[];
      videos: { url: string; timestamps: VodTimestamp[] }[];
      suggestions?: FoundWindow[];
    }
  >;
};

function draftKey(tournament: StartggTournament): string {
  return `smash-grind.tourney-portal.${tournament.id || tournament.slug}`;
}

function emptyVideo(url = ""): VideoDraft {
  return {
    url,
    timestamps: [emptyTimestamp()],
    info: null,
    loading: false,
    error: "",
    cookiesRequired: false,
  };
}

function filledStamps(rows: VodTimestamp[]): VodTimestamp[] {
  return rows.filter((row) => row.start.trim() || row.end.trim() || row.label.trim());
}

function readSaved(tournament: StartggTournament): SavedDraft | null {
  try {
    const raw = localStorage.getItem(draftKey(tournament));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedDraft;
    if (!parsed || typeof parsed !== "object") return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeSaved(tournament: StartggTournament, sharedUrl: string, drafts: Record<string, SetDraft>): void {
  const sets: SavedDraft["sets"] = {};
  for (const [id, draft] of Object.entries(drafts)) {
    sets[id] = {
      meSlugs: draft.meSlugs,
      oppSlugs: draft.oppSlugs,
      videos: draft.videos.map((video) => ({
        url: video.url,
        timestamps: video.timestamps,
      })),
      suggestions: draft.suggestions,
    };
  }
  localStorage.setItem(draftKey(tournament), JSON.stringify({ sharedUrl, sets }));
}

function readMains(raw: unknown): MainSlug[] {
  const list = Array.isArray(raw) ? raw : typeof raw === "string" && raw ? [raw] : [];
  const out: MainSlug[] = [];
  for (const item of list) {
    if (isMainSlug(String(item)) && !out.includes(item as MainSlug)) out.push(item as MainSlug);
  }
  return out;
}

function readStringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    const text = String(item || "").trim();
    if (text && !out.includes(text)) out.push(text);
  }
  return out.slice(0, 4);
}

function readSuggestions(raw: unknown): FoundWindow[] {
  if (!Array.isArray(raw)) return [];
  const out: FoundWindow[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as Partial<FoundWindow>;
    const start = Number(row.start);
    const end = Number(row.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    out.push({
      start,
      end,
      url: String(row.url || ""),
      tags: readStringList(row.tags),
      characters: readStringList(row.characters),
      round: String(row.round || "").trim(),
    });
  }
  return out.slice(0, 24);
}

function readOppSlugs(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : typeof raw === "string" && raw ? [raw] : [];
  const out: string[] = [];
  for (const item of list) {
    const fighter = getFighter(String(item || ""));
    if (fighter && !out.includes(fighter.slug)) out.push(fighter.slug);
  }
  return out;
}

function defaultMeSlugs(match: TournamentSet): MainSlug[] {
  const slug = match.meCharacter?.slug || "";
  return isMainSlug(slug) ? [slug] : [];
}

function defaultOppSlugs(match: TournamentSet): string[] {
  const slug = match.oppCharacter?.slug || "";
  const fighter = getFighter(slug);
  return fighter ? [fighter.slug] : [];
}

function setTitle(
  tournamentName: string,
  match: TournamentSet,
  characterName: string,
  index: number,
  total: number,
  meName?: string,
): string {
  const opp = match.opponent?.name || match.oppCharacter?.name || "opponent";
  const round = match.round || "Set";
  const meBit = meName ? `${meName} ` : "";
  const charBit = characterName && characterName !== opp ? ` (${characterName})` : "";
  const base = `${tournamentName} — ${round} ${meBit}vs ${opp}${charBit}`;
  return total > 1 ? `${base} · ${index + 1}` : base;
}

function scoreLabel(match: TournamentSet): string {
  if (match.games) return `${match.games.me}–${match.games.opp}`;
  return match.meWon ? "W" : "L";
}

function matchupNeedsVideo(draft: SetDraft, queued: QueuedVod[], url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed || !draft.meSlugs.length || !draft.oppSlugs.length) return false;
  return draft.meSlugs.some((me) =>
    draft.oppSlugs.some(
      (opp) => !queued.some((item) => item.vod.url === trimmed && item.main === me && item.fighterSlug === opp),
    ),
  );
}

function Head({ slug, name }: { slug?: string; name?: string }) {
  const [broken, setBroken] = useState(false);
  if (!slug || broken) {
    return (
      <span className="tp-head tp-head--empty" aria-hidden="true">
        {(name || "?").slice(0, 2)}
      </span>
    );
  }
  return <img className="tp-head" src={fighterHeadSrc(slug)} alt="" width={32} height={32} onError={() => setBroken(true)} />;
}

function TournamentIcon({ src }: { src: string | null }) {
  const [broken, setBroken] = useState(false);
  if (!src || broken) {
    return <span className="tourney-portal__icon tourney-portal__icon--empty" aria-hidden="true" />;
  }
  return (
    <img
      className="tourney-portal__icon"
      src={src}
      alt=""
      width={48}
      height={48}
      onError={() => setBroken(true)}
    />
  );
}

export default function TournamentPortal({
  tournament,
  onClose,
}: {
  tournament: StartggTournament;
  onClose: () => void;
}) {
  const saved = useRef(readSaved(tournament));
  const [matches, setMatches] = useState<TournamentSet[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingText, setLoadingText] = useState("Fetching sets from start.gg…");
  const [error, setError] = useState("");
  const [sharedUrl, setSharedUrl] = useState(saved.current?.sharedUrl || "");
  const [drafts, setDrafts] = useState<Record<string, SetDraft>>({});
  const [openId, setOpenId] = useState<string | null>(null);
  const [queued, setQueued] = useState<Record<string, QueuedVod[]>>({});
  const [flash, setFlash] = useState<Record<string, string>>({});
  const [cookiesOpen, setCookiesOpen] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);
  const [finding, setFinding] = useState(false);
  const [findStatus, setFindStatus] = useState("");
  const [findNotes, setFindNotes] = useState<string[]>([]);
  const findAbort = useRef<AbortController | null>(null);

  const href = tournament.url || (tournament.slug ? `https://www.start.gg/${tournament.slug}` : "");
  const date = formatTournamentDate(tournament.startAt) || formatSetDate(tournament.startAt);
  const place = tournament.placements[0];

  function refreshQueued(ids?: string[]) {
    const keys = ids ?? Object.keys(drafts);
    setQueued((current) => {
      const next = { ...current };
      for (const id of keys) next[id] = listVodsForSet(id);
      return next;
    });
  }

  useEffect(() => {
    return subscribeVodsChanged(() => {
      setQueued((current) => {
        const next = { ...current };
        for (const id of Object.keys(next)) next[id] = listVodsForSet(id);
        return next;
      });
    });
  }, []);

  function applyPayload(nextMatches: TournamentSet[]) {
    setMatches(nextMatches);
    const stored = saved.current;
    const nextDrafts: Record<string, SetDraft> = {};
    for (const match of nextMatches) {
      const prior = stored?.sets[match.id];
      const savedMains = readMains(prior?.meSlugs ?? prior?.meSlug);
      const savedOpps = readOppSlugs(prior?.oppSlugs ?? prior?.oppSlug);
      nextDrafts[match.id] = {
        meSlugs: savedMains.length ? savedMains : defaultMeSlugs(match),
        oppSlugs: savedOpps.length ? savedOpps : defaultOppSlugs(match),
        videos:
          prior?.videos?.length
            ? prior.videos.map((video) => ({
                ...emptyVideo(video.url),
                timestamps: video.timestamps?.length ? video.timestamps : [emptyTimestamp()],
              }))
            : [emptyVideo(stored?.sharedUrl || "")],
        suggestions: readSuggestions(prior?.suggestions),
      };
    }
    setDrafts(nextDrafts);
    const queuedMap: Record<string, QueuedVod[]> = {};
    for (const match of nextMatches) queuedMap[match.id] = listVodsForSet(match.id);
    setQueued(queuedMap);
    const firstOpen =
      nextMatches.find((match) => (queuedMap[match.id] || []).length === 0)?.id ?? nextMatches[0]?.id ?? null;
    setOpenId(firstOpen);
  }

  function loadSets(refresh = false) {
    setLoading(true);
    setError("");
    setLoadingText(refresh ? "Refreshing sets from start.gg…" : "Fetching sets from start.gg…");
    return fetchTournamentSets({ id: tournament.id, slug: tournament.slug, refresh })
      .then((payload) => {
        applyPayload(payload.matches);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "Could not load sets");
      })
      .finally(() => {
        setLoading(false);
      });
  }

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    setLoadingText("Fetching sets from start.gg…");
    fetchTournamentSets({ id: tournament.id, slug: tournament.slug })
      .then((payload) => {
        if (!cancelled) applyPayload(payload.matches);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load sets");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tournament.id, tournament.slug]);

  useEffect(() => {
    if (!Object.keys(drafts).length) return;
    writeSaved(tournament, sharedUrl, drafts);
  }, [drafts, sharedUrl, tournament]);

  useEffect(() => {
    return () => findAbort.current?.abort();
  }, []);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (document.querySelector(".tp-fighter__menu")) return;
      onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const events = useMemo(() => {
    const names = [...new Set(matches.map((row) => row.eventName).filter(Boolean))];
    return names.length > 1 ? names : [];
  }, [matches]);

  const readyCount = useMemo(() => {
    return matches.filter((match) => {
      const draft = drafts[match.id];
      if (!draft || !draft.meSlugs.length || !draft.oppSlugs.length) return false;
      return draft.videos.some((video) => matchupNeedsVideo(draft, queued[match.id] || [], video.url));
    }).length;
  }, [matches, drafts, queued]);

  function patchSet(setId: string, patch: Partial<SetDraft> | ((current: SetDraft) => SetDraft)) {
    setDrafts((current) => {
      const prev = current[setId] || { meSlugs: [], oppSlugs: [], videos: [emptyVideo()], suggestions: [] };
      const next = typeof patch === "function" ? patch(prev) : { ...prev, ...patch };
      return { ...current, [setId]: next };
    });
  }

  function applyShared(nextUrl: string) {
    const previous = sharedUrl;
    setSharedUrl(nextUrl);
    setDrafts((current) => {
      const next: Record<string, SetDraft> = {};
      for (const [id, draft] of Object.entries(current)) {
        const videos = draft.videos.map((video, index) => {
          if (index !== 0) return video;
          const currentUrl = video.url.trim();
          if (!currentUrl || currentUrl === previous.trim()) {
            return { ...video, url: nextUrl, info: null, error: "", cookiesRequired: false };
          }
          return video;
        });
        next[id] = { ...draft, videos };
      }
      return next;
    });
  }

  async function loadInfo(setId: string, index: number, raw: string) {
    const trimmed = raw.trim();
    if (!trimmed) {
      patchSet(setId, (draft) => ({
        ...draft,
        videos: draft.videos.map((video, i) =>
          i === index ? { ...video, info: null, loading: false, error: "", cookiesRequired: false } : video,
        ),
      }));
      return;
    }
    patchSet(setId, (draft) => ({
      ...draft,
      videos: draft.videos.map((video, i) =>
        i === index ? { ...video, loading: true, error: "", cookiesRequired: false } : video,
      ),
    }));
    try {
      const info = await fetchVodInfo(trimmed);
      patchSet(setId, (draft) => ({
        ...draft,
        videos: draft.videos.map((video, i) => {
          if (i !== index) return video;
          const stamps =
            info.start_seconds > 0 && !video.timestamps.some((row) => row.start.trim() || row.end.trim())
              ? [{ start: formatTimestamp(info.start_seconds), end: "", label: "" }]
              : video.timestamps;
          return { ...video, info, loading: false, error: "", timestamps: stamps };
        }),
      }));
    } catch (err) {
      const cookiesRequired = Boolean(err && typeof err === "object" && "cookiesRequired" in err && err.cookiesRequired);
      patchSet(setId, (draft) => ({
        ...draft,
        videos: draft.videos.map((video, i) =>
          i === index
            ? {
                ...video,
                info: null,
                loading: false,
                error: err instanceof Error ? err.message : "Could not load video",
                cookiesRequired,
              }
            : video,
        ),
      }));
    }
  }

  function stampQueued(draft: SetDraft, existing: QueuedVod[], replace = false): number {
    let filled = 0;
    for (const video of draft.videos) {
      const url = video.url.trim();
      const stamps = filledStamps(video.timestamps);
      if (!url || !stamps.length) continue;
      for (const item of existing) {
        if (item.vod.url !== url) continue;
        if (!replace && (item.vod.timestamps || []).some((stamp) => stamp.start || stamp.end)) continue;
        const next = { ...item.vod, timestamps: stamps };
        upsertVod(storeId(item.main, item.fighterSlug), next);
        item.vod = next;
        filled += 1;
      }
    }
    return filled;
  }

  function queueMatch(match: TournamentSet, draftOverride?: SetDraft): number {
    const draft = draftOverride || drafts[match.id];
    if (!draft) return 0;
    const existing = listVodsForSet(match.id);
    const filled = stampQueued(draft, existing);
    if (!draft.meSlugs.length || !draft.oppSlugs.length) {
      if (filled) refreshQueued([match.id]);
      return 0;
    }
    const videos = draft.videos.filter((video) => video.url.trim());
    let created = 0;
    for (const me of draft.meSlugs) {
      for (const opp of draft.oppSlugs) {
        if (!isMainSlug(me) || !getFighter(opp)) continue;
        const characterName = getFighter(opp)?.name || opp;
        const meName = draft.meSlugs.length > 1 ? getMain(me)?.name : undefined;
        videos.forEach((video, index) => {
          const url = video.url.trim();
          const stamps = filledStamps(video.timestamps);
          const prior = existing.find(
            (item) => item.vod.url === url && item.main === me && item.fighterSlug === opp,
          );
          if (prior) return;
          const vod = createLinkedVod(storeId(me, opp), {
            title: setTitle(tournament.name, match, characterName, index, videos.length, meName),
            url,
            platform: video.info?.platform,
            thumbnail: video.info?.thumbnail,
            durationLabel: video.info?.duration_label,
            embedUrl: video.info?.embed_url,
            timestamps: stamps,
            setId: match.id,
            tournamentId: tournament.id,
            tournamentName: tournament.name,
            meSlugs: draft.meSlugs,
            oppSlugs: draft.oppSlugs,
          });
          existing.push({ main: me, fighterSlug: opp, vod });
          created += 1;
        });
      }
    }
    if (created || filled) refreshQueued([match.id]);
    if (created) {
      setFlash((current) => ({
        ...current,
        [match.id]: created === 1 ? "Queued 1 review card" : `Queued ${created} review cards`,
      }));
    }
    return created;
  }

  function pinWindow(match: TournamentSet, pick: FoundWindow) {
    const start = formatTimestamp(pick.start);
    const end = formatTimestamp(pick.end);
    const prev = drafts[match.id] || { meSlugs: [], oppSlugs: [], videos: [emptyVideo()], suggestions: [] };
    const videos = (prev.videos.length ? prev.videos : [emptyVideo()]).map((video, index) => {
      if (index !== 0) return video;
      const stamps = video.timestamps.length ? video.timestamps.map((stamp) => ({ ...stamp })) : [emptyTimestamp()];
      stamps[0] = { ...stamps[0], start, end };
      return { ...video, url: video.url.trim() || pick.url || sharedUrl, timestamps: stamps };
    });
    const next = { ...prev, videos };
    setDrafts((current) => ({ ...current, [match.id]: { ...(current[match.id] || prev), videos } }));
    const filled = stampQueued(next, listVodsForSet(match.id), true);
    if (filled) refreshQueued([match.id]);
    setFlash((current) => ({ ...current, [match.id]: `Pinned ${start}–${end}` }));
  }

  function applyFound(plan: FoundPlan) {
    const byId = new Map(plan.sets.map((row) => [row.setId, row]));
    const previous = sharedUrl.trim();
    const nextShared = (plan.sharedUrl || "").trim();
    const nextDrafts: Record<string, SetDraft> = {};
    for (const [id, draft] of Object.entries(drafts)) {
      const row = byId.get(id);
      const videos = draft.videos.map((video, index) => {
        if (index !== 0) return video;
        const currentUrl = video.url.trim();
        const target = (row?.url || "").trim() || (nextShared && (!currentUrl || currentUrl === previous) ? nextShared : "");
        if (!target) return video;
        if (currentUrl && currentUrl !== previous && currentUrl !== nextShared && currentUrl !== target) return video;
        const userFilled = video.timestamps.some((stamp) => stamp.start.trim() || stamp.end.trim());
        const stamps =
          userFilled || row?.startSeconds == null
            ? video.timestamps
            : [
                {
                  start: formatTimestamp(row.startSeconds),
                  end: row.endSeconds != null ? formatTimestamp(row.endSeconds) : "",
                  label: "",
                },
              ];
        return { ...video, url: target, timestamps: stamps, info: null, error: "", cookiesRequired: false };
      });
      nextDrafts[id] = {
        ...draft,
        videos,
        suggestions: row?.queue ? [] : readSuggestions(row?.suggestions ?? draft.suggestions),
      };
    }
    setDrafts(nextDrafts);
    if (nextShared) setSharedUrl(nextShared);

    let created = 0;
    let waiting = 0;
    for (const match of matches) {
      const row = byId.get(match.id);
      if (!row?.queue) continue;
      const draft = nextDrafts[match.id];
      if (!draft) continue;
      const added = queueMatch(match, draft);
      if (added) created += added;
      else if (!draft.meSlugs.length || !draft.oppSlugs.length) waiting += 1;
    }
    const located = plan.sets.filter((row) => row.queue).length;
    const pin = plan.sets.filter((row) => !row.queue && (row.suggestions || []).length).length;
    const review = plan.sets.filter((row) => !row.queue).length - pin;
    const parts: string[] = [];
    if (created) parts.push(`Queued ${created} review card${created === 1 ? "" : "s"}`);
    else if (located) parts.push(`Found ${located} set${located === 1 ? "" : "s"}`);
    if (plan.streamLabel && (created || located)) parts.push(`from ${plan.streamLabel}`);
    if (waiting) parts.push(`${waiting} still need a character before they can queue`);
    if (pin) parts.push(`${pin} left to pin — open the set and choose its window`);
    if (review) parts.push(`${review} still need a closer look`);
    const notes = [...new Set((plan.warnings || []).map((warning) => warning.trim()).filter(Boolean))];
    setFindNotes(notes.slice(0, 4));
    setFindStatus(parts.join(" · ") || "No stream was linked on this bracket.");
    if (created) {
      setFlash((current) => ({
        ...current,
        _all: `Queued ${created} review card${created === 1 ? "" : "s"}`,
      }));
    }
  }

  async function findVods() {
    findAbort.current?.abort();
    const controller = new AbortController();
    findAbort.current = controller;
    setFinding(true);
    setFindNotes([]);
    setFindStatus("Reading the bracket on start.gg…");
    try {
      const res = await fetch("/api/bracket-vods", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: tournament.id,
          slug: tournament.slug,
          scan: true,
          videoUrl: sharedUrl.trim(),
        }),
        signal: controller.signal,
      });
      if (!res.ok) {
        let message = `Lookup failed (${res.status})`;
        try {
          const body = (await res.json()) as { error?: string };
          if (body.error) message = body.error;
        } catch {
          // The body was not JSON.
        }
        throw new Error(message);
      }
      if (!res.body) throw new Error("Lookup failed");
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let plan: FoundPlan | null = null;
      const take = (line: string) => {
        if (!line.trim()) return;
        const event = JSON.parse(line) as FoundPlan;
        if (event.type === "status" && event.message) setFindStatus(event.message);
        if (event.type === "error") throw new Error(event.message || "Lookup failed");
        if (event.type === "done") plan = event;
      };
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";
        for (const line of lines) take(line);
      }
      if (buffer.trim()) take(buffer);
      if (!plan) throw new Error("The lookup ended without a result");
      applyFound(plan);
    } catch (err) {
      if (controller.signal.aborted) return;
      setFindStatus(err instanceof Error ? err.message : "Could not find VODs");
    } finally {
      if (findAbort.current === controller) setFinding(false);
    }
  }

  function queueReady() {
    setBatchBusy(true);
    let total = 0;
    for (const match of matches) total += queueMatch(match);
    setBatchBusy(false);
    if (total) {
      setFlash((current) => ({ ...current, _all: `Queued ${total} review card${total === 1 ? "" : "s"}` }));
    }
  }

  const wins = matches.filter((row) => row.meWon).length;
  const losses = matches.length - wins;

  return createPortal(
    <div className="tourney-portal" role="dialog" aria-modal="true" aria-labelledby="tourney-portal-title">
      <button type="button" className="tourney-portal__backdrop" aria-label="Close tournament portal" onClick={onClose} />
      <div className="tourney-portal__panel">
        <header className="tourney-portal__head">
          <TournamentIcon src={tournament.imageUrl} />
          <div>
            <h2 id="tourney-portal-title">{tournament.name}</h2>
            <div className="tourney-portal__meta">
              {date ? <span>{date}</span> : null}
              {place ? <span className="tourney-portal__place">{formatPlacement(place)}</span> : null}
              {matches.length ? (
                <span className="tourney-portal__tally">
                  {matches.length} set{matches.length === 1 ? "" : "s"}
                  {wins || losses ? ` · ${wins}–${losses}` : ""}
                </span>
              ) : null}
            </div>
          </div>
          <div className="tourney-portal__head-tools">
            <button
              type="button"
              className="tourney-portal__ext"
              disabled={loading}
              onClick={() => void loadSets(true)}
            >
              Refresh
            </button>
            {href ? (
              <a className="tourney-portal__ext" href={href} target="_blank" rel="noreferrer">
                start.gg
              </a>
            ) : null}
            <button type="button" className="tourney-portal__close" onClick={onClose}>
              Close
            </button>
          </div>
        </header>

        <div className="tourney-portal__share">
          <label>
            <span>Shared stream URL</span>
            <input
              type="url"
              value={sharedUrl}
              placeholder="Paste a YouTube / Twitch VOD that covers the whole event"
              onChange={(event) => applyShared(event.target.value)}
            />
          </label>
          <p>Used on any set that does not already have its own link. Then add timestamps per set.</p>
          <div className="tourney-portal__find">
            <div className="tourney-portal__find-row">
              <button
                type="button"
                disabled={loading || finding || matches.length === 0}
                onClick={() => void findVods()}
              >
                {finding ? "Finding VODs…" : "Find my VODs"}
              </button>
              {findStatus ? <p>{findStatus}</p> : null}
            </div>
            {findNotes.length ? (
              <ul className="tourney-portal__find-notes">
                {findNotes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            ) : null}
          </div>
        </div>

        <div className="tourney-portal__body">
          {loading ? <p className="tourney-portal__status">{loadingText}</p> : null}
          {error ? <p className="tourney-portal__status tourney-portal__error">{error}</p> : null}
          {!loading && !error && matches.length === 0 ? (
            <div className="tourney-portal__empty">
              <p>
                No Ultimate singles sets found for this event. If the bracket just finished, try fetching again from
                start.gg.
              </p>
              <button type="button" onClick={() => void loadSets(true)} disabled={loading}>
                Fetch from start.gg
              </button>
            </div>
          ) : null}

          {events.length
            ? events.map((eventName) => (
                <section key={eventName}>
                  <h3 className="tourney-portal__event">{eventName}</h3>
                  {matches
                    .filter((match) => match.eventName === eventName)
                    .map((match) => (
                      <SetCard
                        key={match.id}
                        match={match}
                        draft={drafts[match.id]}
                        queued={queued[match.id] || []}
                        open={openId === match.id}
                        flash={flash[match.id]}
                        onToggle={() => setOpenId((current) => (current === match.id ? null : match.id))}
                        onPatch={(patch) => patchSet(match.id, patch)}
                        onLoadInfo={(index, url) => void loadInfo(match.id, index, url)}
                        onQueue={() => queueMatch(match)}
                        onPin={(pick) => pinWindow(match, pick)}
                        onCookies={() => setCookiesOpen(true)}
                      />
                    ))}
                </section>
              ))
            : matches.map((match) => (
                <SetCard
                  key={match.id}
                  match={match}
                  draft={drafts[match.id]}
                  queued={queued[match.id] || []}
                  open={openId === match.id}
                  flash={flash[match.id]}
                  onToggle={() => setOpenId((current) => (current === match.id ? null : match.id))}
                  onPatch={(patch) => patchSet(match.id, patch)}
                  onLoadInfo={(index, url) => void loadInfo(match.id, index, url)}
                  onQueue={() => queueMatch(match)}
                  onPin={(pick) => pinWindow(match, pick)}
                  onCookies={() => setCookiesOpen(true)}
                />
              ))}
        </div>

        {matches.length ? (
          <footer className="tourney-portal__foot">
            <p>
              {flash._all
                ? flash._all
                : readyCount
                  ? `${readyCount} set${readyCount === 1 ? "" : "s"} ready to queue`
                  : "Pick characters and add a link to queue review cards"}
            </p>
            <button type="button" className="is-primary" disabled={!readyCount || batchBusy} onClick={queueReady}>
              Queue ready sets
            </button>
          </footer>
        ) : null}
      </div>
      {cookiesOpen ? (
        <YoutubeCookiesDialog
          onClose={() => setCookiesOpen(false)}
          onSaved={() => {
            setCookiesOpen(false);
            for (const [setId, draft] of Object.entries(drafts)) {
              draft.videos.forEach((video, index) => {
                if (video.cookiesRequired && video.url.trim()) void loadInfo(setId, index, video.url);
              });
            }
          }}
        />
      ) : null}
    </div>,
    document.body,
  );
}

function SetCard({
  match,
  draft,
  queued,
  open,
  flash,
  onToggle,
  onPatch,
  onLoadInfo,
  onQueue,
  onPin,
  onCookies,
}: {
  match: TournamentSet;
  draft?: SetDraft;
  queued: QueuedVod[];
  open: boolean;
  flash?: string;
  onToggle: () => void;
  onPatch: (patch: Partial<SetDraft> | ((current: SetDraft) => SetDraft)) => void;
  onLoadInfo: (index: number, url: string) => void;
  onQueue: () => void;
  onPin: (pick: FoundWindow) => void;
  onCookies: () => void;
}) {
  const meLabel = "tp-me-" + match.id;
  const oppLabel = "tp-opp-" + match.id;
  const [showWindows, setShowWindows] = useState(false);
  const pendingVideos = (draft?.videos || []).filter((video) =>
    draft ? matchupNeedsVideo(draft, queued, video.url) : false,
  );
  const canQueue = Boolean(draft && draft.meSlugs.length && draft.oppSlugs.length && pendingVideos.length);
  const oppName = match.opponent?.name || "Opponent";
  const suggestions = draft?.suggestions || [];
  const firstStamp = draft?.videos[0]?.timestamps[0];
  const pinnedStart = firstStamp?.start.trim() || "";
  const pinnedEnd = firstStamp?.end.trim() || "";
  const needsPin = suggestions.length > 0 && (!pinnedStart || !pinnedEnd);
  const visibleWindows = showWindows || suggestions.length <= 4 ? suggestions : suggestions.slice(0, 4);

  return (
    <article className={`tp-set ${match.meWon ? "tp-set--win" : "tp-set--loss"}${queued.length ? " tp-set--queued" : ""}`}>
      <button type="button" className="tp-set__top" onClick={onToggle} aria-expanded={open}>
        <div className="tp-set__who">
          <p className="tp-set__round">{match.round || "Set"}</p>
          <p className="tp-set__opp">
            <span>vs {oppName}</span>
            {draft?.oppSlugs.length ? (
              <span className="tp-set__opp-heads">
                {draft.oppSlugs.map((slug) => (
                  <Head key={slug} slug={slug} name={getFighter(slug)?.name} />
                ))}
              </span>
            ) : null}
          </p>
        </div>
        <div className="tp-set__result">
          <span className="tp-set__wl">{match.meWon ? "Win" : "Loss"}</span>
          <span className="tp-set__score">{scoreLabel(match)}</span>
          {queued.length ? (
            <span className="tp-set__queued-mark">
              {queued.length} in queue
            </span>
          ) : null}
          {needsPin ? <span className="tp-set__pin-mark">Pin a window</span> : null}
        </div>
      </button>

      {open && draft ? (
        <div className="tp-set__body">
          <div className="tp-set__chars">
            <div>
              <span className="tourney-portal__field-label" id={meLabel}>
                Your characters
              </span>
              <div className="tp-mains" role="group" aria-labelledby={meLabel}>
                {MAINS.map((main) => (
                  <button
                    key={main.slug}
                    type="button"
                    className={draft.meSlugs.includes(main.slug) ? "is-on" : ""}
                    onClick={() => onPatch({ meSlugs: toggleSlug(draft.meSlugs, main.slug) })}
                  >
                    <Head slug={main.slug} name={main.name} />
                    {main.name}
                  </button>
                ))}
              </div>
            </div>
            <span className="tp-set__vs" aria-hidden="true">
              VS
            </span>
            <div>
              <span className="tourney-portal__field-label" id={oppLabel}>
                Opponent characters
              </span>
              <FighterPicker
                values={draft.oppSlugs}
                onChange={(oppSlugs) => onPatch({ oppSlugs })}
                labelledBy={oppLabel}
              />
            </div>
          </div>

          {draft.videos.map((video, index) => (
            <div key={index} className="tp-video">
              <div className="tp-video__bar">
                <p>Video {draft.videos.length > 1 ? index + 1 : ""}</p>
                {draft.videos.length > 1 ? (
                  <button
                    type="button"
                    aria-label="Remove video"
                    onClick={() => onPatch({ videos: draft.videos.filter((_, i) => i !== index) })}
                  >
                    ×
                  </button>
                ) : (
                  <span />
                )}
              </div>
              <input
                className="tp-set__url"
                type="url"
                value={video.url}
                placeholder="https://youtube.com/watch?v=… or twitch.tv/videos/…"
                onChange={(event) =>
                  onPatch({
                    videos: draft.videos.map((row, i) =>
                      i === index ? { ...row, url: event.target.value, error: "", cookiesRequired: false } : row,
                    ),
                  })
                }
                onBlur={() => {
                  if (video.url.trim()) onLoadInfo(index, video.url);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    if (video.url.trim()) onLoadInfo(index, video.url);
                  }
                }}
              />
              {video.loading ? <p className="tp-video__hint">Fetching title and duration…</p> : null}
              {video.info ? (
                <p className="tp-video__hint is-ok">
                  {video.info.platform} · {video.info.duration_label}
                  {video.url.trim() && !matchupNeedsVideo(draft, queued, video.url) ? " · already queued" : ""}
                </p>
              ) : null}
              {video.error ? <p className="tp-video__hint is-error">{video.error}</p> : null}
              {video.cookiesRequired ? (
                <p className="tourney-portal__cookies">
                  <button type="button" onClick={onCookies}>
                    YouTube login
                  </button>
                </p>
              ) : null}

              {index === 0 && suggestions.length ? (
                <div className="tp-pins">
                  <p>Windows from this recording</p>
                  <ul>
                    {visibleWindows.map((pick) => {
                      const start = formatTimestamp(pick.start);
                      const end = formatTimestamp(pick.end);
                      const pinned = pinnedStart === start && pinnedEnd === end;
                      const names = [...pick.tags, ...pick.characters].filter(Boolean);
                      const detail = [names.join(" · "), pick.round].filter(Boolean).join(" — ");
                      return (
                        <li key={`${pick.start}-${pick.end}-${pick.round}`}>
                          <button
                            type="button"
                            className={pinned ? "is-on" : ""}
                            aria-pressed={pinned}
                            onClick={() => onPin(pick)}
                          >
                            <span>{pinned ? "Pinned" : "Pin"}</span>
                            <span className="tp-pin__when">
                              <span className="tp-pin__time">
                                {start}–{end}
                              </span>
                              {detail ? <span className="tp-pin__detail">{detail}</span> : null}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  {suggestions.length > 4 ? (
                    <button type="button" className="tp-pins__more" onClick={() => setShowWindows((current) => !current)}>
                      {showWindows ? "Show fewer windows" : `Show the other ${suggestions.length - 4} windows`}
                    </button>
                  ) : null}
                </div>
              ) : null}

              {video.timestamps.map((row, stampIndex) => (
                <div key={stampIndex} className="tp-stamp">
                  <input
                    type="text"
                    value={row.label}
                    placeholder={`Clip ${stampIndex + 1}`}
                    onChange={(event) =>
                      onPatch({
                        videos: draft.videos.map((item, i) =>
                          i === index
                            ? {
                                ...item,
                                timestamps: item.timestamps.map((stamp, s) =>
                                  s === stampIndex ? { ...stamp, label: event.target.value } : stamp,
                                ),
                              }
                            : item,
                        ),
                      })
                    }
                  />
                  <input
                    type="text"
                    value={row.start}
                    placeholder="Start"
                    onChange={(event) =>
                      onPatch({
                        videos: draft.videos.map((item, i) =>
                          i === index
                            ? {
                                ...item,
                                timestamps: item.timestamps.map((stamp, s) =>
                                  s === stampIndex ? { ...stamp, start: event.target.value } : stamp,
                                ),
                              }
                            : item,
                        ),
                      })
                    }
                  />
                  <input
                    type="text"
                    value={row.end}
                    placeholder="End"
                    onChange={(event) =>
                      onPatch({
                        videos: draft.videos.map((item, i) =>
                          i === index
                            ? {
                                ...item,
                                timestamps: item.timestamps.map((stamp, s) =>
                                  s === stampIndex ? { ...stamp, end: event.target.value } : stamp,
                                ),
                              }
                            : item,
                        ),
                      })
                    }
                  />
                  {video.timestamps.length > 1 ? (
                    <button
                      type="button"
                      aria-label="Remove timestamp"
                      onClick={() =>
                        onPatch({
                          videos: draft.videos.map((item, i) =>
                            i === index
                              ? { ...item, timestamps: item.timestamps.filter((_, s) => s !== stampIndex) }
                              : item,
                          ),
                        })
                      }
                    >
                      ×
                    </button>
                  ) : (
                    <span />
                  )}
                </div>
              ))}
              <button
                type="button"
                className="tp-stamp__add"
                onClick={() =>
                  onPatch({
                    videos: draft.videos.map((item, i) =>
                      i === index ? { ...item, timestamps: [...item.timestamps, emptyTimestamp()] } : item,
                    ),
                  })
                }
              >
                + Timestamp
              </button>
            </div>
          ))}

          <button
            type="button"
            className="tp-video__add"
            onClick={() => onPatch({ videos: [...draft.videos, emptyVideo()] })}
          >
            + Another video
          </button>

          {queued.length ? (
            <ul className="tp-set__links">
              {queued.map((item) => (
                <li key={item.vod.id}>
                  <Link to={notesVodPath(item.main, item.fighterSlug, item.vod.id)}>{item.vod.title}</Link>
                </li>
              ))}
            </ul>
          ) : null}

          <div className="tp-set__actions">
            <button type="button" className="tp-set__queue" disabled={!canQueue} onClick={onQueue}>
              {queued.length && !pendingVideos.length ? "Already queued" : "Queue review"}
            </button>
            {flash ? <span className="tp-set__flash">{flash}</span> : null}
          </div>
        </div>
      ) : null}
    </article>
  );
}
