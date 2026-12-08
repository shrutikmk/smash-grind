import { useState } from "react";
import { Link } from "react-router-dom";
import { fighterIconSrc, type Fighter } from "../data/fighters";
import "./CharacterCard.css";

type Props = {
  fighter: Fighter;
  to?: string;
  pendingReview?: boolean;
  selected?: boolean;
  compact?: boolean;
  /** This matchup already has a notes document. */
  noted?: boolean;
  onSelect?: () => void;
};

export default function CharacterCard({
  fighter,
  to,
  pendingReview = false,
  selected = false,
  compact = false,
  noted = false,
  onSelect,
}: Props) {
  const [broken, setBroken] = useState(false);
  const className = [
    "char-card",
    compact ? "char-card--compact" : "",
    selected ? "char-card--selected" : "",
    pendingReview ? "char-card--pending" : "",
    noted ? "char-card--noted" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const marks = [
    pendingReview ? "unfinished VODs to review" : "",
    noted ? "has notes" : "",
  ].filter(Boolean);
  const title = marks.length ? `${fighter.name} — ${marks.join(", ")}` : fighter.name;

  const inner = (
    <>
      <span className="char-card__art">
        {broken ? (
          <span className="char-card__mono">{fighter.monogram}</span>
        ) : (
          <span className="char-card__shot">
            <img
              src={fighterIconSrc(fighter.slug)}
              alt=""
              width={100}
              height={100}
              loading="lazy"
              onError={() => setBroken(true)}
            />
          </span>
        )}
        {noted ? <span className="char-card__noted" aria-hidden="true" /> : null}
      </span>
      <span className="char-card__name">
        {fighter.label.split("\n").map((line) => (
          <span key={line}>{line}</span>
        ))}
      </span>
      {pendingReview ? <span className="visually-hidden">Unfinished VODs to review</span> : null}
      {noted ? <span className="visually-hidden">Has notes</span> : null}
    </>
  );

  if (onSelect) {
    return (
      <button
        type="button"
        className={className}
        title={title}
        aria-pressed={selected}
        onClick={onSelect}
      >
        {inner}
      </button>
    );
  }

  if (to) {
    return (
      <Link className={className} to={to} title={title}>
        {inner}
      </Link>
    );
  }

  return (
    <div className={className} title={title}>
      {inner}
    </div>
  );
}
