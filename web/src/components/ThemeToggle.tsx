import { useEffect, useState } from "react";
import {
  THEME_STORAGE_KEY,
  applyStoredTheme,
  readMode,
  writeMode,
  type ThemeMode,
} from "../lib/dayTheme";
import "./ThemeToggle.css";

const OPTIONS: { mode: ThemeMode; label: string; aria: string }[] = [
  { mode: "auto", label: "Auto", aria: "Auto, follow local time" },
  { mode: "morning", label: "☀", aria: "Morning theme" },
  { mode: "afternoon", label: "◑", aria: "Afternoon theme" },
  { mode: "night", label: "☾", aria: "Night theme" },
];

export default function ThemeToggle() {
  const [mode, setMode] = useState<ThemeMode>(() => readMode());

  useEffect(() => {
    applyStoredTheme();
    const id = window.setInterval(() => {
      if (readMode() === "auto") applyStoredTheme();
    }, 60_000);
    function onVis() {
      if (document.visibilityState === "visible") applyStoredTheme();
    }
    function onStorage(event: StorageEvent) {
      if (event.key && event.key !== THEME_STORAGE_KEY) return;
      const next = readMode();
      setMode(next);
      applyStoredTheme();
    }
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("storage", onStorage);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("storage", onStorage);
    };
  }, [mode]);

  function choose(next: ThemeMode) {
    writeMode(next);
    setMode(next);
    applyStoredTheme();
  }

  return (
    <div
      className="theme-toggle"
      role="group"
      aria-label="Theme"
      title="Auto follows local time (morning, afternoon, night)"
    >
      {OPTIONS.map((option) => (
        <button
          key={option.mode}
          type="button"
          data-theme-mode={option.mode}
          aria-label={option.aria}
          aria-pressed={mode === option.mode}
          className={mode === option.mode ? "is-on" : undefined}
          onClick={() => choose(option.mode)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
