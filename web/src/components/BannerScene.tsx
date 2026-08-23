import { useEffect, useRef } from "react";
import { pickFighterVisual, type Fighter } from "../data/fighters";
import type { MainSlug } from "../data/mains";
import { getMain } from "../data/mains";
import { SCENE_H, SCENE_W, paintScene } from "../lib/pixel/scene";
import "./BannerScene.css";

type Props = {
  main: MainSlug;
  fighter: Fighter;
};

export default function BannerScene({ main, fighter }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const mainName = getMain(main)?.name ?? main;

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;

    const fit = () => {
      const scale = Math.max(2, Math.floor(wrap.clientWidth / SCENE_W));
      canvas.style.width = `${SCENE_W * scale}px`;
      canvas.style.height = `${SCENE_H * scale}px`;
    };

    const observer = new ResizeObserver(fit);
    observer.observe(wrap);
    fit();
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    const image = ctx.createImageData(SCENE_W, SCENE_H);
    const pixels = new Uint32Array(image.data.buffer);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const visual = pickFighterVisual(fighter);
    let frame = 0;
    const started = performance.now();

    const draw = (now: number) => {
      paintScene(pixels, now - started, {
        mainSlug: main,
        fighterSlug: visual.slug,
        accent: visual.color,
        accentDeep: visual.colorDeep,
        reducedMotion: reduced,
      });
      ctx.putImageData(image, 0, 0);
      if (!reduced) frame = requestAnimationFrame(draw);
    };

    draw(started);
    return () => cancelAnimationFrame(frame);
  }, [main, fighter.slug, fighter.color, fighter.colorDeep]);

  return (
    <div
      ref={wrapRef}
      className="banner-scene"
      role="img"
      aria-label={`${mainName} and ${fighter.name} on a tiny pixel stage`}
    >
      <canvas ref={canvasRef} width={SCENE_W} height={SCENE_H} />
    </div>
  );
}
