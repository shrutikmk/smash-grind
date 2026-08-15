import { type CSSProperties } from "react";
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate, useParams } from "react-router-dom";
import { fighterIconSrc, getFighter, pickRandomFighter } from "../data/fighters";
import type { CharacterOutlet } from "./characterOutlet";
import "./CharacterPage.css";

const SECTIONS = [
  { id: "notes", label: "Notes", to: "" },
  { id: "frames", label: "Frames", to: "frames" },
  { id: "players", label: "Players", to: "players" },
  { id: "vods", label: "Vods", to: "vods" },
  { id: "booyah", label: "Booyah", to: "booyah" },
  { id: "stages", label: "Stages", to: "stages" },
] as const;

function activeSection(pathname: string, slug: string) {
  if (pathname === `/${slug}/frames` || pathname.startsWith(`/${slug}/frames/`)) return "frames";
  if (pathname === `/${slug}/players` || pathname.startsWith(`/${slug}/players/`)) return "players";
  if (pathname === `/${slug}/vods` || pathname.startsWith(`/${slug}/vods/`)) return "vods";
  if (pathname === `/${slug}/booyah` || pathname.startsWith(`/${slug}/booyah/`)) return "booyah";
  if (pathname === `/${slug}/stages` || pathname.startsWith(`/${slug}/stages/`)) return "stages";
  return "notes";
}

export default function CharacterPage() {
  const { slug = "" } = useParams();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const fighter = getFighter(slug);

  if (!fighter) {
    return <Navigate to="/404" replace />;
  }

  const section = activeSection(pathname, fighter.slug);
  const sectionLabel = SECTIONS.find((item) => item.id === section)?.label ?? "Notes";
  const outlet: CharacterOutlet = { fighter };

  return (
    <div
      className="hub"
      style={
        {
          "--c1": fighter.color,
          "--c2": fighter.colorDeep,
        } as CSSProperties
      }
    >
      <header className="hub__hero">
        <div className="hub__hero-inner">
          <Link className="hub__back" to="/notes">
            ← Roster
          </Link>
          <div className="hub__title-row">
            <div className="hub__portrait" aria-hidden="true">
              <img src={fighterIconSrc(fighter.slug)} alt="" width={100} height={100} />
            </div>
            <div>
              <p className="hub__series">{fighter.series}</p>
              <h1>{fighter.name}</h1>
              <p className="hub__sub">{sectionLabel}</p>
            </div>
          </div>
          <div className="hub__actions">
            <button
              type="button"
              className="hub__ghost"
              onClick={() => navigate(`/${pickRandomFighter(fighter.slug).slug}`)}
            >
              Random
            </button>
          </div>
        </div>
      </header>

      <div className="hub__shell">
        <aside className="hub__sidebar">
          <nav className="hub__side-nav" aria-label="Character pages">
            {SECTIONS.map((item) => (
              <NavLink
                key={item.id}
                to={item.to ? `/${fighter.slug}/${item.to}` : `/${fighter.slug}`}
                className={section === item.id ? "is-active" : ""}
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
        </aside>
        <main className="hub__main">
          <Outlet context={outlet} />
        </main>
      </div>
    </div>
  );
}
