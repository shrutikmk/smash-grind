import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import Link from "@tiptap/extension-link";
import { TableKit } from "@tiptap/extension-table";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { ResizableImage } from "../editor/resizableImage";
import { FrameMoveBlock } from "../editor/frameMoveBlock";
import { VideoBlock } from "../editor/videoBlock";
import { fetchCoachHealth, type CoachCitation, type CoachHealth } from "../lib/coach";
import { organizeNotesStream, type OrganizeToolCall } from "../lib/organizer";
import type { NoteSelection } from "../lib/noteSelection";
import "./NotesOrganizer.css";

type Props = {
  selection: NoteSelection;
  main?: string;
  opponent?: string;
  onDecline: () => void;
  onAppend: (html: string) => void;
  onReplace: (html: string) => void;
};

function SparkleGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M8 1.4 8.9 6.2 13.6 7.1 8.9 8 8 12.8 7.1 8 2.4 7.1 7.1 6.2 8 1.4Z"
        fill="currentColor"
      />
      <path d="M12.4 2.2 12.8 4.1 14.6 4.5 12.8 4.9 12.4 6.8 12 4.9 10.2 4.5 12 4.1 12.4 2.2Z" fill="currentColor" />
    </svg>
  );
}

function toolLabel(call: OrganizeToolCall): string {
  const args = call.args || {};
  if (call.name === "lookup_move") {
    const fighter = String(args.fighter || "").replace(/-/g, " ");
    const move = String(args.move || "");
    return [fighter, move].filter(Boolean).join(" ") || "Frame data";
  }
  if (call.name === "search_wiki") {
    const fighter = String(args.fighter || "").replace(/-/g, " ");
    return fighter ? `Wiki · ${fighter}` : "Wiki";
  }
  return call.name.replace(/_/g, " ");
}

export default function NotesOrganizer({
  selection,
  main,
  opponent,
  onDecline,
  onAppend,
  onReplace,
}: Props) {
  const [health, setHealth] = useState<CoachHealth | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("Organizing notes");
  const [streamText, setStreamText] = useState("");
  const [draftHtml, setDraftHtml] = useState("");
  const [ready, setReady] = useState(false);
  const [citations, setCitations] = useState<CoachCitation[]>([]);
  const [tools, setTools] = useState<OrganizeToolCall[]>([]);
  const [startedAt] = useState(() => Date.now());
  const [elapsed, setElapsed] = useState(0);
  const abortRef = useRef<AbortController | null>(null);
  const draftHtmlRef = useRef("");
  const loadedRef = useRef(false);

  const matchup = [main, opponent].filter(Boolean).map((s) => s!.replace(/-/g, " ")).join(" vs ");

  const extensions = useMemo(
    () => [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        link: false,
      }),
      ResizableImage.configure({
        inline: false,
        allowBase64: false,
      }),
      Link.configure({
        openOnClick: false,
        autolink: true,
        defaultProtocol: "https",
      }),
      Placeholder.configure({ placeholder: "Draft appears here…" }),
      TableKit.configure({
        table: { resizable: true, renderWrapper: true },
      }),
      TaskList,
      TaskItem.configure({ nested: true }),
      VideoBlock,
      FrameMoveBlock,
    ],
    [],
  );

  const editor = useEditor({
    immediatelyRender: false,
    extensions,
    content: "",
    editable: false,
    editorProps: {
      attributes: {
        class: "notepad__doc notes-organizer__doc",
        "aria-label": "Organized notes draft",
      },
    },
    onUpdate: ({ editor: next }) => {
      if (!loadedRef.current) return;
      const html = next.getHTML();
      draftHtmlRef.current = html;
      setDraftHtml(html);
    },
  });

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const html = draftHtmlRef.current;
    editor.setEditable(ready);
    if (ready && !loadedRef.current && html) {
      loadedRef.current = true;
      editor.commands.setContent(html);
    }
  }, [ready, editor]);

  useEffect(() => {
    if (!busy) return;
    const id = window.setInterval(() => setElapsed((Date.now() - startedAt) / 1000), 120);
    return () => window.clearInterval(id);
  }, [busy, startedAt]);

  const stop = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const ac = new AbortController();
    abortRef.current = ac;

    fetchCoachHealth()
      .then((next) => {
        if (cancelled || ac.signal.aborted) return;
        setHealth(next);
        if (!next.llm_ok) {
          setBusy(false);
          setError(next.llm_error || "Qwen is not running.");
          return;
        }
        setBusy(true);
        setStreamText("");
        setError(null);
        setStatus("Writing draft…");
        return organizeNotesStream(
          {
            selection_html: selection.html,
            selection_text: selection.text,
            main,
            opponent,
          },
          {
            onMeta: (meta) => {
              if (!cancelled) setCitations(meta.citations || []);
            },
            onStatus: (text) => {
              if (!cancelled && text) setStatus(text);
            },
            onTool: (call) => {
              if (cancelled) return;
              setTools((prev) => [...prev, call]);
              setStatus(`Looked up ${toolLabel(call)}`);
            },
            onToken: (text) => {
              if (!cancelled) {
                setStatus("Writing draft…");
                setStreamText((prev) => prev + text);
              }
            },
            onDone: (done) => {
              if (cancelled) return;
              if (done.citations?.length) setCitations(done.citations);
              const html = (done.answer || "").trim();
              const hasBody =
                Boolean(html.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").trim()) || html.includes("data-");
              if (!hasBody) {
                setError(done.error || "The organizer returned an empty draft.");
                setBusy(false);
                return;
              }
              draftHtmlRef.current = html;
              setDraftHtml(html);
              setReady(true);
              setBusy(false);
            },
            onError: (err) => {
              if (cancelled || ac.signal.aborted) return;
              setError(err);
              setBusy(false);
            },
          },
          ac.signal,
        );
      })
      .catch((err: unknown) => {
        if (cancelled || ac.signal.aborted) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        setBusy(false);
        setError("Coach API is unreachable.");
      });

    return () => {
      cancelled = true;
      ac.abort();
    };
  }, [selection.html, selection.text, main, opponent]);

  function currentHtml(): string {
    if (editor && !editor.isDestroyed) return editor.getHTML();
    return draftHtmlRef.current || draftHtml;
  }

  const canApply =
    ready &&
    !busy &&
    Boolean(currentHtml().replace(/<[^>]+>/g, "").trim() || currentHtml().includes("data-"));

  return (
    <aside className="notes-organizer" aria-label="Notes organizer">
      <header className="notes-organizer__head">
        <div>
          <p className="notes-organizer__kicker">
            <SparkleGlyph />
            Notes organizer
          </p>
          <h2>Draft</h2>
          {matchup ? <p className="notes-organizer__matchup">{matchup}</p> : null}
        </div>
        <button type="button" className="notes-organizer__close" onClick={onDecline} aria-label="Decline">
          ×
        </button>
      </header>

      {health && !health.llm_ok ? (
        <p className="notes-organizer__banner">
          Qwen is offline.
          {health.how_to_start ? <code>{health.how_to_start}</code> : null}
        </p>
      ) : null}

      {tools.length > 0 ? (
        <ul className="notes-organizer__tools">
          {tools.map((call, i) => (
            <li key={`${call.name}-${i}`}>{toolLabel(call)}</li>
          ))}
        </ul>
      ) : null}

      <div className="notes-organizer__body">
        {busy ? (
          <div className="notes-organizer__gen" role="status" aria-live="polite">
            <div className="notes-organizer__grid" aria-hidden="true">
              {Array.from({ length: 16 }, (_, i) => (
                <i key={i} style={{ animationDelay: `${(i % 8) * 70}ms` }} />
              ))}
            </div>
            <p>
              <span className="notes-organizer__shimmer">{status}</span>
              <em>{elapsed.toFixed(1)}s</em>
            </p>
            {streamText ? <pre className="notes-organizer__stream">{streamText}</pre> : null}
          </div>
        ) : ready ? (
          <EditorContent editor={editor} />
        ) : (
          <p className="notes-organizer__empty">No draft yet.</p>
        )}
      </div>

      {citations.length > 0 ? (
        <ul className="notes-organizer__cites">
          {citations.slice(0, 6).map((c) => (
            <li key={c.id}>{c.citation}</li>
          ))}
        </ul>
      ) : null}

      {error ? <p className="notes-organizer__error">{error}</p> : null}

      <footer className="notes-organizer__actions">
        <button type="button" onClick={onDecline}>
          {busy ? "Cancel" : "Decline"}
        </button>
        <button
          type="button"
          disabled={!canApply}
          onClick={() => {
            stop();
            onAppend(currentHtml());
          }}
        >
          Append
        </button>
        <button
          type="button"
          className="notes-organizer__primary"
          disabled={!canApply}
          onClick={() => {
            stop();
            onReplace(currentHtml());
          }}
        >
          Replace
        </button>
      </footer>
    </aside>
  );
}
