import { useEffect, useState, type DragEvent } from "react";
import { useOutletContext } from "react-router-dom";
import { getLegalStage, LEGAL_STAGE_IDS, stageImageSrc } from "../data/stages";
import {
  getStageOrder,
  moveStage,
  setStageOrder,
  shiftStage,
  stageOrderIsDefault,
} from "../lib/stages";
import type { CharacterOutlet } from "./characterOutlet";
import "./StagesPanel.css";

export default function StagesPanel() {
  const { fighter } = useOutletContext<CharacterOutlet>();
  const [order, setOrder] = useState<string[]>(() => getStageOrder(fighter.slug));
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);

  useEffect(() => {
    setOrder(getStageOrder(fighter.slug));
    setDragging(null);
    setOver(null);
  }, [fighter.slug]);

  function persist(next: string[]) {
    setOrder(next);
    setStageOrder(fighter.slug, next);
  }

  function onDragStart(event: DragEvent<HTMLLIElement>, id: string) {
    event.dataTransfer.setData("text/plain", id);
    event.dataTransfer.effectAllowed = "move";
    setDragging(id);
  }

  function onDragOver(event: DragEvent<HTMLLIElement>, id: string) {
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (over !== id) setOver(id);
  }

  function onDrop(event: DragEvent<HTMLLIElement>, id: string) {
    event.preventDefault();
    const from = event.dataTransfer.getData("text/plain") || dragging;
    if (from) persist(moveStage(order, from, id));
    setDragging(null);
    setOver(null);
  }

  function onDragEnd() {
    setDragging(null);
    setOver(null);
  }

  const last = order.length - 1;
  const customized = !stageOrderIsDefault(order);

  return (
    <div className="hub__body">
      <section className="stages">
        <header className="stages__head">
          <div>
            <p className="stages__kicker">Counterpicks</p>
            <h2>Stages — {fighter.name}</h2>
            <p className="stages__lede">
              Drag to rank where you want to take {fighter.name}, best at the top. The order is saved
              on this character in this browser.
            </p>
          </div>
          {customized ? (
            <button type="button" className="stages__reset" onClick={() => persist([...LEGAL_STAGE_IDS])}>
              Reset
            </button>
          ) : null}
        </header>

        <ol className="stages__list" aria-label={`${fighter.name} stage ranking`}>
          {order.map((id, index) => {
            const stage = getLegalStage(id);
            if (!stage) return null;
            const rank = index + 1;
            const label = index === 0 ? "Best" : index === last ? "Worst" : null;
            return (
              <li
                key={id}
                className={[
                  "stage-card",
                  dragging === id ? "is-dragging" : "",
                  over === id && dragging && dragging !== id ? "is-over" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                draggable
                onDragStart={(event) => onDragStart(event, id)}
                onDragOver={(event) => onDragOver(event, id)}
                onDrop={(event) => onDrop(event, id)}
                onDragEnd={onDragEnd}
              >
                <span className="stage-card__rank" aria-hidden="true">
                  {rank}
                </span>
                <div className="stage-card__art">
                  <img src={stageImageSrc(id)} alt="" width={320} height={180} draggable={false} />
                </div>
                <div className="stage-card__meta">
                  <h3>{stage.name}</h3>
                  <p>
                    {label ? <em>{label}</em> : <span>#{rank}</span>}
                    <span className="stage-card__abbr">{stage.shortName}</span>
                  </p>
                </div>
                <div className="stage-card__tools">
                  <button
                    type="button"
                    aria-label={`Move ${stage.name} up`}
                    disabled={index === 0}
                    onClick={() => persist(shiftStage(order, id, -1))}
                  >
                    ▲
                  </button>
                  <button
                    type="button"
                    aria-label={`Move ${stage.name} down`}
                    disabled={index === last}
                    onClick={() => persist(shiftStage(order, id, 1))}
                  >
                    ▼
                  </button>
                </div>
                <span className="stage-card__grip" aria-hidden="true">
                  ⋮⋮
                </span>
              </li>
            );
          })}
        </ol>
      </section>
    </div>
  );
}
