import { useEffect, useState } from "react";
import { Outlet, useNavigate, useOutletContext } from "react-router-dom";
import MatchupVods from "../components/MatchupVods";
import VodCharacterEditor from "../components/VodCharacterEditor";
import VodDialog from "../components/VodDialog";
import YoutubeCookiesDialog from "../components/YoutubeCookiesDialog";
import { getMain, notesVodPath, type MainSlug } from "../data/mains";
import type { CatalogVod } from "../lib/catalog";
import { libraryHasYoutube } from "../lib/catalog";
import { useFighterVods } from "../lib/useFighterVods";
import { formatTimestamp, newVodId, upsertVod, type Vod, type VodTimestamp } from "../lib/vods";
import type { CharacterOutlet, VodsOutlet } from "./characterOutlet";
import "./VodsPanel.css";

export default function VodsPanel() {
  const base = useOutletContext<CharacterOutlet>();
  const vodsState = useFighterVods(base.storeId);
  return (
    <>
      <Outlet context={{ ...base, ...vodsState } satisfies VodsOutlet} />
      {vodsState.cookiesOpen ? (
        <YoutubeCookiesDialog
          onClose={() => vodsState.setCookiesOpen(false)}
          onSaved={() => vodsState.retryErroredDownloads()}
        />
      ) : null}
    </>
  );
}

export function VodsQueue() {
  const { fighter, main, storeId, vods, persist, reload, ensureLocal, toggleDone, removeVideo, removeCard, syncCharacters, setCookiesOpen } =
    useOutletContext<VodsOutlet>();
  const navigate = useNavigate();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogMode, setDialogMode] = useState<"link" | "upload">("link");
  const [pendingDelete, setPendingDelete] = useState<Vod | null>(null);

  function openDialog(mode: "link" | "upload" = "link") {
    setDialogMode(mode);
    setDialogOpen(true);
  }

  useEffect(() => {
    reload();
  }, [reload]);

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
    const vod = makeVod(draft);
    persist(upsertVod(storeId, vod));
    setDialogOpen(false);
    if (vod.origin === "link") void ensureLocal(vod);
    navigate(notesVodPath(main, fighter.slug, vod.id));
  }

  function onAddCatalog(item: CatalogVod) {
    if (libraryHasYoutube(vods.flatMap((vod) => [vod.url, vod.embedUrl]), item.id)) return;
    const vod = makeVod({
      title: item.title,
      origin: "link",
      url: item.url,
      platform: item.platform,
      thumbnail: item.thumbnail,
      embedUrl: item.embedUrl,
      timestamps: [],
    });
    persist(upsertVod(storeId, vod));
    void ensureLocal(vod);
  }

  return (
    <div className="hub__body">
      <section className="vods">
        <header className="vods__head">
          <div>
            <p className="vods__kicker">Film study</p>
            <h2>VODs — {fighter.name}</h2>
            {vods.length > 0 ? (
              <p className="vods__count">
                {vods.length} review{vods.length === 1 ? "" : "s"}
              </p>
            ) : null}
          </div>
          {vods.length > 0 ? (
            <button type="button" className="vods__add" onClick={() => openDialog("link")}>
              Add VOD
            </button>
          ) : null}
        </header>

        {vods.length === 0 ? (
          <div className="vods__empty">
            <span className="vods__empty-mark" aria-hidden="true">
              ▶
            </span>
            <h3>No VODs yet</h3>
            <p>
              Add a match to review for {fighter.name}. Paste a YouTube, Twitch, or X link, upload a file, or grab one
              from the {getMain(main)?.name ?? main} vs {fighter.name} list below.
            </p>
            <div className="vods__empty-actions">
              <button type="button" className="vods__empty-primary" onClick={() => openDialog("link")}>
                Paste a link
              </button>
              <button type="button" onClick={() => openDialog("upload")}>
                Upload a file
              </button>
            </div>
          </div>
        ) : (
          <ul className="vods__grid">
            {vods.map((vod) => (
              <li key={vod.id}>
                <VodCard
                  vod={vod}
                  main={main}
                  fighterSlug={fighter.slug}
                  onOpen={() => navigate(notesVodPath(main, fighter.slug, vod.id))}
                  onCharacters={(meSlugs, oppSlugs) => syncCharacters(vod, meSlugs, oppSlugs)}
                  onToggleDone={() => void toggleDone(vod)}
                  onDeleteVideo={() => void removeVideo(vod)}
                  onDeleteCard={() => setPendingDelete(vod)}
                  onRetry={() => void ensureLocal({ ...vod, downloadStatus: "idle" })}
                  onCookies={() => setCookiesOpen(true)}
                />
              </li>
            ))}
          </ul>
        )}
      </section>

      <MatchupVods
        main={main}
        vsSlug={fighter.slug}
        vsName={fighter.name}
        library={vods}
        onAdd={onAddCatalog}
      />

      <VodDialog
        open={dialogOpen}
        initialMode={dialogMode}
        onClose={() => setDialogOpen(false)}
        onCreate={onCreate}
      />
      {pendingDelete ? (
        <DeleteCardPrompt
          title={pendingDelete.title}
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => {
            const vod = pendingDelete;
            setPendingDelete(null);
            void removeCard(vod);
          }}
        />
      ) : null}
    </div>
  );
}

function makeVod(draft: {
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
}): Vod {
  return {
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
}

function VodCard({
  vod,
  main,
  fighterSlug,
  onOpen,
  onCharacters,
  onToggleDone,
  onDeleteVideo,
  onDeleteCard,
  onRetry,
  onCookies,
}: {
  vod: Vod;
  main: MainSlug;
  fighterSlug: string;
  onOpen: () => void;
  onCharacters: (meSlugs: MainSlug[], oppSlugs: string[]) => void;
  onToggleDone: () => void;
  onDeleteVideo: () => void;
  onDeleteCard: () => void;
  onRetry: () => void;
  onCookies: () => void;
}) {
  const source = vod.origin === "upload" ? "Upload" : vod.platform || "Link";
  return (
    <article className={`vod-card${vod.done ? " is-done" : ""}${vod.fileRemoved ? " is-archived" : ""}`}>
      <button type="button" className="vod-card__hit" onClick={onOpen}>
        <div className="vod-card__thumb">
          {vod.thumbnail ? <img src={vod.thumbnail} alt="" /> : <span aria-hidden="true">▶</span>}
          {vod.fileRemoved ? <em>Notes kept</em> : vod.done ? <em>Done</em> : null}
        </div>
        <div className="vod-card__body">
          <h3>{vod.title}</h3>
          <p>
            {source}
            {vod.durationLabel ? ` · ${vod.durationLabel}` : ""}
            {vod.resumeSeconds && !vod.fileRemoved ? ` · Resume ${formatTimestamp(vod.resumeSeconds)}` : ""}
            {(vod.timestamps ?? []).length > 0
              ? ` · ${vod.timestamps.length} stamp${vod.timestamps.length === 1 ? "" : "s"}`
              : ""}
          </p>
          <StatusLine vod={vod} />
        </div>
      </button>
      <div
        className="vod-card__chars"
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        <VodCharacterEditor vod={vod} main={main} fighterSlug={fighterSlug} onChange={onCharacters} />
      </div>
      <div className="vod-card__tools">
        <label className="vod-card__done">
          <input type="checkbox" checked={vod.done} onChange={onToggleDone} />
          Done
        </label>
        <div className="vod-card__actions">
          {vod.downloadStatus === "error" && !vod.fileRemoved ? (
            <>
              <button type="button" onClick={onRetry}>
                Retry
              </button>
              <button type="button" onClick={onCookies}>
                Cookies
              </button>
            </>
          ) : null}
          {vod.fileRemoved ? null : (
            <button type="button" onClick={onDeleteVideo}>
              Delete video
            </button>
          )}
          <button type="button" className="vod-card__danger" onClick={onDeleteCard}>
            Delete
          </button>
        </div>
      </div>
    </article>
  );
}

function StatusLine({ vod }: { vod: Vod }) {
  if (vod.fileRemoved) {
    return <span className="vod-card__status">Video removed — notes and clips kept</span>;
  }
  if (vod.origin === "upload") {
    return <span className="vod-card__status">{vod.done ? "Done · kept on disk" : "Local file"}</span>;
  }
  if (vod.downloadStatus === "downloading") {
    return (
      <span className="vod-card__status">
        Watching via link · saving {Math.round(vod.downloadPercent)}%
      </span>
    );
  }
  if (vod.downloadStatus === "error") {
    return <span className="vod-card__status is-error">Watch via link · {vod.downloadError || "download failed"}</span>;
  }
  if (vod.downloadStatus === "ready") {
    return <span className="vod-card__status">{vod.done ? "Done · saved locally" : "Saved locally"}</span>;
  }
  return <span className="vod-card__status">{vod.done ? "Done" : "Queued"}</span>;
}

function DeleteCardPrompt({
  title,
  onCancel,
  onConfirm,
}: {
  title: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="video-dialog" role="presentation" onMouseDown={onCancel}>
      <div
        className="video-dialog__panel"
        role="dialog"
        aria-labelledby="vod-delete-card-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <h2 id="vod-delete-card-title">Are you sure?</h2>
        <p>
          This removes the whole review for <strong>{title}</strong> — the card, notes, clips, and any leftover video.
        </p>
        <div className="video-dialog__actions">
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="video-dialog__primary" onClick={onConfirm}>
            Delete card
          </button>
        </div>
      </div>
    </div>
  );
}
