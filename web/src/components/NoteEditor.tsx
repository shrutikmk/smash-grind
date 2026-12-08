import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { ResizableImage } from "../editor/resizableImage";
import Placeholder from "@tiptap/extension-placeholder";
import Link from "@tiptap/extension-link";
import { TableKit } from "@tiptap/extension-table";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { FrameMoveBlock } from "../editor/frameMoveBlock";
import { ArrowType } from "../editor/arrowType";
import { RedMark } from "../editor/redMark";
import { TableChrome } from "../editor/tableChrome";
import { VideoBlock } from "../editor/videoBlock";
import { uploadMedia } from "../lib/media";
import type { FrameMoveEmbed } from "../lib/framedata";
import { isImageFile, isVideoFile, watchUrl, type ParsedVideo } from "../lib/videoEmbed";
import { downloadNotePdf } from "../lib/noteExport";
import { htmlFromLegacyNote } from "../lib/notes";
import { parseClipCommand } from "../lib/vods";
import { applyNoteHtml, readNoteSelection, type NoteSelection } from "../lib/noteSelection";
import { OrganizeHighlight, setOrganizeHighlight } from "../lib/organizeHighlight";
import { TOPIC_COLORS, TopicHighlight, clearTopicHighlights, setTopicHighlights } from "../lib/topicHighlight";
import { extractNotePassages, passageFingerprint, scanNoteTopics, type NoteTopic } from "../lib/noteTopics";
import FrameDataInsertDialog from "./FrameDataInsertDialog";
import NotesOrganizer from "./NotesOrganizer";
import NoteTopicsBar from "./NoteTopicsBar";
import ReviewClipDialog from "./ReviewClipDialog";
import VideoInsertDialog from "./VideoInsertDialog";
import type { ReviewClip } from "../lib/reviewClips";
import "./NoteEditor.css";

const HIGHLIGHTS_KEY = "smash-grind.notes.highlights";

function readHighlightsOn(): boolean {
  try {
    return localStorage.getItem(HIGHLIGHTS_KEY) !== "0";
  } catch {
    return true;
  }
}

function storeHighlightsOn(on: boolean) {
  try {
    localStorage.setItem(HIGHLIGHTS_KEY, on ? "1" : "0");
  } catch {
    /* ignore quota / private mode */
  }
}

type SlashGroup = "basic" | "list" | "block" | "media" | "table";

type SlashItem = {
  id: string;
  label: string;
  hint: string;
  aliases: string[];
  group: SlashGroup;
  icon: string;
  when?: () => boolean;
  run: () => void;
};

type SlashState = {
  query: string;
  command: string;
  args: string;
  from: number;
  to: number;
  top: number;
  left: number;
  flip: boolean;
};

export type NoteClipResult = {
  src: string;
  originUrl?: string;
  startSeconds?: number;
  endSeconds?: number;
};

export type NoteClipHandler = {
  onClip: (
    start: string,
    end: string,
    onProgress?: (text: string) => void,
  ) => Promise<NoteClipResult>;
};

type Props = {
  docKey: string;
  label: string;
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
  compact?: boolean;
  clip?: NoteClipHandler;
  fighterSlug?: string;
  /** Your main — used by the notes organizer for framedata context. */
  main?: string;
  /** Store id whose VOD reviews can be pulled into this note. */
  reviewClipsFrom?: string;
  /** Parent VOD watch URL — used to timestamp old clips that lack origin attrs. */
  exportOriginUrl?: string;
};

const GROUP_LABEL: Record<SlashGroup, string> = {
  basic: "Basic",
  list: "Lists",
  block: "Blocks",
  media: "Media",
  table: "Table",
};

const GROUP_ORDER: SlashGroup[] = ["basic", "list", "block", "media", "table"];

function filesFromDataTransfer(data: DataTransfer | null): File[] {
  if (!data) return [];
  const files = data.files ? Array.from(data.files) : [];
  if (files.length > 0) return files;
  const fromItems: File[] = [];
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind === "file") {
      const file = item.getAsFile();
      if (file) fromItems.push(file);
    }
  }
  return fromItems;
}

function safeDeleteRange(ed: Editor, range: { from: number; to: number } | null): void {
  if (!range || ed.isDestroyed) return;
  const size = ed.state.doc.content.size;
  if (range.from < 0 || range.to > size || range.from > range.to) return;
  try {
    ed.chain().focus().deleteRange(range).run();
  } catch {
    /* stale range after a doc change */
  }
}

function slashAtCursor(ed: Editor): { query: string; command: string; args: string; from: number; to: number } | null {
  const { $from } = ed.state.selection;
  if (!$from.parent.isTextblock) return null;
  const offset = $from.parentOffset;
  const text = $from.parent.textBetween(0, offset, undefined, "\0");
  const match = /(^|[\s\u00a0])\/([a-zA-Z0-9]*)(?:[ \u00a0]+([^\n]*))?$/.exec(text);
  if (!match) return null;
  const command = match[2];
  const args = (match[3] ?? "").trim();
  const rest = match[0].slice(match[1].length);
  const slashOffset = offset - rest.length;
  return {
    query: args ? `${command} ${args}` : command,
    command,
    args,
    from: $from.start() + slashOffset,
    to: $from.start() + offset,
  };
}

function SlashIcon({ name }: { name: string }) {
  const common = {
    width: 18,
    height: 18,
    viewBox: "0 0 18 18",
    fill: "none",
    "aria-hidden": true as const,
  };
  switch (name) {
    case "text":
      return (
        <svg {...common}>
          <path d="M4 4.5h10M9 4.5v9M6.2 13.5h5.6" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      );
    case "h1":
      return (
        <svg {...common}>
          <path d="M3.5 4v10M10 4v10M3.5 9h6.5" stroke="currentColor" strokeWidth="1.4" />
          <path d="M13 8.2v6.3M12.2 14.5h1.8" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      );
    case "h2":
      return (
        <svg {...common}>
          <path d="M3.5 4v10M9.2 4v10M3.5 9h5.7" stroke="currentColor" strokeWidth="1.4" />
          <path d="M12 8.4c.7-.7 1.8-.6 2.2.2.3.6 0 1.2-.7 1.7L12 13.2h2.6" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      );
    case "h3":
      return (
        <svg {...common}>
          <path d="M3.5 4v10M9.2 4v10M3.5 9h5.7" stroke="currentColor" strokeWidth="1.4" />
          <path d="M12.1 8.5h2.4c.7 0 1.2.6 1.2 1.2 0 .7-.5 1.2-1.2 1.2h-1.4M12.1 10.9h2.5c.7 0 1.2.6 1.2 1.2 0 .7-.5 1.3-1.2 1.3h-2.5" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      );
    case "bullet":
      return (
        <svg {...common}>
          <circle cx="4.2" cy="5" r="1" fill="currentColor" />
          <circle cx="4.2" cy="9" r="1" fill="currentColor" />
          <circle cx="4.2" cy="13" r="1" fill="currentColor" />
          <path d="M7 5h7.5M7 9h7.5M7 13h7.5" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      );
    case "numbered":
      return (
        <svg {...common}>
          <path d="M3.4 4.2h1.8M4.3 4.2v3.2M3.4 7.4h1.8M3.4 10.4h2.1L3.5 13.6h2.2" stroke="currentColor" strokeWidth="1.3" />
          <path d="M7.5 5.2h7M7.5 9h7M7.5 13h7" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      );
    case "todo":
      return (
        <svg {...common}>
          <rect x="3" y="3.5" width="4.2" height="4.2" rx="0.8" stroke="currentColor" strokeWidth="1.3" />
          <path d="M3.8 5.6l1.2 1.2 2-2.1" stroke="currentColor" strokeWidth="1.3" />
          <path d="M9.2 5.6h5.3M3 12.6h12" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      );
    case "quote":
      return (
        <svg {...common}>
          <path d="M4 5.5h2.4v3.4c0 1.4-1 2.4-2.4 2.6M9.6 5.5H12v3.4c0 1.4-1 2.4-2.4 2.6" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      );
    case "code":
      return (
        <svg {...common}>
          <path d="M6.4 5.2 3.2 9l3.2 3.8M11.6 5.2 14.8 9l-3.2 3.8" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      );
    case "divider":
      return (
        <svg {...common}>
          <path d="M3 9h12" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      );
    case "table":
      return (
        <svg {...common}>
          <rect x="3" y="3.5" width="12" height="11" stroke="currentColor" strokeWidth="1.3" />
          <path d="M3 7.2h12M3 10.8h12M7 3.5v11M11 3.5v11" stroke="currentColor" strokeWidth="1.2" />
        </svg>
      );
    case "image":
      return (
        <svg {...common}>
          <rect x="3" y="4" width="12" height="10" stroke="currentColor" strokeWidth="1.3" />
          <circle cx="6.6" cy="7.4" r="1.1" fill="currentColor" />
          <path d="M3.6 12.4 7.2 9l2.2 2.1 1.6-1.6 3.4 3" stroke="currentColor" strokeWidth="1.3" />
        </svg>
      );
    case "video":
      return (
        <svg {...common}>
          <rect x="2.8" y="4.4" width="8.4" height="9.2" stroke="currentColor" strokeWidth="1.3" />
          <path d="M11.2 7.4 15.2 5v8l-4-2.4z" stroke="currentColor" strokeWidth="1.3" />
        </svg>
      );
    case "clip":
      return (
        <svg {...common}>
          <rect x="3" y="4.2" width="12" height="9.6" rx="1" stroke="currentColor" strokeWidth="1.3" />
          <path d="M3 7.4h12M7.2 4.2v9.6M10.8 4.2v9.6" stroke="currentColor" strokeWidth="1.2" />
        </svg>
      );
    case "framedata":
      return (
        <svg {...common}>
          <rect x="3" y="3.5" width="12" height="11" stroke="currentColor" strokeWidth="1.3" />
          <path d="M3 7h12M7.4 3.5v11" stroke="currentColor" strokeWidth="1.2" />
          <path d="M8.8 9.2h4.4M8.8 11.6h3.2" stroke="currentColor" strokeWidth="1.2" />
        </svg>
      );
    case "from-vod":
      return (
        <svg {...common}>
          <rect x="3" y="3.8" width="8.4" height="6.4" rx="0.8" stroke="currentColor" strokeWidth="1.3" />
          <path d="M4.2 5.6h6M4.2 7.6h4.2" stroke="currentColor" strokeWidth="1.2" />
          <path d="M12.2 8.2v6.2M9.8 11.6 12.2 14l2.4-2.4" stroke="currentColor" strokeWidth="1.3" />
        </svg>
      );
    case "row":
      return (
        <svg {...common}>
          <path d="M3 5h12M3 9h12M3 13h12" stroke="currentColor" strokeWidth="1.4" />
          <path d="M13 11v4M11 13h4" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      );
    case "column":
      return (
        <svg {...common}>
          <path d="M5 3.5v11M9 3.5v11M13 3.5v11" stroke="currentColor" strokeWidth="1.4" />
          <path d="M11 13h4M13 11v4" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      );
    case "topics":
      return (
        <svg {...common}>
          <path d="M3.5 5h8.5M3.5 9h11M3.5 13h6.5" stroke="currentColor" strokeWidth="1.4" />
          <path d="M13.2 4.2h1.6v1.6h-1.6zM14.4 8.2h1.6v1.6h-1.6zM11.4 12.2h1.6v1.6h-1.6z" fill="currentColor" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <circle cx="9" cy="9" r="3" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      );
  }
}

function SparkleIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M8 1.4 8.9 6.2 13.6 7.1 8.9 8 8 12.8 7.1 8 2.4 7.1 7.1 6.2 8 1.4Z"
        fill="currentColor"
      />
      <path d="M12.4 2.2 12.8 4.1 14.6 4.5 12.8 4.9 12.4 6.8 12 4.9 10.2 4.5 12 4.1 12.4 2.2Z" fill="currentColor" />
    </svg>
  );
}

export default function NoteEditor({
  docKey,
  label,
  value,
  placeholder,
  onChange,
  compact,
  clip,
  fighterSlug,
  main,
  reviewClipsFrom,
  exportOriginUrl,
}: Props) {
  const [slash, setSlash] = useState<SlashState | null>(null);
  const [slashIndex, setSlashIndex] = useState(0);
  const [videoOpen, setVideoOpen] = useState(false);
  const [videoSeed, setVideoSeed] = useState("");
  const [framesOpen, setFramesOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [inTable, setInTable] = useState(false);
  const [busy, setBusy] = useState("");
  const [exporting, setExporting] = useState(false);
  const [sparkle, setSparkle] = useState<{ top: number; left: number } | null>(null);
  const [organizer, setOrganizer] = useState<NoteSelection | null>(null);
  const [topics, setTopics] = useState<NoteTopic[]>([]);
  const [topicFocus, setTopicFocus] = useState<string | null>(null);
  const [topicsBusy, setTopicsBusy] = useState(false);
  const [topicsError, setTopicsError] = useState<string | null>(null);
  const [topicsStartedAt, setTopicsStartedAt] = useState(0);
  const [topicsElapsed, setTopicsElapsed] = useState(0);
  const [highlightsOn, setHighlightsOn] = useState(readHighlightsOn);
  const highlightsOnRef = useRef(highlightsOn);
  highlightsOnRef.current = highlightsOn;
  const topicsAbort = useRef<AbortController | null>(null);
  const topicsOptOut = useRef(false);
  const topicsScanKey = useRef("");
  const topicsBusyRef = useRef(false);
  const topicsRetryRef = useRef(0);
  const slashRef = useRef<SlashState | null>(null);
  const slashIndexRef = useRef(0);
  const filteredRef = useRef<SlashItem[]>([]);
  const slashRange = useRef<{ from: number; to: number } | null>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  slashRef.current = slash;
  slashIndexRef.current = slashIndex;

  const initialHtml = useMemo(() => htmlFromLegacyNote(value), [docKey]);

  const clearSlashText = useCallback((ed: Editor) => {
    const range = slashRange.current;
    slashRange.current = null;
    setSlash(null);
    safeDeleteRange(ed, range);
  }, []);

  const insertFiles = useCallback(async (ed: Editor, files: File[]) => {
    for (const file of files) {
      try {
        setBusy(`Uploading ${file.name}…`);
        const uploaded = await uploadMedia(file);
        if (isVideoFile(file)) {
          ed.chain().focus().setVideoBlock({ src: uploaded.url, kind: "file" }).run();
        } else if (isImageFile(file)) {
          ed.chain().focus().setImage({ src: uploaded.url, alt: file.name }).run();
        }
      } catch (err) {
        setBusy(err instanceof Error ? err.message : "Upload failed");
        return;
      }
    }
    setBusy("");
  }, []);

  const runClip = useCallback(
    async (ed: Editor, start: string, end: string) => {
      if (!clip) return;
      setBusy(`Clipping ${start}–${end}…`);
      try {
        const media = await clip.onClip(start, end, (text) => setBusy(text));
        if (!ed.isDestroyed) {
          ed.chain()
            .focus()
            .setVideoBlock({
              src: media.src,
              kind: "file",
              originUrl: media.originUrl,
              startSeconds: media.startSeconds,
              endSeconds: media.endSeconds,
            })
            .run();
        }
        setBusy("");
      } catch (err) {
        setBusy(err instanceof Error ? err.message : "Clip failed");
      }
    },
    [clip],
  );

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
      Placeholder.configure({ placeholder }),
      TableKit.configure({
        table: { resizable: true, renderWrapper: true },
      }),
      TableChrome,
      TaskList,
      TaskItem.configure({ nested: true }),
      VideoBlock,
      FrameMoveBlock,
      OrganizeHighlight,
      TopicHighlight,
      RedMark,
      ArrowType,
    ],
    [placeholder],
  );

  const editor = useEditor({
    immediatelyRender: false,
    extensions,
    content: initialHtml || "",
    editorProps: {
      attributes: {
        class: "notepad__doc",
        "aria-label": label,
        spellcheck: "true",
      },
    },
    onUpdate: ({ editor: next }) => {
      const html = next.getHTML();
      queueMicrotask(() => onChangeRef.current(html));
    },
  });

  const openVideo = useCallback(() => {
    const args = slashRef.current?.args ?? "";
    if (editor) clearSlashText(editor);
    setVideoSeed(args);
    setVideoOpen(true);
  }, [editor, clearSlashText]);

  const openFrames = useCallback(() => {
    if (editor) clearSlashText(editor);
    setFramesOpen(true);
  }, [editor, clearSlashText]);

  const openReviewClips = useCallback(() => {
    if (editor) clearSlashText(editor);
    setReviewOpen(true);
  }, [editor, clearSlashText]);

  const applyTopicSpans = useCallback(
    (next: NoteTopic[], focusId: string | null) => {
      if (!editor) return;
      if (!highlightsOnRef.current) {
        clearTopicHighlights(editor);
        return;
      }
      setTopicHighlights(
        editor,
        next.flatMap((topic) =>
          topic.spans.map((span) => ({
            from: span.from,
            to: span.to,
            topicId: topic.id,
            colorIndex: topic.colorIndex,
          })),
        ),
        focusId,
      );
    },
    [editor],
  );

  function setNoteHighlights(on: boolean) {
    highlightsOnRef.current = on;
    setHighlightsOn(on);
    storeHighlightsOn(on);
  }

  const clearTopics = useCallback(() => {
    topicsOptOut.current = true;
    topicsAbort.current?.abort();
    topicsBusyRef.current = false;
    setTopics([]);
    setTopicFocus(null);
    setTopicsError(null);
    setTopicsBusy(false);
    if (editor) clearTopicHighlights(editor);
  }, [editor]);

  const scanTopics = useCallback((opts?: { fromSlash?: boolean; force?: boolean }) => {
    if (!editor) return;
    if (opts?.fromSlash) {
      topicsOptOut.current = false;
      clearSlashText(editor);
    }
    if (topicsOptOut.current && !opts?.force && !opts?.fromSlash) return;
    const passages = extractNotePassages(editor);
    if (passages.length < 2) {
      if (opts?.fromSlash) setTopicsError("Need a couple of notes on the page first.");
      return;
    }
    const key = passageFingerprint(passages);
    if (!opts?.force && !opts?.fromSlash && key === topicsScanKey.current) return;
    topicsAbort.current?.abort();
    const ac = new AbortController();
    topicsAbort.current = ac;
    topicsBusyRef.current = true;
    setTopicsStartedAt(Date.now());
    setTopicsElapsed(0);
    setTopicsBusy(true);
    setTopicsError(null);
    void scanNoteTopics(
      {
        passages: passages.map(({ id, text }) => ({ id, text })),
        main,
        opponent: fighterSlug,
      },
      ac.signal,
    )
      .then((res) => {
        if (ac.signal.aborted) return;
        const byId = new Map(passages.map((p) => [p.id, p]));
        const next: NoteTopic[] = (res.topics || []).map((topic, index) => ({
          id: topic.id || String(index),
          label: topic.label,
          colorIndex: index % TOPIC_COLORS.length,
          color: TOPIC_COLORS[index % TOPIC_COLORS.length],
          spans: (topic.passage_ids || [])
            .map((pid) => byId.get(pid))
            .filter((p): p is (typeof passages)[number] => Boolean(p))
            .map((p) => ({ from: p.from, to: p.to })),
        })).filter((topic) => topic.spans.length > 0);
        topicsScanKey.current = key;
        topicsRetryRef.current = 0;
        setTopics(next);
        setTopicFocus(null);
        applyTopicSpans(next, null);
        if (!next.length && opts?.fromSlash) setTopicsError("No repeated topics found on this page.");
      })
      .catch((err: unknown) => {
        if (ac.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) return;
        const message = err instanceof Error ? err.message : "Could not scan topics.";
        if (!opts?.fromSlash && /busy/i.test(message) && topicsRetryRef.current < 3) {
          topicsRetryRef.current += 1;
          window.setTimeout(() => {
            if (!topicsOptOut.current && !topicsBusyRef.current) scanTopics({ force: true });
          }, 2500);
          return;
        }
        setTopicsError(message);
      })
      .finally(() => {
        if (topicsAbort.current === ac) {
          topicsBusyRef.current = false;
          setTopicsBusy(false);
        }
      });
  }, [applyTopicSpans, clearSlashText, editor, fighterSlug, main]);

  const jumpTopic = useCallback(
    (id: string) => {
      if (!editor) return;
      const topic = topics.find((t) => t.id === id);
      const span = topic?.spans[0];
      if (!span) return;
      try {
        const coords = editor.view.coordsAtPos(span.from);
        window.scrollTo({ top: window.scrollY + coords.top - 140, behavior: "smooth" });
      } catch {
        /* range may be stale */
      }
    },
    [editor, topics],
  );

  const pickImage = useCallback(() => {
    if (editor) clearSlashText(editor);
    imageInputRef.current?.click();
  }, [editor, clearSlashText]);

  const items: SlashItem[] = useMemo(() => {
    if (!editor) return [];
    const run = (fn: () => void) => {
      clearSlashText(editor);
      fn();
    };
    return [
      {
        id: "text",
        label: "Text",
        hint: "Plain paragraph",
        aliases: ["text", "paragraph", "p"],
        group: "basic",
        icon: "text",
        run: () => run(() => editor.chain().focus().setParagraph().run()),
      },
      {
        id: "h1",
        label: "Heading 1",
        hint: "#",
        aliases: ["h1", "heading", "title"],
        group: "basic",
        icon: "h1",
        run: () => run(() => editor.chain().focus().toggleHeading({ level: 1 }).run()),
      },
      {
        id: "h2",
        label: "Heading 2",
        hint: "##",
        aliases: ["h2", "heading"],
        group: "basic",
        icon: "h2",
        run: () => run(() => editor.chain().focus().toggleHeading({ level: 2 }).run()),
      },
      {
        id: "h3",
        label: "Heading 3",
        hint: "###",
        aliases: ["h3", "heading"],
        group: "basic",
        icon: "h3",
        run: () => run(() => editor.chain().focus().toggleHeading({ level: 3 }).run()),
      },
      {
        id: "bullet",
        label: "Bullet list",
        hint: "-",
        aliases: ["bullet", "list", "ul"],
        group: "list",
        icon: "bullet",
        run: () => run(() => editor.chain().focus().toggleBulletList().run()),
      },
      {
        id: "numbered",
        label: "Numbered list",
        hint: "1.",
        aliases: ["numbered", "ol", "ordered"],
        group: "list",
        icon: "numbered",
        run: () => run(() => editor.chain().focus().toggleOrderedList().run()),
      },
      {
        id: "todo",
        label: "To-do list",
        hint: "[]",
        aliases: ["todo", "task", "check", "checkbox"],
        group: "list",
        icon: "todo",
        run: () => run(() => editor.chain().focus().toggleTaskList().run()),
      },
      {
        id: "quote",
        label: "Quote",
        hint: ">",
        aliases: ["quote", "blockquote"],
        group: "block",
        icon: "quote",
        run: () => run(() => editor.chain().focus().toggleBlockquote().run()),
      },
      {
        id: "code",
        label: "Code block",
        hint: "```",
        aliases: ["code", "pre"],
        group: "block",
        icon: "code",
        run: () => run(() => editor.chain().focus().toggleCodeBlock().run()),
      },
      {
        id: "divider",
        label: "Divider",
        hint: "---",
        aliases: ["divider", "hr", "line", "horizontal"],
        group: "block",
        icon: "divider",
        run: () => run(() => editor.chain().focus().setHorizontalRule().run()),
      },
      {
        id: "table",
        label: "Table",
        hint: "3 × 3",
        aliases: ["table", "grid"],
        group: "block",
        icon: "table",
        run: () => run(() => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()),
      },
      {
        id: "image",
        label: "Image",
        hint: "Upload",
        aliases: ["image", "img", "photo", "picture"],
        group: "media",
        icon: "image",
        run: pickImage,
      },
      {
        id: "video",
        label: "Video",
        hint: "Link, Discord, or upload",
        aliases: ["video", "vod", "youtube", "twitch", "discord"],
        group: "media",
        icon: "video",
        run: openVideo,
      },
      {
        id: "framedata",
        label: "Frame data",
        hint: "Character → move",
        aliases: ["framedata", "frames", "frame", "ufd", "move", "hitbox"],
        group: "media",
        icon: "framedata",
        run: openFrames,
      },
      {
        id: "topics",
        label: "Highlight topics",
        hint: "Rescan topic colors",
        aliases: ["topics", "highlights", "highlight", "similar", "colors", "scan"],
        group: "block",
        icon: "topics",
        run: () => scanTopics({ fromSlash: true, force: true }),
      },
      ...(reviewClipsFrom
        ? [
            {
              id: "from-vod",
              label: "From review",
              hint: "VOD clip",
              aliases: ["from-vod", "fromvod", "review", "reviews", "vodclip", "clips"],
              group: "media" as const,
              icon: "from-vod",
              run: openReviewClips,
            },
          ]
        : []),
      ...(clip
        ? [
            {
              id: "clip",
              label: "Clip",
              hint: (() => {
                const parsed = parseClipCommand(slash?.args ?? slash?.query ?? "");
                return parsed ? `${parsed.start}–${parsed.end}` : "1:23 1:45";
              })(),
              aliases: ["clip"],
              group: "media" as const,
              icon: "clip",
              run: () => {
                const parsed = parseClipCommand(slashRef.current?.args ?? slashRef.current?.query ?? "");
                if (!parsed) {
                  setBusy("Type /clip 1:23 1:45");
                  return;
                }
                clearSlashText(editor);
                void runClip(editor, parsed.start, parsed.end);
              },
            },
          ]
        : []),
      {
        id: "row-after",
        label: "Add row below",
        hint: "Table",
        aliases: ["row", "addrow"],
        group: "table",
        icon: "row",
        when: () => editor.isActive("table"),
        run: () => run(() => editor.chain().focus().addRowAfter().run()),
      },
      {
        id: "col-after",
        label: "Add column",
        hint: "Table",
        aliases: ["column", "col", "addcol"],
        group: "table",
        icon: "column",
        when: () => editor.isActive("table"),
        run: () => run(() => editor.chain().focus().addColumnAfter().run()),
      },
      {
        id: "del-row",
        label: "Delete row",
        hint: "Table",
        aliases: ["deleterow"],
        group: "table",
        icon: "row",
        when: () => editor.isActive("table"),
        run: () => run(() => editor.chain().focus().deleteRow().run()),
      },
      {
        id: "del-col",
        label: "Delete column",
        hint: "Table",
        aliases: ["deletecol", "deletecolumn"],
        group: "table",
        icon: "column",
        when: () => editor.isActive("table"),
        run: () => run(() => editor.chain().focus().deleteColumn().run()),
      },
      {
        id: "del-table",
        label: "Delete table",
        hint: "Table",
        aliases: ["deletetable"],
        group: "table",
        icon: "table",
        when: () => editor.isActive("table"),
        run: () => run(() => editor.chain().focus().deleteTable().run()),
      },
    ];
  }, [
    editor,
    openVideo,
    openFrames,
    openReviewClips,
    pickImage,
    clearSlashText,
    clip,
    reviewClipsFrom,
    slash?.args,
    slash?.query,
    runClip,
    scanTopics,
  ]);

  const filtered = useMemo(() => {
    const available = items.filter((item) => !item.when || item.when());
    if (!slash) return available;
    const commandWord = (slash.command || slash.query.split(/\s+/)[0] || "").toLowerCase();
    if (!commandWord) return available;
    return available.filter(
      (item) =>
        item.label.toLowerCase().includes(commandWord) ||
        item.aliases.some((alias) => alias.startsWith(commandWord) || alias.includes(commandWord)),
    );
  }, [items, slash, inTable]);

  filteredRef.current = filtered;

  const grouped = useMemo(() => {
    return GROUP_ORDER.map((group) => ({
      group,
      items: filtered.filter((item) => item.group === group),
    })).filter((section) => section.items.length > 0);
  }, [filtered]);

  useEffect(() => {
    setSlashIndex(0);
  }, [slash?.query, inTable]);

  useEffect(() => {
    if (!editor) return;
    const ed = editor;

    function syncSlash() {
      setInTable(ed.isActive("table"));
      const found = slashAtCursor(ed);
      if (!found) {
        setSlash(null);
        slashRange.current = null;
        return;
      }
      slashRange.current = { from: found.from, to: found.to };
      try {
        const coords = ed.view.coordsAtPos(found.from);
        const menuH = 320;
        const flip = coords.bottom + menuH > window.innerHeight - 12;
        setSlash({
          query: found.query,
          command: found.command,
          args: found.args,
          from: found.from,
          to: found.to,
          top: flip ? coords.top - 8 : coords.bottom + 8,
          left: Math.min(Math.max(12, coords.left), window.innerWidth - 300),
          flip,
        });
      } catch {
        setSlash(null);
        slashRange.current = null;
      }
    }

    const onPaste = (event: ClipboardEvent) => {
      const files = filesFromDataTransfer(event.clipboardData).filter(
        (file) => isImageFile(file) || isVideoFile(file),
      );
      if (files.length === 0) return;
      event.preventDefault();
      void insertFiles(ed, files);
    };

    const onDrop = (event: DragEvent) => {
      const files = filesFromDataTransfer(event.dataTransfer).filter(
        (file) => isImageFile(file) || isVideoFile(file),
      );
      if (files.length === 0) return;
      event.preventDefault();
      void insertFiles(ed, files);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      const menu = slashRef.current;
      const options = filteredRef.current;
      if (!menu || options.length === 0) return;
      if (event.key === "ArrowDown") {
        event.preventDefault();
        event.stopPropagation();
        setSlashIndex((i) => (i + 1) % options.length);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        event.stopPropagation();
        setSlashIndex((i) => (i - 1 + options.length) % options.length);
      } else if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        event.stopPropagation();
        options[slashIndexRef.current]?.run();
      } else if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setSlash(null);
      }
    };

    ed.on("selectionUpdate", syncSlash);
    ed.on("update", syncSlash);
    const dom = ed.view.dom;
    dom.addEventListener("paste", onPaste);
    dom.addEventListener("drop", onDrop);
    dom.addEventListener("keydown", onKeyDown, true);
    return () => {
      ed.off("selectionUpdate", syncSlash);
      ed.off("update", syncSlash);
      dom.removeEventListener("paste", onPaste);
      dom.removeEventListener("drop", onDrop);
      dom.removeEventListener("keydown", onKeyDown, true);
    };
  }, [editor, insertFiles]);

  useEffect(() => {
    if (!editor) return;
    const ed = editor;
    const dragging = { current: false };

    function placeSparkle() {
      if (dragging.current || slashRef.current) {
        setSparkle(null);
        return;
      }
      const sel = readNoteSelection(ed);
      if (!sel) {
        setSparkle(null);
        return;
      }
      try {
        const start = ed.view.coordsAtPos(sel.from);
        const end = ed.view.coordsAtPos(sel.to);
        const top = Math.max(8, Math.min(start.top, end.top) - 42);
        const mid = (start.left + end.left) / 2;
        setSparkle({
          top,
          left: Math.min(Math.max(12, mid - 58), window.innerWidth - 150),
        });
      } catch {
        setSparkle(null);
      }
    }

    function onMouseDown() {
      dragging.current = true;
    }

    function onMouseUp() {
      dragging.current = false;
      placeSparkle();
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setSparkle(null);
    }

    ed.on("selectionUpdate", placeSparkle);
    ed.on("update", placeSparkle);
    const dom = ed.view.dom;
    dom.addEventListener("mousedown", onMouseDown);
    window.addEventListener("mouseup", onMouseUp);
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("scroll", placeSparkle, true);
    return () => {
      ed.off("selectionUpdate", placeSparkle);
      ed.off("update", placeSparkle);
      dom.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("mouseup", onMouseUp);
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("scroll", placeSparkle, true);
    };
  }, [editor]);

  useEffect(() => {
    if (organizer) setSparkle(null);
  }, [organizer]);

  useEffect(() => {
    if (!editor) return;
    editor.setEditable(!organizer);
    setOrganizeHighlight(editor, organizer ? { from: organizer.from, to: organizer.to } : null);
    return () => {
      if (!editor.isDestroyed) {
        editor.setEditable(true);
        setOrganizeHighlight(editor, null);
      }
    };
  }, [editor, organizer]);

  useEffect(() => {
    applyTopicSpans(topics, topicFocus);
  }, [applyTopicSpans, highlightsOn, topics, topicFocus]);

  useEffect(() => {
    if (!topicsBusy) return;
    const id = window.setInterval(() => setTopicsElapsed((Date.now() - topicsStartedAt) / 1000), 120);
    return () => window.clearInterval(id);
  }, [topicsBusy, topicsStartedAt]);

  useEffect(() => {
    if (organizer) {
      topicsAbort.current?.abort();
      topicsBusyRef.current = false;
      setTopicsBusy(false);
    }
  }, [organizer]);

  useEffect(() => {
    if (!editor || organizer) return;
    const id = window.setTimeout(() => scanTopics(), 350);
    return () => window.clearTimeout(id);
  }, [editor, organizer, docKey, scanTopics]);

  useEffect(() => () => topicsAbort.current?.abort(), []);

  useEffect(() => {
    document.querySelector<HTMLElement>(".slash-menu button.is-active")?.scrollIntoView({ block: "nearest" });
  }, [slashIndex, slash?.query]);

  function insertVideo(video: ParsedVideo) {
    if (!editor) return;
    editor
      .chain()
      .focus()
      .setVideoBlock({
        src: video.src,
        kind: video.kind,
        originUrl: watchUrl(video.kind, video.src),
        startSeconds: video.startSeconds,
      })
      .run();
    setVideoOpen(false);
    setVideoSeed("");
  }

  function insertImageFromVideo(src: string, name: string) {
    if (!editor) return;
    editor.chain().focus().setImage({ src, alt: name }).run();
    setVideoOpen(false);
    setVideoSeed("");
  }

  function insertFrameMove(embed: FrameMoveEmbed) {
    if (!editor) return;
    editor.chain().focus().setFrameMoveBlock(embed).run();
    setFramesOpen(false);
  }

  function insertReviewClip(clip: ReviewClip) {
    if (!editor) return;
    editor
      .chain()
      .focus()
      .setVideoBlock({
        src: clip.src,
        kind: clip.kind,
        width: clip.width,
        originUrl: clip.originUrl,
        startSeconds: clip.startSeconds,
        endSeconds: clip.endSeconds,
      })
      .run();
    setReviewOpen(false);
  }

  async function exportNote() {
    if (!editor || exporting) return;
    setExporting(true);
    try {
      await downloadNotePdf({
        html: editor.getHTML(),
        title: label,
        originUrl: exportOriginUrl,
      });
    } catch (err) {
      setBusy(err instanceof Error ? err.message : "Export failed");
    } finally {
      setExporting(false);
    }
  }

  function tableAction(fn: () => void) {
    return (event: MouseEvent) => {
      event.preventDefault();
      fn();
    };
  }

  let optionOffset = 0;

  return (
    <div className={`notepad-shell${organizer ? " is-organizing" : ""}${compact ? " notepad-shell--compact" : ""}`}>
    <div className={`notepad${compact ? " notepad--compact" : ""}`}>
      <span className="visually-hidden">{label}</span>
      {inTable && editor ? (
        <div className="table-bar" role="toolbar" aria-label="Table">
          <button type="button" onMouseDown={tableAction(() => editor.chain().focus().addRowAfter().run())}>
            Row
          </button>
          <button type="button" onMouseDown={tableAction(() => editor.chain().focus().addColumnAfter().run())}>
            Column
          </button>
          <span className="table-bar__sep" />
          <button type="button" onMouseDown={tableAction(() => editor.chain().focus().deleteRow().run())}>
            Delete row
          </button>
          <button type="button" onMouseDown={tableAction(() => editor.chain().focus().deleteColumn().run())}>
            Delete column
          </button>
          <button
            type="button"
            className="is-danger"
            onMouseDown={tableAction(() => editor.chain().focus().deleteTable().run())}
          >
            Delete table
          </button>
        </div>
      ) : null}
      <NoteTopicsBar
        topics={topics}
        focusId={topicFocus}
        busy={topicsBusy}
        elapsed={topicsElapsed}
        error={topicsError}
        onFocus={setTopicFocus}
        onClear={clearTopics}
        onJump={jumpTopic}
        highlightsOn={highlightsOn}
        onHighlightsChange={setNoteHighlights}
      />
      <EditorContent editor={editor} />

      {slash && filtered.length > 0 ? (
        <div
          className={`slash-menu${slash.flip ? " is-flip" : ""}`}
          style={{ top: slash.top, left: slash.left }}
          role="listbox"
          aria-label="Commands"
        >
          <p className="slash-menu__title">{slash.query ? `“${slash.query}”` : "Commands"}</p>
          {grouped.map((section) => {
            const start = optionOffset;
            optionOffset += section.items.length;
            return (
              <div key={section.group} className="slash-menu__group">
                <p className="slash-menu__group-label">{GROUP_LABEL[section.group]}</p>
                {section.items.map((item, i) => {
                  const index = start + i;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={index === slashIndex}
                      className={index === slashIndex ? "is-active" : ""}
                      onMouseDown={(event) => {
                        event.preventDefault();
                        item.run();
                      }}
                    >
                      <span className="slash-menu__icon">
                        <SlashIcon name={item.icon} />
                      </span>
                      <span className="slash-menu__copy">
                        <span>{item.label}</span>
                        <em>{item.hint}</em>
                      </span>
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      ) : null}

      {sparkle && !organizer
        ? createPortal(
            <button
              type="button"
              className="note-sparkle"
              style={{ top: sparkle.top, left: sparkle.left }}
              aria-label="Organize notes"
              onMouseDown={(event) => {
                event.preventDefault();
                event.stopPropagation();
                if (!editor) return;
                const sel = readNoteSelection(editor);
                if (sel) setOrganizer(sel);
              }}
            >
              <SparkleIcon />
              Organize
            </button>,
            document.body,
          )
        : null}

      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file && editor) void insertFiles(editor, [file]);
        }}
      />

      <VideoInsertDialog
        open={videoOpen}
        initialUrl={videoSeed}
        onClose={() => {
          setVideoOpen(false);
          setVideoSeed("");
        }}
        onInsert={insertVideo}
        onInsertImage={insertImageFromVideo}
      />
      <FrameDataInsertDialog
        open={framesOpen}
        preferredSlug={fighterSlug}
        onClose={() => setFramesOpen(false)}
        onInsert={insertFrameMove}
      />
      {reviewClipsFrom ? (
        <ReviewClipDialog
          open={reviewOpen}
          storeId={reviewClipsFrom}
          onClose={() => setReviewOpen(false)}
          onInsert={insertReviewClip}
        />
      ) : null}

      <p className="notepad__hint">
        Type <kbd>/</kbd> for commands · highlight text to organize · topics highlight automatically · <kbd>/framedata</kbd>
        {reviewClipsFrom ? (
          <>
            {" "}
            · <kbd>/from-vod</kbd>
          </>
        ) : null}
        {clip ? (
          <>
            {" "}
            · <kbd>/clip</kbd> 1:23 1:45
          </>
        ) : null}
        {busy ? <span className="notepad__busy">{busy}</span> : null}
        <button
          type="button"
          className="notepad__export"
          disabled={exporting}
          onClick={() => void exportNote()}
        >
          {exporting ? "Building PDF…" : "Export PDF"}
        </button>
      </p>
    </div>
    {organizer && editor ? (
      <NotesOrganizer
        key={`${organizer.from}-${organizer.to}`}
        selection={organizer}
        main={main}
        opponent={fighterSlug}
        onDecline={() => setOrganizer(null)}
        onAppend={(html) => {
          applyNoteHtml(editor, html, organizer, "append");
          setOrganizer(null);
        }}
        onReplace={(html) => {
          applyNoteHtml(editor, html, organizer, "replace");
          setOrganizer(null);
        }}
      />
    ) : null}
    </div>
  );
}
