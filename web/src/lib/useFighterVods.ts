import { useCallback, useEffect, useRef, useState } from "react";
import { deleteMedia, mediaIdsInHtml, mediaReferencedOutside } from "./media";
import { clearVodNote, getVodNote } from "./notes";
import {
  listVods,
  removeVod,
  saveVods,
  spanRange,
  type Vod,
} from "./vods";
import { deleteVodFile, startVodDownload, vodFileStatus, watchVodDownload } from "./vodsApi";

async function deleteMainVideo(vod: Vod): Promise<void> {
  if (vod.origin === "link") {
    await deleteVodFile(vod.id);
    return;
  }
  if (vod.mediaId) {
    await deleteMedia(vod.mediaId);
  }
}

async function deleteNoteMedia(storeId: string, vodId: string): Promise<void> {
  const ids = mediaIdsInHtml(getVodNote(storeId, vodId));
  const vodNoteKey = `smash-grind.notes.${storeId}.vod.${vodId}`;
  await Promise.all(
    ids.map((id) => {
      if (mediaReferencedOutside(id, [vodNoteKey])) return Promise.resolve();
      return deleteMedia(id).catch(() => undefined);
    }),
  );
}

export function useFighterVods(storeId: string) {
  const [vods, setVods] = useState<Vod[]>(() => listVods(storeId));
  const [cookiesOpen, setCookiesOpen] = useState(false);
  const ensuring = useRef(new Set<string>());

  const reload = useCallback(() => {
    setVods(listVods(storeId));
  }, [storeId]);

  useEffect(() => {
    reload();
    ensuring.current.clear();
  }, [storeId, reload]);

  const persist = useCallback(
    (next: Vod[]) => {
      setVods(next);
      saveVods(storeId, next);
    },
    [storeId],
  );

  const patch = useCallback(
    (id: string, update: Partial<Vod> | ((current: Vod) => Partial<Vod>)) => {
      setVods((current) => {
        const next = current.map((vod) => {
          if (vod.id !== id) return vod;
          const extra = typeof update === "function" ? update(vod) : update;
          return { ...vod, ...extra };
        });
        saveVods(storeId, next);
        return next;
      });
    },
    [storeId],
  );

  const ensureLocal = useCallback(
    async (vod: Vod) => {
      if (vod.origin !== "link" || vod.done || vod.fileRemoved || !vod.url) return;
      if (ensuring.current.has(vod.id)) return;
      ensuring.current.add(vod.id);
      try {
        const status = await vodFileStatus(vod.id);
        if (status.exists) {
          if (vod.downloadStatus !== "ready") {
            patch(vod.id, { downloadStatus: "ready", downloadPercent: 100, downloadText: "Saved locally", downloadError: undefined });
          }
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
      if (vod.origin === "link" && !vod.done && !vod.fileRemoved && vod.downloadStatus !== "downloading" && vod.downloadStatus !== "error") {
        void ensureLocal(vod);
      }
    }
  }, [vods, ensureLocal]);

  const toggleDone = useCallback(
    async (vod: Vod) => {
      const nextDone = !vod.done;
      if (vod.origin === "link" && !vod.fileRemoved) {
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
        void ensureLocal({ ...vod, done: false, downloadStatus: "idle" });
        return;
      }
      patch(vod.id, { done: nextDone });
    },
    [ensureLocal, patch],
  );

  const removeVideo = useCallback(
    async (vod: Vod) => {
      if (vod.fileRemoved) return;
      ensuring.current.delete(vod.id);
      try {
        await deleteMainVideo(vod);
      } catch {
        /* card still archives notes even if the file is already gone */
      }
      patch(vod.id, {
        fileRemoved: true,
        mediaId: undefined,
        mediaUrl: undefined,
        downloadStatus: "idle",
        downloadPercent: 0,
        downloadText: "Video removed",
        downloadError: undefined,
      });
    },
    [patch],
  );

  const removeCard = useCallback(
    async (vod: Vod) => {
      ensuring.current.delete(vod.id);
      try {
        await deleteMainVideo(vod);
      } catch {
        /* ignore */
      }
      await deleteNoteMedia(storeId, vod.id);
      persist(removeVod(storeId, vod.id));
      clearVodNote(storeId, vod.id);
    },
    [persist, storeId],
  );

  const retryErroredDownloads = useCallback(() => {
    for (const vod of listVods(storeId)) {
      if (vod.origin === "link" && !vod.done && !vod.fileRemoved && vod.downloadStatus === "error") {
        void ensureLocal({ ...vod, downloadStatus: "idle" });
      }
    }
  }, [ensureLocal, storeId]);

  return {
    vods,
    persist,
    patch,
    reload,
    ensureLocal,
    retryErroredDownloads,
    toggleDone,
    removeVideo,
    removeCard,
    cookiesOpen,
    setCookiesOpen,
  };
}

export type FighterVods = ReturnType<typeof useFighterVods>;
