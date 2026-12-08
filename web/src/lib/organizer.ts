import { fetchCoachHealth, type CoachCitation, type CoachHealth } from "./coach";

export type OrganizeToolCall = {
  name: string;
  args?: Record<string, unknown>;
  ms?: number;
  ok?: boolean;
};

export type OrganizeStreamHandlers = {
  onMeta?: (meta: { trace_id: string; citations: CoachCitation[] }) => void;
  onStatus?: (text: string) => void;
  onToken?: (text: string) => void;
  onTool?: (call: OrganizeToolCall) => void;
  onDone?: (done: {
    answer: string;
    citations: CoachCitation[];
    trace_id: string;
    error?: string | null;
  }) => void;
  onError?: (error: string) => void;
};

export async function organizeNotesStream(
  body: {
    selection_html: string;
    selection_text: string;
    main?: string;
    opponent?: string;
  },
  handlers: OrganizeStreamHandlers,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch("/api/coach/organize", {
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
    handlers.onError?.(text || `organize failed ${res.status}`);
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
      } else if (evt.type === "status") {
        handlers.onStatus?.(String(evt.text || ""));
      } else if (evt.type === "token") {
        handlers.onToken?.(String(evt.text || ""));
      } else if (evt.type === "tool") {
        handlers.onTool?.((evt.call as OrganizeToolCall) || { name: "tool" });
      } else if (evt.type === "error") {
        handlers.onError?.(String(evt.error || "error"));
      } else if (evt.type === "done") {
        handlers.onDone?.({
          answer: String(evt.answer || ""),
          citations: (evt.citations as CoachCitation[]) || [],
          trace_id: String(evt.trace_id || ""),
          error: evt.error ? String(evt.error) : null,
        });
      }
    }
  }
}

export { fetchCoachHealth, type CoachHealth };
