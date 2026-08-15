import { Fragment, useEffect, useMemo, useState } from "react";
import { useOutletContext } from "react-router-dom";
import {
  booyahChoicesFor,
  loadBooyahDoc,
  type BooyahBlock,
  type BooyahDoc,
  type BooyahSection,
} from "../lib/booyah";
import type { CharacterOutlet } from "./characterOutlet";
import "./BooyahPanel.css";

export default function BooyahPanel() {
  const { fighter } = useOutletContext<CharacterOutlet>();
  const choices = useMemo(() => booyahChoicesFor(fighter.slug), [fighter.slug]);
  const [pick, setPick] = useState(choices[0]?.key ?? "");

  useEffect(() => {
    setPick(choices[0]?.key ?? "");
  }, [fighter.slug, choices]);

  const activeKey = choices.some((c) => c.key === pick) ? pick : (choices[0]?.key ?? "");
  const doc = useMemo(() => (activeKey ? loadBooyahDoc(activeKey) : undefined), [activeKey]);
  const showTabs = choices.length > 1;

  return (
    <div className="hub__body">
      <article className="booyah">
        <header className="booyah__head">
          <p className="booyah__kicker">Boo-Yah</p>
          <h2>Kill confirm vs {fighter.name}</h2>
          <p className="booyah__lede">
            Up throw → up air windows from Kise Seryuu’s lab. Percents are on grab, Final Destination,
            stale on, facing left.
          </p>
        </header>

        {showTabs ? (
          <div className="booyah__picks" role="tablist" aria-label="Form">
            {choices.map((choice) => (
              <button
                key={choice.key}
                type="button"
                role="tab"
                aria-selected={choice.key === activeKey}
                className={choice.key === activeKey ? "is-active" : ""}
                onClick={() => setPick(choice.key)}
              >
                {choice.label}
              </button>
            ))}
          </div>
        ) : null}

        {doc ? <BooyahDocView doc={doc} /> : <p className="booyah__empty">No Boo-Yah notes for this fighter yet.</p>}
      </article>
    </div>
  );
}

function BooyahDocView({ doc }: { doc: BooyahDoc }) {
  return (
    <>
      {doc.number ? <p className="booyah__fighter-no">Fighter {doc.number}</p> : null}

      {doc.glance.length > 0 ? (
        <section className="booyah__glance" id="at-a-glance">
          <h3>At a glance</h3>
          <div className="booyah__cards">
            {doc.glance.map((row) => (
              <div key={row.setup} className="booyah__card">
                <p className="booyah__card-label">{row.setup}</p>
                <p className="booyah__card-window">
                  <RichText text={row.window} />
                </p>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {doc.sections.length > 1 ? (
        <nav className="booyah__toc" aria-label="On this page">
          {doc.sections.map((section) => (
            <a key={section.id} href={`#${section.id}`}>
              {section.title}
            </a>
          ))}
        </nav>
      ) : null}

      {doc.sections.map((section) => (
        <SectionView key={section.id} section={section} />
      ))}

      {doc.sourceHref ? (
        <p className="booyah__source">
          Source:{" "}
          <a href={doc.sourceHref} target="_blank" rel="noreferrer">
            Kise Seryuu’s Boo-Yah doc
          </a>
        </p>
      ) : null}
    </>
  );
}

function SectionView({ section }: { section: BooyahSection }) {
  const important = section.title === "Important";
  return (
    <section
      id={section.id}
      className={`booyah__section${important ? " booyah__section--alert" : ""}`}
    >
      <h3>{section.title}</h3>
      <Blocks blocks={section.blocks} />
      {section.variants.map((variant) => (
        <div key={variant.title} className="booyah__variant">
          <h4>{variant.title}</h4>
          <Blocks blocks={variant.blocks} />
        </div>
      ))}
    </section>
  );
}

function Blocks({ blocks }: { blocks: BooyahBlock[] }) {
  return (
    <>
      {blocks.map((block, i) => (
        <BlockView key={i} block={block} />
      ))}
    </>
  );
}

function BlockView({ block }: { block: BooyahBlock }) {
  if (block.type === "lead") {
    return (
      <p className="booyah__lead">
        <RichText text={block.text} />
      </p>
    );
  }
  if (block.type === "p") {
    return (
      <p>
        <RichText text={block.text} />
      </p>
    );
  }
  if (block.type === "quote") {
    return (
      <blockquote>
        {block.lines.map((line, i) => (
          <p key={i}>
            <RichText text={line} />
          </p>
        ))}
      </blockquote>
    );
  }
  if (block.type === "list") {
    return (
      <ul>
        {block.items.map((item, i) => (
          <li key={i}>
            <RichText text={item.text} />
            {item.nested.length > 0 ? (
              <ul>
                {item.nested.map((nested, j) => (
                  <li key={j}>
                    <RichText text={nested} />
                  </li>
                ))}
              </ul>
            ) : null}
            {item.notes.map((note, j) => (
              <p key={j} className="booyah__note">
                <RichText text={note} />
              </p>
            ))}
          </li>
        ))}
      </ul>
    );
  }
  return (
    <div className="booyah__table-wrap">
      <table>
        <thead>
          <tr>
            {block.headers.map((header) => (
              <th key={header}>{header}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {block.rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (
                <td key={j} className={j === 0 ? "is-pct" : undefined}>
                  <RichText text={cell === "—" ? "" : cell} />
                  {cell === "—" ? <span className="booyah__dash">—</span> : null}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RichText({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return (
    <>
      {parts.map((part, i) => {
        if (part.startsWith("**") && part.endsWith("**")) {
          return <strong key={i}>{part.slice(2, -2)}</strong>;
        }
        return <Fragment key={i}>{part}</Fragment>;
      })}
    </>
  );
}
