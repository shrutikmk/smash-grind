import { Link } from "react-router-dom";
import "./LandingPage.css";

const DESKS = [
  {
    to: "/notes",
    id: "notes",
    title: "Notes",
    body: "Character roster, combos, players, and VODs.",
    mark: "▣",
  },
  {
    to: "/b0xx",
    id: "boxx",
    title: "B0XX",
    body: "Input lab — plug in and see what the box actually did.",
    mark: "▢",
  },
] as const;

export default function LandingPage() {
  return (
    <div className="landing">
      <header className="landing__brand">
        <h1>Smash Grind</h1>
        <p>pick a desk</p>
      </header>

      <main className="landing__cards" aria-label="Desks">
        {DESKS.map((desk) => (
          <Link key={desk.id} className={`landing-card landing-card--${desk.id}`} to={desk.to}>
            <span className="landing-card__mark" aria-hidden="true">
              {desk.mark}
            </span>
            <h2>{desk.title}</h2>
            <p>{desk.body}</p>
          </Link>
        ))}
      </main>
    </div>
  );
}
