/** Shared types for the B0XX firmware studio. */

export const BOXX_BUTTONS = [
  "l",
  "left",
  "down",
  "right",
  "up",
  "mx",
  "my",
  "start",
  "a",
  "b",
  "x",
  "y",
  "z",
  "r",
  "cLeft",
  "cUp",
  "cRight",
  "cDown",
  "ls",
  "ms",
] as const;

export type BoxxButtonId = (typeof BOXX_BUTTONS)[number];

export const STICK_OPTIONS = [
  "neutral",
  "left",
  "upLeft",
  "up",
  "upRight",
  "right",
  "downRight",
  "down",
  "downLeft",
] as const;

export type StickOctant = (typeof STICK_OPTIONS)[number];

export const DIGITAL_OPTIONS = [
  "a",
  "b",
  "x",
  "y",
  "z",
  "l",
  "r",
  "start",
  "lsClick",
  "rsClick",
] as const;

export type DigitalOut = (typeof DIGITAL_OPTIONS)[number];

export type PluginHold = "none" | "y" | "x" | "z" | "ls";

export type BehaviorKind = "default" | "remap" | "holdLoop" | "oneShot";

export type MacroFrame = {
  stick: StickOctant;
  digital: DigitalOut[];
};

export type ButtonBehavior = {
  kind: BehaviorKind;
  remapTo?: DigitalOut;
  frames?: MacroFrame[];
};

export type StudioMacro = {
  id: string;
  /** Buttons that must be held together to run this macro. One button, or a combination. */
  trigger: BoxxButtonId[];
  kind: Exclude<BehaviorKind, "default">;
  remapTo?: DigitalOut;
  frames?: MacroFrame[];
};

export type StudioProfile = {
  id: string;
  name: string;
  /** Legacy single-slot hold. Prefer pluginButtons. */
  pluginHold?: PluginHold;
  /** Buttons that must be held together while plugging in. Empty means no plug-in hold. */
  pluginButtons?: BoxxButtonId[];
  /** Kept in the studio, left out of firmware, and its plug-in hold is free. */
  archived?: boolean;
  /** Card list. When present, this is what the editor edits. */
  macros?: StudioMacro[];
  /** Multi-button triggers compiled into firmware. Single-button macros stay in buttons. */
  chords?: StudioMacro[];
  buttons: Partial<Record<BoxxButtonId, ButtonBehavior>>;
};

export type StudioDoc = {
  version: number;
  profiles: StudioProfile[];
};

export type LivePadState = {
  a: boolean;
  b: boolean;
  x: boolean;
  y: boolean;
  z: boolean;
  l: boolean;
  r: boolean;
  start: boolean;
  dpadLeft: boolean;
  dpadRight: boolean;
  dpadDown: boolean;
  dpadUp: boolean;
  stickX: number;
  stickY: number;
  cStickX: number;
  cStickY: number;
  triggerL: number;
  triggerR: number;
};

export const EMPTY_PAD: LivePadState = {
  a: false,
  b: false,
  x: false,
  y: false,
  z: false,
  l: false,
  r: false,
  start: false,
  dpadLeft: false,
  dpadRight: false,
  dpadDown: false,
  dpadUp: false,
  stickX: 128,
  stickY: 128,
  cStickX: 128,
  cStickY: 128,
  triggerL: 0,
  triggerR: 0,
};

export const BUTTON_LABELS: Record<BoxxButtonId, string> = {
  l: "L",
  left: "←",
  down: "↓",
  right: "→",
  up: "↑",
  mx: "MX",
  my: "MY",
  start: "Start",
  a: "A",
  b: "B",
  x: "X",
  y: "Y",
  z: "Z",
  r: "R",
  cLeft: "C←",
  cUp: "C↑",
  cRight: "C→",
  cDown: "C↓",
  ls: "LS",
  ms: "MS",
};

export const PLUGIN_BUTTON_NAMES: Record<BoxxButtonId, string> = {
  l: "L",
  left: "Left",
  down: "Down",
  right: "Right",
  up: "Up",
  mx: "MX",
  my: "MY",
  start: "Start",
  a: "A",
  b: "B",
  x: "X",
  y: "Y",
  z: "Z",
  r: "R",
  cLeft: "C-Left",
  cUp: "C-Up",
  cRight: "C-Right",
  cDown: "C-Down",
  ls: "LS",
  ms: "MS",
};

const LEGACY_CHORDS: Record<PluginHold, BoxxButtonId[]> = {
  none: [],
  y: ["y"],
  x: ["a", "x", "y"],
  z: ["b", "x", "z"],
  ls: ["ls", "ms"],
};

export function canonicalChord(buttons: BoxxButtonId[]): BoxxButtonId[] {
  const chosen = new Set(buttons);
  return BOXX_BUTTONS.filter((id) => chosen.has(id));
}

export function pluginButtonsOf(profile: StudioProfile): BoxxButtonId[] {
  if (Array.isArray(profile.pluginButtons)) return canonicalChord(profile.pluginButtons);
  if (profile.pluginHold) return LEGACY_CHORDS[profile.pluginHold] ?? [];
  return [];
}

export function chordKey(buttons: BoxxButtonId[]): string {
  return canonicalChord(buttons).join("+");
}

export function chordMark(buttons: BoxxButtonId[]): string {
  const chord = canonicalChord(buttons);
  if (chord.length === 0) return "—";
  if (chord.length <= 3) return chord.map((id) => BUTTON_LABELS[id]).join("+");
  return String(chord.length);
}

export function chordCaption(buttons: BoxxButtonId[]): string {
  const chord = canonicalChord(buttons);
  if (chord.length === 0) return "No plug-in hold";
  const names = chord.map((id) => PLUGIN_BUTTON_NAMES[id]).join(" + ");
  return `Hold ${names} while plugging in`;
}

export function macrosOf(profile: StudioProfile): StudioMacro[] {
  if (Array.isArray(profile.macros)) return profile.macros;
  const cards: StudioMacro[] = [];
  for (const id of BOXX_BUTTONS) {
    const behavior = profile.buttons[id];
    if (!behavior || behavior.kind === "default") continue;
    cards.push({
      id: `legacy-${id}`,
      trigger: [id],
      kind: behavior.kind,
      remapTo: behavior.remapTo,
      frames: behavior.frames,
    });
  }
  for (const chord of profile.chords ?? []) {
    cards.push(chord);
  }
  return cards;
}

export function applyMacros(profile: StudioProfile, macros: StudioMacro[]): StudioProfile {
  const buttons: StudioProfile["buttons"] = {};
  const chords: StudioMacro[] = [];
  for (const macro of macros) {
    const trigger = canonicalChord(macro.trigger);
    if (trigger.length === 1) {
      const behavior: ButtonBehavior = { kind: macro.kind };
      if (macro.kind === "remap") behavior.remapTo = macro.remapTo ?? "a";
      else behavior.frames = macro.frames ?? [];
      buttons[trigger[0]] = behavior;
    } else if (trigger.length > 1) {
      chords.push({ ...macro, trigger });
    }
  }
  return { ...profile, macros, buttons, chords };
}

export function defaultRoaProfile(name = "New profile"): StudioProfile {
  return {
    id: `profile-${Date.now()}`,
    name,
    pluginButtons: [],
    buttons: {},
  };
}
