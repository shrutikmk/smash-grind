import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { embedSrc, youtubeWatchEmbedSrc, type ParsedVideo } from "../lib/videoEmbed";
import {
  loadYoutubeApi,
  YT_ENDED,
  YT_PAUSED,
  YT_PLAYING,
  type YoutubePlayer,
} from "../lib/youtubePlayer";

export type VodEmbedHandle = {
  seekTo: (seconds: number) => void;
  getCurrentTime: () => number | null;
};

type Props = {
  title: string;
  parsed: ParsedVideo | null;
  embedUrl?: string;
  startSeconds: number;
  onPlaybackStart?: () => void;
  onTime?: (seconds: number, force?: boolean) => void;
};

export default forwardRef<VodEmbedHandle, Props>(function VodEmbedPlayer(
  { title, parsed, embedUrl, startSeconds, onPlaybackStart, onTime },
  ref,
) {
  const initialStart = Math.max(0, startSeconds);
  const youtubeId = parsed?.kind === "youtube" ? parsed.src : null;
  const [iframeStart, setIframeStart] = useState(initialStart);
  const [youtubeFailed, setYoutubeFailed] = useState(false);
  const hostRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<YoutubePlayer | null>(null);
  const startRef = useRef(initialStart);
  const onPlaybackStartRef = useRef(onPlaybackStart);
  const onTimeRef = useRef(onTime);
  onPlaybackStartRef.current = onPlaybackStart;
  onTimeRef.current = onTime;
  startRef.current = initialStart;

  useImperativeHandle(ref, () => ({
    seekTo(seconds: number) {
      const target = Math.max(0, seconds);
      const player = playerRef.current;
      if (player) {
        player.seekTo(target, true);
        player.playVideo();
        return;
      }
      setIframeStart(target);
    },
    getCurrentTime() {
      try {
        const time = playerRef.current?.getCurrentTime();
        return typeof time === "number" && Number.isFinite(time) ? time : null;
      } catch {
        return null;
      }
    },
  }));

  useEffect(() => {
    if (!youtubeId || youtubeFailed) return;
    const host = hostRef.current;
    if (!host) return;

    const mount = document.createElement("div");
    mount.style.width = "100%";
    mount.style.height = "100%";
    host.appendChild(mount);

    let cancelled = false;
    let player: YoutubePlayer | null = null;

    void loadYoutubeApi()
      .then(() => {
        if (cancelled || !window.YT?.Player) {
          if (!cancelled) setYoutubeFailed(true);
          return;
        }
        try {
          player = new window.YT.Player(mount, {
            width: "100%",
            height: "100%",
            videoId: youtubeId,
            host: "https://www.youtube.com",
            playerVars: {
              autoplay: 0,
              start: Math.floor(startRef.current),
              origin: window.location.origin,
              modestbranding: 1,
              rel: 0,
              playsinline: 1,
            },
            events: {
              onReady: () => {
                if (cancelled) return;
                const start = startRef.current;
                if (start > 0) player?.seekTo(start, true);
              },
              onStateChange: (event) => {
                if (cancelled) return;
                if (event.data === YT_PLAYING) onPlaybackStartRef.current?.();
                if (event.data === YT_PAUSED || event.data === YT_ENDED) {
                  try {
                    const time = player?.getCurrentTime();
                    if (typeof time === "number" && Number.isFinite(time)) {
                      onTimeRef.current?.(time, true);
                    }
                  } catch {
                    /* player may already be gone */
                  }
                }
              },
            },
          });
          playerRef.current = player;
        } catch {
          if (!cancelled) setYoutubeFailed(true);
        }
      })
      .catch(() => {
        if (!cancelled) setYoutubeFailed(true);
      });

    const tick = window.setInterval(() => {
      try {
        if (playerRef.current?.getPlayerState() !== YT_PLAYING) return;
        const time = playerRef.current.getCurrentTime();
        if (typeof time === "number" && Number.isFinite(time)) {
          onTimeRef.current?.(time, false);
        }
      } catch {
        /* ignore */
      }
    }, 5000);

    return () => {
      cancelled = true;
      window.clearInterval(tick);
      playerRef.current = null;
      try {
        player?.destroy();
      } catch {
        /* ignore */
      }
      mount.remove();
    };
  }, [youtubeFailed, youtubeId]);

  const src = youtubeId
    ? youtubeFailed
      ? youtubeWatchEmbedSrc(youtubeId, iframeStart)
      : null
    : parsed
      ? embedSrc(parsed.kind, parsed.src, window.location.hostname, iframeStart)
      : embedUrl;

  if (youtubeId && !youtubeFailed) {
    return (
      <div className="vod-embed">
        <div ref={hostRef} />
      </div>
    );
  }

  if (!src) return null;

  return (
    <iframe
      key={`${src}-${iframeStart}`}
      className="vod-embed"
      src={src}
      title={title}
      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
      allowFullScreen
    />
  );
});
