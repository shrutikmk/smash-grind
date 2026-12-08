import { useId } from "react";
import { fighterHeadSrc } from "../data/fighters";
import { MAINS, type MainSlug } from "../data/mains";
import { vodMeSlugs, vodOppSlugs, type Vod } from "../lib/vods";
import FighterPicker, { toggleSlug } from "./FighterPicker";
import "./VodCharacterEditor.css";

export default function VodCharacterEditor({
  vod,
  main,
  fighterSlug,
  onChange,
}: {
  vod: Vod;
  main: MainSlug;
  fighterSlug: string;
  onChange: (meSlugs: MainSlug[], oppSlugs: string[]) => void;
}) {
  const oppLabel = useId();
  const meSlugs = vodMeSlugs(vod, main);
  const oppSlugs = vodOppSlugs(vod, fighterSlug);

  return (
    <div className="vod-chars">
      <div className="vod-chars__mains" role="group" aria-label="Your characters">
        {MAINS.map((item) => (
          <button
            key={item.slug}
            type="button"
            className={meSlugs.includes(item.slug) ? "is-on" : ""}
            title={item.name}
            aria-pressed={meSlugs.includes(item.slug)}
            onClick={() => {
              const next = toggleSlug(meSlugs, item.slug);
              if (!next.length) return;
              onChange(next, oppSlugs);
            }}
          >
            <img src={fighterHeadSrc(item.slug)} alt="" width={22} height={22} />
            <span className="visually-hidden">{item.name}</span>
          </button>
        ))}
      </div>
      <span className="vod-chars__vs" aria-hidden="true">
        vs
      </span>
      <div className="vod-chars__opp">
        <span className="visually-hidden" id={oppLabel}>
          Opponent characters
        </span>
        <FighterPicker
          compact
          minCount={1}
          values={oppSlugs}
          labelledBy={oppLabel}
          onChange={(slugs) => onChange(meSlugs, slugs)}
        />
      </div>
    </div>
  );
}
