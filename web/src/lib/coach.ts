/** Client for Smash Grind matchup coach API. */

export type CoachHealth = {
  ok: boolean;
  llm_ok: boolean;
  api_base: string | null;
  model: string | null;
  llm_error: string | null;
  how_to_start: string | null;
  index_ok: boolean;
  chunk_count: number;
};

export type CoachCitation = {
  id: string;
  kind: string;
  citation: string;
  store_id?: string | null;
  media_id?: string | null;
  fighter_slug?: string | null;
  move_name?: string | null;
  heading_path?: string | null;
  vod_id?: string | null;
};

export type CoachMessage = {
  role: "user" | "assistant";
  content: string;
  citations?: CoachCitation[];
  trace_id?: string;
};

export async function fetchCoachHealth(): Promise<CoachHealth> {
  const res = await fetch("/api/coach/health");
  if (!res.ok) throw new Error(`coach health ${res.status}`);
  return res.json();
}

export async function fetchCoachThread(main: string, opponent: string): Promise<{ messages: CoachMessage[] }> {
  const q = new URLSearchParams({ main, opponent });
  const res = await fetch(`/api/coach/thread?${q}`);
  if (!res.ok) throw new Error(`coach thread ${res.status}`);
  return res.json();
}

export async function saveCoachThread(main: string, opponent: string, messages: CoachMessage[]): Promise<void> {
  await fetch("/api/coach/thread", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ main, opponent, messages }),
  });
}

export type AskStreamHandlers = {
  onMeta?: (meta: { trace_id: string; citations: CoachCitation[] }) => void;
  onToken?: (text: string) => void;
  onTool?: (call: unknown) => void;
  onDone?: (done: { answer: string; citations: CoachCitation[]; trace_id: string }) => void;
  onError?: (error: string) => void;
};

export async function askCoachStream(
  body: {
    query: string;
    main?: string;
    opponent?: string;
    history?: { role: string; content: string }[];
  },
  handlers: AskStreamHandlers,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch("/api/coach/ask", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/x-ndjson",
    },
    body: JSON.stringify({ ...body, stream: true }),
    signal,
  });
  if (res.status === 429) {
    handlers.onError?.("Coach is busy — wait a moment and retry.");
    return;
  }
  if (!res.ok) {
    const text = await res.text();
    handlers.onError?.(text || `ask failed ${res.status}`);
    return;
  }
  const reader = res.body?.getReader();
  if (!reader) {
    handlers.onError?.("No response body");
    return;
  }
  const decoder = new TextDecoder();
  let buf = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      let evt: { type: string; [k: string]: unknown };
      try {
        evt = JSON.parse(line);
      } catch {
        continue;
      }
      if (evt.type === "meta") {
        handlers.onMeta?.({
          trace_id: String(evt.trace_id || ""),
          citations: (evt.citations as CoachCitation[]) || [],
        });
      } else if (evt.type === "token") {
        handlers.onToken?.(String(evt.text || ""));
      } else if (evt.type === "tool") {
        handlers.onTool?.(evt.call);
      } else if (evt.type === "error") {
        handlers.onError?.(String(evt.error || "error"));
      } else if (evt.type === "done") {
        handlers.onDone?.({
          answer: String(evt.answer || ""),
          citations: (evt.citations as CoachCitation[]) || [],
          trace_id: String(evt.trace_id || ""),
        });
      }
    }
  }
}

export function exampleQuestions(main: string, opponent: string): string[] {
  const key = `${main}--${opponent}`;
  const map: Record<string, string[]> = {
    "terry--falco": [
      "How do I punish Falco nair as Terry?",
      "Why is fair OOS bad vs Falco?",
      "Are Falco lasers real chip?",
    ],
    "hero--ice-climbers": [
      "What do I do if I don't have bounce vs Ice Climbers?",
      "Hero Ice Climbers flowchart Bounce",
      "Should I play this MU without Acceleratle?",
    ],
    "terry--peach": [
      "Jab into ftilt vs Peach — what's the gap?",
      "How should Terry recover vs Peach?",
      "What mixups come after jab vs Peach?",
    ],
    "inkling--peach": [
      "How do I edgeguard Peach float?",
      "What is the edge of her bubble?",
      "Inkling vs Peach float tips",
    ],
  };
  return (
    map[key] || [
      `What's safe pressure as ${main} vs ${opponent}?`,
      `What should I lab first vs ${opponent}?`,
      `Any OOS options as ${main} in this MU?`,
    ]
  );
}
