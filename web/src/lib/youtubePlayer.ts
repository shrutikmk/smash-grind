type YoutubePlayerVars = {
  autoplay?: 0 | 1;
  start?: number;
  origin?: string;
  modestbranding?: 0 | 1;
  rel?: 0 | 1;
  playsinline?: 0 | 1;
};

type YoutubePlayerOptions = {
  width?: string | number;
  height?: string | number;
  videoId: string;
  host?: string;
  playerVars?: YoutubePlayerVars;
  events?: {
    onReady?: () => void;
    onStateChange?: (event: { data: number }) => void;
  };
};

export type YoutubePlayer = {
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlayerState: () => number;
  playVideo: () => void;
  pauseVideo: () => void;
  destroy: () => void;
};

declare global {
  interface Window {
    YT?: {
      Player: new (el: HTMLElement | string, opts: YoutubePlayerOptions) => YoutubePlayer;
      PlayerState: {
        UNSTARTED: number;
        ENDED: number;
        PLAYING: number;
        PAUSED: number;
        BUFFERING: number;
        CUED: number;
      };
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

let pending: Promise<void> | null = null;

export const YT_PLAYING = 1;
export const YT_PAUSED = 2;
export const YT_ENDED = 0;

export function loadYoutubeApi(): Promise<void> {
  if (window.YT?.Player) return Promise.resolve();
  if (pending) return pending;

  pending = new Promise((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve();
    };
    if (document.querySelector('script[src="https://www.youtube.com/iframe_api"]')) return;
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.async = true;
    script.onerror = () => {
      pending = null;
      reject(new Error("Could not load YouTube player"));
    };
    document.head.appendChild(script);
  });

  return pending;
}
