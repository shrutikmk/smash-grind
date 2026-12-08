import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import "./DeskNav.css";

export type DeskId = "stats" | "practice" | "throne";

function StatsIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M3 13V9.2M8 13V5.4M13 13V3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function PracticeIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="3" y="2.2" width="10" height="11.6" rx="1.3" stroke="currentColor" strokeWidth="1.4" />
      <path d="M6 2.2h4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M5.4 7.2h5.2M5.4 10h3.4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

function ThroneIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M2.4 11.8h11.2L12.3 5.8 9.8 8.1 8 3.6 6.2 8.1 3.7 5.8 2.4 11.8Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <path d="M3.2 13.4h9.6" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

const DESKS: { id: DeskId; title: string; Icon: () => ReactElement }[] = [
  { id: "stats", title: "Stats", Icon: StatsIcon },
  { id: "practice", title: "Practice", Icon: PracticeIcon },
  { id: "throne", title: "Throne", Icon: ThroneIcon },
];

type Props = {
  current: DeskId;
  hrefs: Record<DeskId, string>;
};

export default function DeskNav({ current, hrefs }: Props) {
  return (
    <nav className="desk-nav" aria-label="Desks">
      {DESKS.map((desk) => {
        const on = desk.id === current;
        return (
          <Link
            key={desk.id}
            className={on ? "is-on" : undefined}
            to={hrefs[desk.id]}
            aria-current={on ? "page" : undefined}
          >
            <span className="desk-nav__icon">
              <desk.Icon />
            </span>
            {desk.title}
          </Link>
        );
      })}
    </nav>
  );
}
