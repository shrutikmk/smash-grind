import { Link } from "react-router-dom";
import "./LandingPage.css";

function NotesIcon() {
  return (
    <svg viewBox="0 0 48 48" fill="none" aria-hidden="true">
      <rect x="11" y="6.5" width="26" height="35" rx="2.5" stroke="currentColor" strokeWidth="1.8" />
      <path d="M17.5 6.5v35" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="17.5" cy="15" r="1.2" fill="currentColor" />
      <circle cx="17.5" cy="24" r="1.2" fill="currentColor" />
      <circle cx="17.5" cy="33" r="1.2" fill="currentColor" />
      <path
        d="M23 16h9.5M23 22h9.5M23 28h6.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <path d="M32.5 6.5v9.5l3.25-2.2 3.25 2.2V6.5" fill="currentColor" />
    </svg>
  );
}

function BoxxIcon() {
  return (
    <svg viewBox="0 0 48 48" fill="none" aria-hidden="true">
      <rect x="4.5" y="13" width="39" height="22" rx="3.2" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="16" cy="20.2" r="1.65" fill="currentColor" />
      <circle cx="11.6" cy="24.5" r="1.65" fill="currentColor" />
      <circle cx="16" cy="28.8" r="1.65" fill="currentColor" />
      <circle cx="20.4" cy="24.5" r="1.65" fill="currentColor" />
      <circle cx="29.2" cy="21.2" r="1.65" fill="currentColor" />
      <circle cx="34.4" cy="21.2" r="1.65" fill="currentColor" />
      <circle cx="39.6" cy="21.2" r="1.65" fill="currentColor" />
      <circle cx="29.2" cy="27.6" r="1.65" fill="currentColor" />
      <circle cx="34.4" cy="27.6" r="1.65" fill="currentColor" />
      <circle cx="39.6" cy="27.6" r="1.65" fill="currentColor" />
    </svg>
  );
}

function StatsIcon() {
  return (
    <svg viewBox="0 0 48 48" fill="none" aria-hidden="true">
      <rect x="8" y="26" width="7" height="14" rx="1.2" stroke="currentColor" strokeWidth="1.8" />
      <rect x="20.5" y="16" width="7" height="24" rx="1.2" stroke="currentColor" strokeWidth="1.8" />
      <rect x="33" y="8" width="7" height="32" rx="1.2" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  );
}

function SwitchIcon() {
  return (
    <svg viewBox="0 0 48 48" fill="none" aria-hidden="true">
      <rect x="6.5" y="9" width="14" height="30" rx="6.5" stroke="currentColor" strokeWidth="1.8" />
      <rect x="27.5" y="9" width="14" height="30" rx="6.5" stroke="currentColor" strokeWidth="1.8" />
      <rect x="20.5" y="11.5" width="7" height="25" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="13.5" cy="20.5" r="2.15" fill="currentColor" />
      <circle cx="34.5" cy="27.5" r="2.15" fill="currentColor" />
      <circle cx="13.5" cy="31.5" r="1.05" fill="currentColor" />
      <rect x="32.4" y="16.2" width="4.2" height="4.2" rx="0.6" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}

const DESKS = [
  {
    to: "/notes",
    id: "notes",
    title: "Notes",
    body: "Character roster, combos, players, and VODs.",
    cta: "Open lab",
    Icon: NotesIcon,
  },
  {
    to: "/b0xx",
    id: "boxx",
    title: "B0XX",
    body: "Pick a profile, then edit macros, build a UF2, flash, and verify on the adapter.",
    cta: "Open studio",
    Icon: BoxxIcon,
  },
  {
    to: "/practice",
    id: "practice",
    title: "Practice",
    body: "Sets, placements, and matchups — find where you need to grind harder.",
    cta: "Open desk",
    Icon: StatsIcon,
  },
  {
    to: "/switch",
    id: "switch",
    title: "Switch",
    body: "RCM payload launcher — latest Hekate, the bundled fusee.bin, or your own .bin.",
    cta: "Open launcher",
    Icon: SwitchIcon,
  },
] as const;

export default function LandingPage() {
  return (
    <div className="landing">
      <div className="landing__atmosphere" aria-hidden="true" />

      <header className="landing__brand">
        <h1>Smash Grind</h1>
        <p>pick a desk</p>
      </header>

      <main className="landing__cards" aria-label="Desks">
        {DESKS.map((desk) => (
          <Link key={desk.id} className={`landing-card landing-card--${desk.id}`} to={desk.to}>
            <span className="landing-card__face">
              <span className="landing-card__icon" aria-hidden="true">
                <desk.Icon />
              </span>
              <h2>{desk.title}</h2>
            </span>
            <span className="landing-card__detail">
              <p>{desk.body}</p>
              <span className="landing-card__cta">
                {desk.cta}
                <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path
                    d="M3 8h10M9.5 4.5 13 8l-3.5 3.5"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </span>
            </span>
          </Link>
        ))}
      </main>
    </div>
  );
}
