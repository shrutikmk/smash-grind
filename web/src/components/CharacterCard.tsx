import { useState } from "react";
import { Link } from "react-router-dom";
import { fighterIconSrc, type Fighter } from "../data/fighters";
import "./CharacterCard.css";

type Props = {
  fighter: Fighter;
  to?: string;
  marked?: boolean;
  selected?: boolean;
  compact?: boolean;
};

export default function CharacterCard({
  fighter,
  to,
  marked = false,
  selected = false,
  compact = false,
}: Props) {
  const [broken, setBroken] = useState(false);
  const className = [
    "char-card",
    compact ? "char-card--compact" : "",
    selected ? "char-card--selected" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const inner = (
    <>
      <span className="char-card__art">
        {broken ? (
          <span className="char-card__mono">{fighter.monogram}</span>
        ) : (
          <img
            src={fighterIconSrc(fighter.slug)}
            alt=""
            width={100}
            height={100}
            loading="lazy"
            onError={() => setBroken(true)}
          />
        )}
        {marked ? <span className="char-card__dot" aria-hidden="true" /> : null}
      </span>
      <span className="char-card__name">
        {fighter.label.split("\n").map((line) => (
          <span key={line}>{line}</span>
        ))}
      </span>
    </>
  );

  if (to) {
    return (
      <Link className={className} to={to} title={fighter.name}>
        {inner}
      </Link>
    );
  }

  return (
    <div className={className} title={fighter.name}>
      {inner}
    </div>
  );
}
