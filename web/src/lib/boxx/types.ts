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

export type StudioProfile = {
  id: string;
  name: string;
  pluginHold: PluginHold;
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

export function defaultRoaProfile(pluginHold: PluginHold = "none", name = "New profile"): StudioProfile {
  return {
    id: `profile-${Date.now()}`,
    name,
    pluginHold,
    buttons: {},
  };
}
