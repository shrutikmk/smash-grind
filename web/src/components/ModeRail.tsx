import { Link } from "react-router-dom";
import { type CSSProperties, useEffect, useState } from "react";
import { fighterHeadSrc, getFighter } from "../data/fighters";
import { MAINS, getMain, mainFighter, notesVodPath, type MainSlug } from "../data/mains";
import { listPendingVods, subscribeVodsChanged, type QueuedVod } from "../lib/vods";
import PracticeClock from "./PracticeClock";
import "./ModeRail.css";

const COLLAPSED_KEY = "smash-grind.mode-rail.collapsed";

type Props = {
  main: MainSlug;
  hrefFor: (main: MainSlug) => string;
  /** Film-study queue lives on the roster. Character pages only switch mains. */
  showQueue?: boolean;
  /** Start minimized until the user toggles this rail. Stored separately from other pages. */
  defaultCollapsed?: boolean;
  /** Persist this rail's open/closed state under its own key. */
  storageKey?: string;
};

function readCollapsed(key: string, fallback: boolean): boolean {
  try {
    const stored = localStorage.getItem(key);
    if (stored === "1") return true;
    if (stored === "0") return false;
    return fallback;
  } catch {
    return fallback;
  }
}

function RailHead({ slug }: { slug: string }) {
  const [broken, setBroken] = useState(false);
  if (broken) return <span className="mode-rail__head mode-rail__head--empty" aria-hidden="true" />;
  return (
    <img
      className="mode-rail__head"
      src={fighterHeadSrc(slug)}
      alt=""
      width={40}
      height={40}
      draggable={false}
      onError={() => setBroken(true)}
    />
  );
}

function QueueThumb({ item }: { item: QueuedVod }) {
  const [phase, setPhase] = useState<"thumb" | "head" | "empty">(item.vod.thumbnail ? "thumb" : "head");
  if (phase === "empty") {
    return <span className="mode-rail__queue-thumb mode-rail__queue-thumb--empty" aria-hidden="true" />;
  }
  return (
    <img
      className="mode-rail__queue-thumb"
      src={phase === "thumb" ? item.vod.thumbnail : fighterHeadSrc(item.fighterSlug)}
      alt=""
      width={40}
      height={40}
      draggable={false}
      onError={() => setPhase((prev) => (prev === "thumb" ? "head" : "empty"))}
    />
  );
}

function QueueCard({ item, currentMain }: { item: QueuedVod; currentMain: MainSlug }) {
  const fighter = getFighter(item.fighterSlug);
  const mainMeta = item.main === currentMain ? undefined : getMain(item.main);
  const oppNames = (item.vod.oppSlugs?.length ? item.vod.oppSlugs : [item.fighterSlug])
    .map((slug) => getFighter(slug)?.name)
    .filter(Boolean);
  const meta = [oppNames.join(" / ") || fighter?.name, mainMeta?.name].filter(Boolean).join(" · ");
  return (
    <li className="mode-rail__queue-card">
      <Link className="mode-rail__queue-hit" to={notesVodPath(item.main, item.fighterSlug, item.vod.id)}>
        <QueueThumb key={`${item.vod.id}-${item.vod.thumbnail ?? ""}`} item={item} />
        <span className="mode-rail__queue-body">
          <span className="mode-rail__queue-title">{item.vod.title}</span>
          {meta ? <span className="mode-rail__queue-meta">{meta}</span> : null}
        </span>
      </Link>
    </li>
  );
}

export default function ModeRail({
  main,
  hrefFor,
  showQueue = true,
  defaultCollapsed = false,
  storageKey = COLLAPSED_KEY,
}: Props) {
  const [collapsed, setCollapsed] = useState(() => readCollapsed(storageKey, defaultCollapsed));
  const [queue, setQueue] = useState<QueuedVod[]>(() => (showQueue ? listPendingVods() : []));

  useEffect(() => {
    if (!showQueue) {
      setQueue([]);
      return;
    }
    const refresh = () => setQueue(listPendingVods());
    refresh();
    return subscribeVodsChanged(refresh);
  }, [showQueue]);

  function toggle() {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(storageKey, next ? "1" : "0");
      } catch {
        /* ignore quota / private mode */
      }
      return next;
    });
  }

  return (
    <aside
      className={`mode-rail${collapsed ? " is-collapsed" : ""}`}
    >
      <button
        type="button"
        className="mode-rail__toggle"
        aria-expanded={!collapsed}
        aria-controls="mode-rail-body"
        title={collapsed ? "Show character list" : "Hide character list"}
        onClick={toggle}
      >
        <span className="mode-rail__toggle-label">Mains</span>
        <span className="mode-rail__chevron" aria-hidden="true">
          {collapsed ? "‹" : "›"}
        </span>
      </button>

      <div id="mode-rail-body" className="mode-rail__body">
        <nav className="mode-rail__nav" aria-label="Your character">
          {MAINS.map((item) => {
            const fighter = mainFighter(item.slug);
            const active = main === item.slug;
            return (
              <div
                key={item.slug}
                className={active ? "mode-rail__row is-active" : "mode-rail__row"}
                style={
                  {
                    "--mode-c": fighter.color,
                    "--mode-c2": fighter.colorDeep,
                  } as CSSProperties
                }
              >
                <Link
                  to={hrefFor(item.slug)}
                  className="mode-rail__link"
                  title={item.name}
                  aria-current={active ? "page" : undefined}
                >
                  <RailHead slug={item.slug} />
                  <span className="mode-rail__label">{item.name}</span>
                </Link>
                <PracticeClock main={item.slug} />
              </div>
            );
          })}
        </nav>

        {showQueue && !collapsed ? (
          <section className="mode-rail__queue" aria-labelledby="mode-rail-queue-heading">
            <header className="mode-rail__queue-head">
              <h2 id="mode-rail-queue-heading">Vod Queue</h2>
              <p>{queue.length === 0 ? "Nothing waiting" : `${queue.length} to review`}</p>
            </header>
            {queue.length === 0 ? (
              <p className="mode-rail__queue-status">No VODs left to review.</p>
            ) : (
              <ul className="mode-rail__queue-list">
                {queue.map((item) => (
                  <QueueCard key={`${item.main}:${item.fighterSlug}:${item.vod.id}`} item={item} currentMain={main} />
                ))}
              </ul>
            )}
          </section>
        ) : null}
      </div>
    </aside>
  );
}
