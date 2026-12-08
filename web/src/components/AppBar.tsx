import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link, NavLink, Outlet, useLocation, useMatch } from "react-router-dom";
import { DEFAULT_MAIN, MAINS, getMain, notesRosterPath, parseMainSlug, type MainSlug } from "../data/mains";
import {
  PRACTICE_CLOCK_EVENT,
  PRACTICE_CLOCK_STORAGE_KEY,
  formatPracticeClock,
  liveRemainingMs,
  readPracticeClocks,
  settlePracticeClocks,
} from "../lib/practiceClock";
import ThemeToggle from "./ThemeToggle";
import "./AppBar.css";

const TrailContext = createContext<HTMLElement | null>(null);

const DESKS = [
  { id: "notes", title: "Notes", to: "/notes" },
  { id: "boxx", title: "B0XX", to: "/b0xx" },
  { id: "practice", title: "Practice", to: "/practice" },
  { id: "switch", title: "Switch", to: "/switch" },
] as const;

type DeskId = (typeof DESKS)[number]["id"];

function NotesIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="3.2" y="2.2" width="9.6" height="11.6" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
      <path d="M6 2.2v11.6" stroke="currentColor" strokeWidth="1.3" />
      <path d="M8 6.2h3.2M8 8.6h3.2M8 11h2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

function BoxxIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="1.4" y="4.2" width="13.2" height="7.6" rx="1.4" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="4.6" cy="6.6" r="0.7" fill="currentColor" />
      <circle cx="3.2" cy="8" r="0.7" fill="currentColor" />
      <circle cx="4.6" cy="9.4" r="0.7" fill="currentColor" />
      <circle cx="6" cy="8" r="0.7" fill="currentColor" />
      <circle cx="9.4" cy="6.8" r="0.7" fill="currentColor" />
      <circle cx="11" cy="6.8" r="0.7" fill="currentColor" />
      <circle cx="12.6" cy="6.8" r="0.7" fill="currentColor" />
      <circle cx="9.4" cy="9.2" r="0.7" fill="currentColor" />
      <circle cx="11" cy="9.2" r="0.7" fill="currentColor" />
      <circle cx="12.6" cy="9.2" r="0.7" fill="currentColor" />
    </svg>
  );
}

function PracticeIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="3" y="9" width="2.4" height="4.6" rx="0.4" stroke="currentColor" strokeWidth="1.3" />
      <rect x="6.8" y="6" width="2.4" height="7.6" rx="0.4" stroke="currentColor" strokeWidth="1.3" />
      <rect x="10.6" y="3.2" width="2.4" height="10.4" rx="0.4" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  );
}

function SwitchIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="1.6" y="3.2" width="4.6" height="9.6" rx="2.2" stroke="currentColor" strokeWidth="1.3" />
      <rect x="9.8" y="3.2" width="4.6" height="9.6" rx="2.2" stroke="currentColor" strokeWidth="1.3" />
      <path d="M6.2 4.2h3.6v7.6H6.2" stroke="currentColor" strokeWidth="1.3" />
      <circle cx="3.9" cy="6.4" r="0.7" fill="currentColor" />
      <circle cx="12.1" cy="9.4" r="0.7" fill="currentColor" />
    </svg>
  );
}

const ICONS: Record<DeskId, () => ReactNode> = {
  notes: NotesIcon,
  boxx: BoxxIcon,
  practice: PracticeIcon,
  switch: SwitchIcon,
};

function notesHref(pathname: string): string {
  const match = pathname.match(/^\/notes\/([^/]+)/);
  const main = match ? parseMainSlug(match[1]) : null;
  return main ? notesRosterPath(main) : "/notes";
}

/** Browser tab title for the current desk, so several Smash Grind tabs stay distinct. */
export function pageTitle(pathname: string): string {
  let section = "";
  if (pathname === "/") section = "Home";
  else if (pathname.startsWith("/notes")) section = "Notes";
  else if (pathname.startsWith("/b0xx")) section = "B0XX";
  else if (pathname.startsWith("/practice/stats")) section = "Stats";
  else if (pathname.startsWith("/practice/throne")) section = "Throne";
  else if (pathname.startsWith("/practice")) section = "Practice";
  else if (pathname.startsWith("/switch")) section = "Switch";
  else if (pathname.startsWith("/testing")) section = "Testing";
  return section ? `Smash Grind: ${section}` : "Smash Grind";
}

function mainOnPage(pathname: string, search: string): MainSlug | null {
  const notes = pathname.match(/^\/notes\/([^/]+)/);
  if (notes) return parseMainSlug(notes[1]);
  if (pathname.startsWith("/practice")) {
    return parseMainSlug(new URLSearchParams(search).get("main") || "") ?? DEFAULT_MAIN;
  }
  return null;
}

/** Running countdown prefix, matching the scheduler tab: `05:37:23 — Inkling`. */
function runningClockTitle(pathname: string, search: string): string | null {
  settlePracticeClocks();
  const clocks = readPracticeClocks();
  const current = mainOnPage(pathname, search);
  const running =
    (current && clocks[current].running ? current : null) ??
    MAINS.find((item) => clocks[item.slug].running)?.slug ??
    null;
  if (!running) return null;
  const name = getMain(running)?.name ?? "Practice";
  return `${formatPracticeClock(liveRemainingMs(clocks[running]))} — ${name}`;
}

export function AppBarTrail({ children }: { children: ReactNode }) {
  const el = useContext(TrailContext);
  if (!el) return null;
  return createPortal(children, el);
}

function AppBar({ onTrail }: { onTrail: (el: HTMLElement | null) => void }) {
  const { pathname } = useLocation();
  const home = pathname === "/";

  return (
    <header className="app-bar">
      <Link
        className={home ? "app-bar__brand is-current" : "app-bar__brand"}
        to="/"
        aria-current={home ? "page" : undefined}
      >
        <img src="/favicon.svg" alt="" width={22} height={22} />
        Smash Grind
      </Link>
      <nav className="app-bar__tabs" aria-label="Desks">
        {DESKS.map((desk) => {
          const Icon = ICONS[desk.id];
          const to = desk.id === "notes" ? notesHref(pathname) : desk.to;
          return (
            <NavLink
              key={desk.id}
              to={to}
              className={({ isActive }) =>
                `app-bar__tab app-bar__tab--${desk.id}${isActive ? " is-on" : ""}`
              }
            >
              <span className="app-bar__tab-icon">
                <Icon />
              </span>
              {desk.title}
            </NavLink>
          );
        })}
      </nav>
      <div className="app-bar__end">
        <div className="app-bar__trail" ref={onTrail} />
        <ThemeToggle />
      </div>
    </header>
  );
}

export default function AppShell() {
  const { pathname, search } = useLocation();
  const watching = Boolean(useMatch("/notes/:main/:slug/vods/:vodId"));
  const [trail, setTrail] = useState<HTMLElement | null>(null);

  useEffect(() => {
    const apply = () => {
      const base = pageTitle(pathname);
      const clock = runningClockTitle(pathname, search);
      document.title = clock ? `${clock} · ${base}` : base;
    };
    apply();
    const id = window.setInterval(apply, 250);
    const onStorage = (event: StorageEvent) => {
      if (event.key !== PRACTICE_CLOCK_STORAGE_KEY && event.key !== null) return;
      apply();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(PRACTICE_CLOCK_EVENT, apply);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(PRACTICE_CLOCK_EVENT, apply);
    };
  }, [pathname, search]);

  return (
    <TrailContext.Provider value={trail}>
      <div className={watching ? "app-shell app-shell--flush" : "app-shell"}>
        {watching ? null : <AppBar onTrail={setTrail} />}
        <Outlet />
      </div>
    </TrailContext.Provider>
  );
}
