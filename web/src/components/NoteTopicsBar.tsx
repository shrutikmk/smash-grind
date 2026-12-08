import { type CSSProperties } from "react";
import "./NoteTopicsBar.css";
import type { NoteTopic } from "../lib/noteTopics";

type Props = {
  topics: NoteTopic[];
  focusId: string | null;
  busy: boolean;
  elapsed: number;
  error: string | null;
  onFocus: (id: string | null) => void;
  onClear: () => void;
  onJump: (id: string) => void;
  highlightsOn: boolean;
  onHighlightsChange: (on: boolean) => void;
};

function scanPercent(elapsed: number, busy: boolean): number {
  if (!busy) return 100;
  return Math.min(92, Math.round(92 * (1 - Math.exp(-elapsed / 16))));
}

export default function NoteTopicsBar({
  topics,
  focusId,
  busy,
  elapsed,
  error,
  onFocus,
  onClear,
  onJump,
  highlightsOn,
  onHighlightsChange,
}: Props) {
  if (!busy && !topics.length && !error) return null;

  const pct = scanPercent(elapsed, busy);

  return (
    <div className="note-topics" role="toolbar" aria-label="Topic highlights" aria-busy={busy}>
      {busy ? (
        <div className="note-topics__progress" role="status" aria-live="polite">
          <div className="note-topics__progress-copy">
            <span>Highlighting topics</span>
            <em>{elapsed.toFixed(1)}s</em>
          </div>
          <div
            className={`note-topics__bar${pct < 8 ? " is-busy" : ""}`}
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
            aria-label="Topic scan progress"
          >
            <i style={{ width: `${Math.max(8, pct)}%` }} />
          </div>
        </div>
      ) : null}
      {topics.map((topic) => {
        const on = focusId == null || focusId === topic.id;
        return (
          <button
            key={topic.id}
            type="button"
            className={`note-topics__chip${on ? " is-on" : ""}${focusId === topic.id ? " is-focus" : ""}`}
            style={{ "--note-topic": topic.color } as CSSProperties}
            aria-pressed={focusId === topic.id}
            title={`${topic.spans.length} passage${topic.spans.length === 1 ? "" : "s"}`}
            onClick={() => {
              onFocus(focusId === topic.id ? null : topic.id);
              onJump(topic.id);
            }}
          >
            <i aria-hidden="true" />
            <span>{topic.label}</span>
            <em>{topic.spans.length}</em>
          </button>
        );
      })}
      {topics.length > 0 && !busy ? (
        <span className="note-topics__actions">
          <label className="note-topics__show">
            <input
              type="checkbox"
              checked={highlightsOn}
              onChange={(event) => onHighlightsChange(event.target.checked)}
            />
            Highlights
          </label>
          <button type="button" className="note-topics__clear" onClick={onClear}>
            Clear
          </button>
        </span>
      ) : null}
      {error && !busy ? <p className="note-topics__error">{error}</p> : null}
    </div>
  );
}
