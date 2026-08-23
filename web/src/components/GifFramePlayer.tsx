import { useEffect, useRef, useState } from "react";
import { decompressFrames, parseGIF, type ParsedFrame } from "gifuct-js";
import "./GifFramePlayer.css";

type Props = {
  src: string;
  alt: string;
  caption?: string | null;
};

type LoadedGif = {
  width: number;
  height: number;
  delays: number[];
  frames: ImageData[];
};

function isGifUrl(src: string): boolean {
  return /\.gif(?:$|[?#])/i.test(src);
}

function delayMs(frame: ParsedFrame): number {
  // GIF delay 0 is treated as 10cs by most players.
  return Math.max(frame.delay || 100, 20);
}

function compositeFrames(parsed: ParsedFrame[], width: number, height: number): ImageData[] {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return [];

  const patch = document.createElement("canvas");
  const patchCtx = patch.getContext("2d");
  if (!patchCtx) return [];

  const out: ImageData[] = [];
  let restore: ImageData | null = null;

  for (const frame of parsed) {
    if (frame.disposalType === 3) {
      restore = ctx.getImageData(0, 0, width, height);
    }

    const { left, top, width: w, height: h } = frame.dims;
    patch.width = w;
    patch.height = h;
    patchCtx.putImageData(new ImageData(new Uint8ClampedArray(frame.patch), w, h), 0, 0);
    ctx.drawImage(patch, left, top);
    out.push(ctx.getImageData(0, 0, width, height));

    if (frame.disposalType === 2) {
      ctx.clearRect(left, top, w, h);
    } else if (frame.disposalType === 3 && restore) {
      ctx.putImageData(restore, 0, 0);
    }
  }

  return out;
}

export default function GifFramePlayer({ src, alt, caption }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [gif, setGif] = useState<LoadedGif | null>(null);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [failed, setFailed] = useState(!isGifUrl(src));

  useEffect(() => {
    if (!isGifUrl(src)) {
      setGif(null);
      setFailed(true);
      return;
    }

    let cancelled = false;
    setGif(null);
    setIndex(0);
    setPlaying(true);
    setFailed(false);

    fetch(src)
      .then((res) => {
        if (!res.ok) throw new Error(`gif ${res.status}`);
        return res.arrayBuffer();
      })
      .then((buffer) => {
        const parsed = parseGIF(buffer);
        const raw = decompressFrames(parsed, true);
        if (cancelled) return;
        if (raw.length === 0) {
          setFailed(true);
          return;
        }
        const width = parsed.lsd.width;
        const height = parsed.lsd.height;
        setGif({
          width,
          height,
          delays: raw.map(delayMs),
          frames: compositeFrames(raw, width, height),
        });
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });

    return () => {
      cancelled = true;
    };
  }, [src]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const frame = gif?.frames[index];
    if (!canvas || !gif || !frame) return;
    canvas.width = gif.width;
    canvas.height = gif.height;
    canvas.getContext("2d")?.putImageData(frame, 0, 0);
  }, [gif, index]);

  useEffect(() => {
    if (!gif || !playing || gif.frames.length < 2) return;
    const id = window.setTimeout(() => {
      setIndex((current) => (current + 1) % gif.frames.length);
    }, gif.delays[index] ?? 100);
    return () => window.clearTimeout(id);
  }, [gif, playing, index]);

  function step(delta: number) {
    if (!gif || gif.frames.length < 2) return;
    setPlaying(false);
    setIndex((current) => (current + delta + gif.frames.length) % gif.frames.length);
  }

  if (failed) {
    return (
      <figure className="gif-player">
        <img src={src} alt={alt} />
        {caption ? <figcaption>{caption}</figcaption> : null}
      </figure>
    );
  }

  const total = gif?.frames.length ?? 0;
  const canStep = total > 1;

  return (
    <figure className="gif-player">
      {gif ? (
        <canvas
          ref={canvasRef}
          className="gif-player__canvas"
          role="img"
          aria-label={alt}
          onClick={() => canStep && setPlaying((on) => !on)}
        />
      ) : (
        <img src={src} alt={alt} />
      )}
      {canStep ? (
        <div className="gif-player__bar">
          <button type="button" onClick={() => step(-1)}>
            Back
          </button>
          <span className="gif-player__count">
            {index + 1} / {total}
          </span>
          <button type="button" onClick={() => step(1)}>
            Forward
          </button>
        </div>
      ) : null}
      {caption ? <figcaption>{caption}</figcaption> : null}
    </figure>
  );
}
