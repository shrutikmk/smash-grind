import type { BoxxButtonId, ButtonBehavior, LivePadState, MacroFrame, StickOctant } from "./types";
import { EMPTY_PAD } from "./types";

const FRAME_MS = 1000 / 60;

const STICK_XY: Record<StickOctant, { x: number; y: number }> = {
  neutral: { x: 128, y: 128 },
  left: { x: 28, y: 128 },
  upLeft: { x: 28, y: 228 },
  up: { x: 128, y: 228 },
  upRight: { x: 228, y: 228 },
  right: { x: 228, y: 128 },
  downRight: { x: 228, y: 28 },
  down: { x: 128, y: 28 },
  downLeft: { x: 28, y: 28 },
};

function applyFrame(frame: MacroFrame, base: LivePadState): LivePadState {
  const next = { ...base };
  const xy = STICK_XY[frame.stick] ?? STICK_XY.neutral;
  next.stickX = xy.x;
  next.stickY = xy.y;
  for (const d of frame.digital) {
    if (d === "a") next.a = true;
    if (d === "b") next.b = true;
    if (d === "x") next.x = true;
    if (d === "y") next.y = true;
    if (d === "z") next.z = true;
    if (d === "l") next.l = true;
    if (d === "r") next.r = true;
    if (d === "start") next.start = true;
  }
  return next;
}

/** Preview a button's macro frames at 60 Hz. Returns a stop function. */
export function previewBehavior(
  behavior: ButtonBehavior | undefined,
  onFrame: (pad: LivePadState, phase: number) => void,
): () => void {
  if (!behavior || (behavior.kind !== "holdLoop" && behavior.kind !== "oneShot")) {
    onFrame(EMPTY_PAD, 0);
    return () => undefined;
  }
  const frames = behavior.frames ?? [];
  if (frames.length === 0) {
    onFrame(EMPTY_PAD, 0);
    return () => undefined;
  }

  let phase = 0;
  let alive = true;
  const tick = () => {
    if (!alive) return;
    onFrame(applyFrame(frames[phase]!, EMPTY_PAD), phase);
    phase = behavior.kind === "oneShot" ? Math.min(phase + 1, frames.length - 1) : (phase + 1) % frames.length;
    if (behavior.kind === "oneShot" && phase >= frames.length - 1) {
      // Hold last frame briefly then stop advancing.
    }
  };
  tick();
  const id = window.setInterval(tick, FRAME_MS);
  return () => {
    alive = false;
    window.clearInterval(id);
  };
}

/** Map live GC pad state onto which B0XX face buttons should light. */
export function litButtonsFromPad(pad: LivePadState): Set<BoxxButtonId> {
  const lit = new Set<BoxxButtonId>();
  if (pad.a) lit.add("a");
  if (pad.b) lit.add("b");
  if (pad.x) lit.add("x");
  if (pad.y) lit.add("y");
  if (pad.z) lit.add("z");
  if (pad.l || pad.triggerL > 40) lit.add("l");
  if (pad.r || pad.triggerR > 40) lit.add("r");
  if (pad.start) lit.add("start");
  if (pad.dpadLeft) lit.add("left");
  if (pad.dpadRight) lit.add("right");
  if (pad.dpadDown) lit.add("down");
  if (pad.dpadUp) lit.add("up");

  const sx = pad.stickX - 128;
  const sy = pad.stickY - 128;
  const mag = Math.hypot(sx, sy);
  if (mag > 40) {
    const angle = Math.atan2(sy, sx); // -PI..PI, x right, y up (GC Y is often up=high)
    // GC stick: 228 = up in our firmware; adapter Y also increases upward.
    const deg = (angle * 180) / Math.PI;
    // octants roughly
    if (deg >= -22.5 && deg < 22.5) lit.add("right");
    else if (deg >= 22.5 && deg < 67.5) {
      lit.add("up");
      lit.add("right");
    } else if (deg >= 67.5 && deg < 112.5) lit.add("up");
    else if (deg >= 112.5 && deg < 157.5) {
      lit.add("up");
      lit.add("left");
    } else if (deg >= 157.5 || deg < -157.5) lit.add("left");
    else if (deg >= -157.5 && deg < -112.5) {
      lit.add("down");
      lit.add("left");
    } else if (deg >= -112.5 && deg < -67.5) lit.add("down");
    else if (deg >= -67.5 && deg < -22.5) {
      lit.add("down");
      lit.add("right");
    }
  }

  const cx = pad.cStickX - 128;
  const cy = pad.cStickY - 128;
  if (Math.hypot(cx, cy) > 40) {
    if (Math.abs(cx) >= Math.abs(cy)) {
      if (cx > 0) lit.add("cRight");
      else lit.add("cLeft");
    } else {
      if (cy > 0) lit.add("cUp");
      else lit.add("cDown");
    }
  }

  return lit;
}
