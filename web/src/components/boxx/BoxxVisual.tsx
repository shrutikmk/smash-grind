import type { BoxxButtonId } from "../../lib/boxx/types";
import { BUTTON_LABELS } from "../../lib/boxx/types";
import "./BoxxVisual.css";

type Pt = { id: BoxxButtonId; cx: number; cy: number; r?: number; hideLabel?: boolean };

const VIEW_W = 800;
const VIEW_H = 380;
const DEFAULT_R = 18;

/** Analog-stick HUD (left-hand directions produce the GC stick). */
const MOVE = { cx: 190, cy: 132 };
/** C-stick HUD, centered on the A / C-stick cluster. */
const C_STICK = { cx: 528, cy: 268 };

/**
 * Official B0XX default layout (R2–R4), using the same relative placement as
 * the B0XX input viewer: left-hand arc + MX/MY, Start in the center gap,
 * right-hand 2×4 (R Y LS MS / B X Z Up), A nested in the C-stick cluster
 * with C-Down under C-Left.
 */
const LAYOUT: Pt[] = [
  { id: "l", cx: 71, cy: 158 },
  { id: "left", cx: 127, cy: 127 },
  { id: "down", cx: 191, cy: 120 },
  { id: "right", cx: 251, cy: 141 },
  { id: "mx", cx: 258, cy: 269 },
  { id: "my", cx: 312, cy: 300 },
  { id: "start", cx: 400, cy: 148, r: 13, hideLabel: true },
  { id: "r", cx: 542, cy: 81 },
  { id: "y", cx: 602, cy: 60 },
  { id: "ls", cx: 663, cy: 67 },
  { id: "ms", cx: 720, cy: 91 },
  { id: "b", cx: 542, cy: 141 },
  { id: "x", cx: 602, cy: 120 },
  { id: "z", cx: 663, cy: 127 },
  { id: "up", cx: 722, cy: 152 },
  { id: "cUp", cx: 529, cy: 215 },
  { id: "cLeft", cx: 481, cy: 249 },
  { id: "cRight", cx: 578, cy: 249 },
  { id: "a", cx: 528, cy: 283 },
  { id: "cDown", cx: 481, cy: 317 },
];

type Props = {
  selected?: BoxxButtonId | null;
  lit?: Set<BoxxButtonId> | BoxxButtonId[];
  modified?: Set<BoxxButtonId> | BoxxButtonId[];
  stick?: { x: number; y: number } | null;
  cStick?: { x: number; y: number } | null;
  onSelect?: (id: BoxxButtonId) => void;
  /** Crop to the shell so the drawing meets its container edges. */
  flush?: boolean;
};

function asSet(v?: Set<BoxxButtonId> | BoxxButtonId[]): Set<BoxxButtonId> {
  if (!v) return new Set();
  return v instanceof Set ? v : new Set(v);
}

export default function BoxxVisual({
  selected,
  lit,
  modified,
  stick,
  cStick,
  onSelect,
  flush = false,
}: Props) {
  const litSet = asSet(lit);
  const modSet = asSet(modified);

  const stickDot =
    stick != null
      ? {
          cx: MOVE.cx + ((stick.x - 128) / 100) * 36,
          cy: MOVE.cy - ((stick.y - 128) / 100) * 36,
        }
      : null;
  const cDot =
    cStick != null
      ? {
          cx: C_STICK.cx + ((cStick.x - 128) / 100) * 28,
          cy: C_STICK.cy - ((cStick.y - 128) / 100) * 28,
        }
      : null;

  return (
    <svg
      className={["boxx-visual", flush ? "boxx-visual--flush" : "", onSelect ? "" : "boxx-visual--static"]
        .filter(Boolean)
        .join(" ")}
      viewBox={flush ? "15 15 770 350" : `0 0 ${VIEW_W} ${VIEW_H}`}
      role="img"
      aria-label="B0XX default layout"
    >
      <rect className="boxx-visual__shell" x="16" y="16" width="768" height="348" rx="14" />
      <text className="boxx-visual__brand" x="48" y="344" textAnchor="start">
        B0XX
      </text>
      <text className="boxx-visual__start-caption" x="400" y="126" textAnchor="middle">
        Start
      </text>

      <circle className="boxx-visual__zone" cx={MOVE.cx} cy={MOVE.cy} r="56" />
      <circle className="boxx-visual__zone" cx={C_STICK.cx} cy={C_STICK.cy} r="58" />

      {LAYOUT.map((btn) => {
        const r = btn.r ?? DEFAULT_R;
        const isSel = selected === btn.id;
        const isLit = litSet.has(btn.id);
        const isMod = modSet.has(btn.id);
        const cls = [
          "boxx-visual__btn",
          isSel ? "boxx-visual__btn--selected" : "",
          isLit ? "boxx-visual__btn--lit" : "",
          isMod ? "boxx-visual__btn--mod" : "",
        ]
          .filter(Boolean)
          .join(" ");
        return (
          <g
            key={btn.id}
            className={cls}
            transform={`translate(${btn.cx} ${btn.cy})`}
            onClick={() => onSelect?.(btn.id)}
            role={onSelect ? "button" : undefined}
            tabIndex={onSelect ? 0 : undefined}
            onKeyDown={(e) => {
              if (!onSelect) return;
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onSelect(btn.id);
              }
            }}
          >
            <title>{BUTTON_LABELS[btn.id]}</title>
            <circle r={r} />
            {btn.hideLabel ? null : (
              <text y="4" textAnchor="middle">
                {BUTTON_LABELS[btn.id]}
              </text>
            )}
          </g>
        );
      })}

      {stickDot ? <circle className="boxx-visual__stick" cx={stickDot.cx} cy={stickDot.cy} r="6" /> : null}
      {cDot ? <circle className="boxx-visual__cstick" cx={cDot.cx} cy={cDot.cy} r="5" /> : null}
    </svg>
  );
}
