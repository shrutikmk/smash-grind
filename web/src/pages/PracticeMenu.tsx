import { Link } from "react-router-dom";
import "./LandingPage.css";

function StatsIcon() {
  return (
    <svg viewBox="0 0 48 48" fill="none" aria-hidden="true">
      <rect x="8" y="26" width="7" height="14" rx="1.2" stroke="currentColor" strokeWidth="1.8" />
      <rect x="20.5" y="16" width="7" height="24" rx="1.2" stroke="currentColor" strokeWidth="1.8" />
      <rect x="33" y="8" width="7" height="32" rx="1.2" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  );
}

function PracticeIcon() {
  return (
    <svg viewBox="0 0 48 48" fill="none" aria-hidden="true">
      <rect x="11" y="8" width="26" height="32" rx="2.5" stroke="currentColor" strokeWidth="1.8" />
      <path d="M18 8h12" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M17 20h14M17 27h9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function ThroneIcon() {
  return (
    <svg viewBox="0 0 48 48" fill="none" aria-hidden="true">
      <path
        d="M7 35h34L37.2 16.5 29.5 23.5 24 10l-5.5 13.5L10.8 16.5 7 35Z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path d="M10 40h28" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

const DESKS = [
  {
    to: "/practice/stats",
    id: "stats",
    tone: "practice",
    title: "Stats",
    body: "Winrate vs characters and players, with sets, venues, and years.",
    cta: "Open stats",
    Icon: StatsIcon,
  },
  {
    to: "/practice/routines",
    id: "routines",
    tone: "notes",
    title: "Practice",
    body: "Matchup notes for each character, in the same documents as the notes pages.",
    cta: "Open routines",
    Icon: PracticeIcon,
  },
  {
    to: "/practice/throne",
    id: "throne",
    tone: "switch",
    title: "Throne",
    body: "Search opponents you've played and pin their tags.",
    cta: "Open throne",
    Icon: ThroneIcon,
  },
] as const;

export default function PracticeMenu() {
  return (
    <div className="landing">
      <div className="landing__atmosphere" aria-hidden="true" />

      <header className="landing__brand">
        <h1>Practice</h1>
        <p>pick a desk</p>
      </header>

      <main className="landing__cards landing__cards--three" aria-label="Practice desks">
        {DESKS.map((desk) => (
          <Link key={desk.id} className={`landing-card landing-card--${desk.tone}`} to={desk.to}>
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
