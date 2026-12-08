/** Local-time palettes. Morning 07–12, afternoon 12–19, night otherwise. */

export const THEME_STORAGE_KEY = "smash-grind-theme-mode";

export const MORNING_START = 7;
export const AFTERNOON_START = 12;
export const NIGHT_START = 19;

export const THEMES = ["morning", "afternoon", "night"] as const;
export type ThemeName = (typeof THEMES)[number];

export const MODES = ["auto", ...THEMES] as const;
export type ThemeMode = (typeof MODES)[number];

const THEME_COLORS: Record<ThemeName, string> = {
  morning: "#e6f3fa",
  afternoon: "#faf1c4",
  night: "#080c1a",
};

export function autoThemeNow(date = new Date()): ThemeName {
  const hour = date.getHours();
  if (hour >= MORNING_START && hour < AFTERNOON_START) return "morning";
  if (hour >= AFTERNOON_START && hour < NIGHT_START) return "afternoon";
  return "night";
}

export function parseMode(raw: string | null | undefined): ThemeMode {
  if (raw === "auto" || raw === "morning" || raw === "afternoon" || raw === "night") return raw;
  return "auto";
}

export function resolveTheme(mode: ThemeMode, date = new Date()): ThemeName {
  return mode === "auto" ? autoThemeNow(date) : mode;
}

export function readMode(): ThemeMode {
  try {
    return parseMode(localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return "auto";
  }
}

export function writeMode(mode: ThemeMode) {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    /* private browsing */
  }
}

export function applyTheme(theme: ThemeName) {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLORS[theme]);
}

export function applyStoredTheme(date = new Date()) {
  applyTheme(resolveTheme(readMode(), date));
}
