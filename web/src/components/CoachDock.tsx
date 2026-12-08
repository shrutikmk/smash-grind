import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { notesFighterPath, notesVodPath, type MainSlug } from "../data/mains";
import {
  askCoachStream,
  exampleQuestions,
  fetchCoachHealth,
  fetchCoachThread,
  saveCoachThread,
  type CoachCitation,
  type CoachHealth,
  type CoachMessage,
} from "../lib/coach";
import "./CoachDock.css";

type Props = {
  main: MainSlug;
  opponent: string;
};

function citationHref(main: MainSlug, c: CoachCitation): string | null {
  if (c.kind === "note" && c.store_id) {
    if (c.vod_id) {
      return notesVodPath(main, opponentFromStore(c.store_id, main), c.vod_id);
    }
    return notesFighterPath(main, opponentFromStore(c.store_id, main));
  }
  if (c.kind === "wiki") {
    return c.url || null;
  }
  if (c.kind === "framedata" && c.fighter_slug) {
    return notesFighterPath(main, c.fighter_slug, "framedata");
  }
  if (c.kind === "clip" && c.media_id) {
    return `/api/media/${c.media_id}`;
  }
  return null;
}

function opponentFromStore(storeId: string, main: MainSlug): string {
  if (main === "inkling") return storeId;
  const prefix = `${main}--`;
  return storeId.startsWith(prefix) ? storeId.slice(prefix.length) : storeId;
}

export default function CoachDock({ main, opponent }: Props) {
  const [open, setOpen] = useState(false);
  const [health, setHealth] = useState<CoachHealth | null>(null);
  const [messages, setMessages] = useState<CoachMessage[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const examples = useMemo(() => exampleQuestions(main, opponent), [main, opponent]);

  const refreshHealth = useCallback(() => {
    fetchCoachHealth()
      .then(setHealth)
      .catch(() =>
        setHealth({
          ok: false,
          llm_ok: false,
          api_base: null,
          model: null,
          llm_error: "coach unreachable",
          how_to_start: null,
          index_ok: false,
          chunk_count: 0,
        }),
      );
  }, []);

  useEffect(() => {
    refreshHealth();
  }, [refreshHealth]);

  useEffect(() => {
    let cancelled = false;
    fetchCoachThread(main, opponent)
      .then((doc) => {
        if (!cancelled) setMessages(doc.messages || []);
      })
      .catch(() => {
        if (!cancelled) setMessages([]);
      });
    return () => {
      cancelled = true;
    };
  }, [main, opponent]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "nearest" });
  }, [messages, open]);

  async function persist(next: CoachMessage[]) {
    setMessages(next);
    try {
      await saveCoachThread(main, opponent, next);
    } catch {
      /* ignore */
    }
  }

  async function runAsk(query: string) {
    const q = query.trim();
    if (!q || busy) return;
    if (health && !health.llm_ok) {
      setError("Start the scheduler stack first (shared Qwen on :8000).");
      refreshHealth();
      return;
    }
    setError(null);
    setBusy(true);
    const history = messages.map((m) => ({ role: m.role, content: m.content }));
    const userMsg: CoachMessage = { role: "user", content: q };
    const pending: CoachMessage = { role: "assistant", content: "" };
    const base = [...messages, userMsg, pending];
    setMessages(base);
    setInput("");

    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;

    let citations: CoachCitation[] = [];
    let traceId = "";
    let text = "";

    try {
      await askCoachStream(
        { query: q, main, opponent, history },
        {
          onMeta: (meta) => {
            citations = meta.citations;
            traceId = meta.trace_id;
          },
          onToken: (tok) => {
            text += tok;
            setMessages((prev) => {
              const copy = [...prev];
              copy[copy.length - 1] = {
                role: "assistant",
                content: text,
                citations,
                trace_id: traceId,
              };
              return copy;
            });
          },
          onDone: (done) => {
            text = done.answer || text;
            citations = done.citations || citations;
            traceId = done.trace_id || traceId;
          },
          onError: (err) => setError(err),
        },
        ac.signal,
      );
      const finalMsgs: CoachMessage[] = [
        ...messages,
        userMsg,
        { role: "assistant", content: text || "(no answer)", citations, trace_id: traceId },
      ];
      await persist(finalMsgs);
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        setError(String(err));
      }
    } finally {
      setBusy(false);
      refreshHealth();
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void runAsk(input);
  }

  return (
    <div className={`coach-dock ${open ? "is-open" : ""}`}>
      <button type="button" className="coach-dock__toggle" onClick={() => setOpen((v) => !v)}>
        Coach
        {health && !health.llm_ok ? <span className="coach-dock__dot coach-dock__dot--warn" /> : null}
        {health?.llm_ok ? <span className="coach-dock__dot coach-dock__dot--ok" /> : null}
      </button>
      {open ? (
        <aside className="coach-dock__panel" aria-label="Matchup coach">
          <header className="coach-dock__head">
            <div>
              <strong>Matchup coach</strong>
              <p>
                {main} vs {opponent.replace(/-/g, " ")}
              </p>
            </div>
            <button type="button" className="coach-dock__close" onClick={() => setOpen(false)} aria-label="Close">
              ×
            </button>
          </header>

          {health && !health.llm_ok ? (
            <div className="coach-dock__banner">
              Model offline. Start the scheduler stack:
              <code>~/projects/scheduler/scripts/scheduler-local-stack.sh start</code>
            </div>
          ) : null}

          <div className="coach-dock__messages">
            {messages.length === 0 ? (
              <div className="coach-dock__empty">
                <p>Ask from your notes + frame data.</p>
                <ul>
                  {examples.map((q) => (
                    <li key={q}>
                      <button type="button" onClick={() => void runAsk(q)} disabled={busy}>
                        {q}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              messages.map((m, i) => (
                <div key={i} className={`coach-dock__msg coach-dock__msg--${m.role}`}>
                  <div className="coach-dock__bubble">{m.content}</div>
                  {m.role === "assistant" && m.citations && m.citations.length > 0 ? (
                    <ul className="coach-dock__cites">
                      {m.citations.map((c) => {
                        const href = citationHref(main, c);
                        return (
                          <li key={c.id}>
                            {href && href.startsWith("http") ? (
                              <a href={href} target="_blank" rel="noreferrer">
                                {c.citation}
                              </a>
                            ) : href && !href.startsWith("/api/media/") ? (
                              <Link to={href}>{c.citation}</Link>
                            ) : href ? (
                              <a href={href} target="_blank" rel="noreferrer">
                                {c.citation}
                              </a>
                            ) : (
                              <span>{c.citation}</span>
                            )}
                            {c.kind === "clip" && c.media_id ? (
                              <video
                                className="coach-dock__thumb"
                                src={`/api/media/${c.media_id}`}
                                muted
                                playsInline
                                preload="metadata"
                              />
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                </div>
              ))
            )}
            <div ref={bottomRef} />
          </div>

          {error ? <p className="coach-dock__error">{error}</p> : null}

          <form className="coach-dock__form" onSubmit={onSubmit}>
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask about this matchup…"
              disabled={busy}
              aria-label="Coach question"
            />
            <button type="submit" disabled={busy || !input.trim()}>
              {busy ? "…" : "Ask"}
            </button>
          </form>
        </aside>
      ) : null}
    </div>
  );
}
