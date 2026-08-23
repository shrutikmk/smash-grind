import { type CSSProperties, useEffect } from "react";
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate, useParams } from "react-router-dom";
import BannerScene from "../components/BannerScene";
import ErrorBoundary from "../components/ErrorBoundary";
import CoachDock from "../components/CoachDock";
import ModeRail from "../components/ModeRail";
import { adjacentFighter, getFighter, pickFighterVisual, pickRandomFighter } from "../data/fighters";
import { notesFighterPath, notesRosterPath, parseMainSlug, storeId } from "../data/mains";
import type { CharacterOutlet } from "./characterOutlet";
import "./CharacterPage.css";

const SECTIONS = [
  { id: "notes", label: "Notes", to: "" },
  { id: "players", label: "Players", to: "players" },
  { id: "vods", label: "Vods", to: "vods" },
  { id: "framedata", label: "Framedata", to: "framedata" },
  { id: "booyah", label: "Booyah", to: "booyah" },
  { id: "stages", label: "Stages", to: "stages" },
] as const;

type SectionId = (typeof SECTIONS)[number]["id"];

function pathRest(pathname: string, base: string): string {
  return pathname.startsWith(base) ? pathname.slice(base.length).replace(/^\//, "") : "";
}

function activeSection(pathname: string, base: string): SectionId {
  const first = pathRest(pathname, base).split("/")[0];
  const match = SECTIONS.find((item) => item.to !== "" && item.to === first);
  return match ? match.id : "notes";
}

function isVodWatch(pathname: string, base: string): boolean {
  return /^vods\/[^/]+\/?$/.test(pathRest(pathname, base));
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(target.closest("input, textarea, select, [contenteditable]"));
}

function CycleLink({ to, label, dir }: { to: string; label: string; dir: "prev" | "next" }) {
  return (
    <Link className="hub__cycle" to={to} aria-label={label} title={label}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        {dir === "prev" ? (
          <path d="M15 5 8 12l7 7" />
        ) : (
          <path d="M9 5l7 7-7 7" />
        )}
      </svg>
    </Link>
  );
}

export default function CharacterPage() {
  const { main: mainParam = "", slug = "" } = useParams();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const main = parseMainSlug(mainParam);
  const fighter = getFighter(slug.toLowerCase());
  const base = main && fighter ? notesFighterPath(main, fighter.slug) : "";
  const section = base ? activeSection(pathname, base) : "notes";
  const watching = base ? isVodWatch(pathname, base) : false;
  const sectionPath = section === "notes" ? "" : section;
  const prev = fighter ? adjacentFighter(fighter.slug, -1) : null;
  const next = fighter ? adjacentFighter(fighter.slug, 1) : null;
  const prevTo = main && prev ? notesFighterPath(main, prev.slug, sectionPath) : "";
  const nextTo = main && next ? notesFighterPath(main, next.slug, sectionPath) : "";

  useEffect(() => {
    if (!prevTo || !nextTo || watching) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTypingTarget(event.target)) return;
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        navigate(prevTo);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        navigate(nextTo);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate, nextTo, prevTo, watching]);

  if (!main || !fighter || !prev || !next) {
    return <Navigate to="/404" replace />;
  }
  if (mainParam !== main || slug !== fighter.slug) {
    const rest = pathRest(pathname, notesFighterPath(main, slug));
    return <Navigate to={`${notesFighterPath(main, fighter.slug)}${rest ? `/${rest}` : ""}`} replace />;
  }

  const visual = pickFighterVisual(fighter);
  const outlet: CharacterOutlet = { fighter, main, storeId: storeId(main, fighter.slug) };

  const mainColumn = (
    <main className="hub__main">
      <ErrorBoundary>
        <Outlet context={outlet} />
      </ErrorBoundary>
    </main>
  );

  if (watching) {
    return (
      <div
        className="hub hub--watch"
        style={
          {
            "--c1": visual.color,
            "--c2": visual.colorDeep,
          } as CSSProperties
        }
      >
        {mainColumn}
      </div>
    );
  }

  return (
    <div
      className="hub"
      style={
        {
          "--c1": visual.color,
          "--c2": visual.colorDeep,
        } as CSSProperties
      }
    >
      <div className="hub__page">
        <header className="hub__hero">
          <div className="hub__hero-inner">
            <div className="hub__hero-top">
              <Link className="hub__back" to={notesRosterPath(main)}>
                ← Roster
              </Link>
              <button
                type="button"
                className="hub__ghost"
                onClick={() => navigate(notesFighterPath(main, pickRandomFighter(fighter.slug).slug))}
              >
                Random
              </button>
            </div>
            <BannerScene key={`${main}-${fighter.slug}`} main={main} fighter={fighter} />
            <div className="hub__title-row">
              <CycleLink to={prevTo} label={`Previous fighter: ${prev.name}`} dir="prev" />
              <div>
                <p className="hub__series">{fighter.series}</p>
                <h1>{fighter.name}</h1>
              </div>
              <CycleLink to={nextTo} label={`Next fighter: ${next.name}`} dir="next" />
            </div>
            <nav className="hub__tabs" aria-label="Character pages">
              {SECTIONS.map((item) => (
                <NavLink
                  key={item.id}
                  end={item.to === ""}
                  to={notesFighterPath(main, fighter.slug, item.to)}
                  className={section === item.id ? "is-active" : ""}
                >
                  {item.label}
                </NavLink>
              ))}
            </nav>
          </div>
        </header>
        {mainColumn}
      </div>
      <ModeRail
        main={main}
        showQueue={false}
        hrefFor={(next) => notesFighterPath(next, fighter.slug, section === "notes" ? "" : section)}
      />
      {!watching ? <CoachDock main={main} opponent={fighter.slug} /> : null}
    </div>
  );
}
