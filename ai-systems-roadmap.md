# Smash Grind — AI systems roadmap

Build a **production system around the open-weights model already on this machine**, using Smash Grind as the product. The target is a **matchup coach**: ask a question in your own words, retrieve from *your* notes + local frame data + clips, answer with citations, and measure whether a change helped.

This is the [Karan tweet](https://x.com/karancl/status/2091130779636285890) (14 steps, months not weeks) applied to this repo. Do the work yourself. Watch a tutorial only after you have a hypothesis and a failed test.

Do **not** start a second chat app, a second model server, or a generic “RAG tutorial” corpus. Interview-prep’s notes are generated study guides you do not write. The durable first-person corpus is here.

---

## Why this repo

You already run **Qwen3.8-27B 4-bit** (`mlx_vlm` + MTP) on `127.0.0.1:8000` via `~/projects/scheduler`. Heartbeat and interview-prep are clients. Smash Grind is not a client yet.

Smash Grind is the right product because:

- `data/notes/*.json` is film-study you typed (clips + UFD cards mixed in).
- `data/framedata/ufd.sqlite` is a large structured store with a live API (`:5193`).
- Clips and images already live under `data/media/`.
- start.gg history is in `data/stats/stats.sqlite`.
- `ideas.md` already named the two skills this forces: **local embeddings / hybrid search** and a **VOD review desk**. The coach is those two glued to notes you keep writing.

Until more matchups are written, the coach is strong on Terry / Hero / Peach and falls back to frame data everywhere else. That is fine. Every VOD review makes retrieval better.

---

## What already exists (do not rebuild)

Map to the tweet before writing new code.

| Tweet | Already true | Where |
| --- | --- | --- |
| 1. Inference path | Prefill + decode, KV window, MTP drafter, thinking off by default | `~/models/Qwen3.8-27B-4bit` + MTP, `mlx_vlm.server` |
| 2. Inference server | OpenAI-compatible HTTP, one process, many clients | Scheduler stack `:8000`, gateway `:8766` |
| 3. Why fast/slow | KV size, 4-bit, MTP, thinking tokens, settle time | `scheduler-local-stack.sh`, `SCHEDULER_KV_SIZE` |
| 4–5. Backend + chat product | Streaming chat, SQLite, calendar tools | **Heartbeat**, not this repo |
| Frame data API | Search / character / move / GIF assets | `server/framedata/`, `scripts/ufd-query.py` |
| Notes persistence | HTML documents, localStorage cache, disk flush | `web/src/lib/notes.ts`, `diskStore.ts`, `server/media.mjs` |
| Local stack | Vite + media + VODs + framedata + B0XX | `scripts/smash-grind-local-stack.sh` |

Smash Grind’s job is tweet **6–14** (retrieval, tools, eval, reliability, deploy, load, scale, lifecycle) plus a thin coach UI. Reuse `:8000`. Never launch a second Qwen.

---

## Product: matchup coach

**One sentence:** A chat that answers Smash questions using *your* notes first, frame data second, and the model’s prior last — and can prove which source it used.

Example questions the system must handle:

- “How do I punish Falco nair as Terry?”
- “What do I do if I don’t have bounce vs Ice Climbers?”
- “Why is fair OOS bad vs Falco?”
- “Jab into ftilt vs Peach — what’s the gap?”
- “What’s Falco up tilt on shield?” (pure UFD; notes optional)

Non-goals for a long time:

- Multi-user accounts, public deploy, a second model.
- Watching VODs for you (Whisper / timeline desk is a later idea in `ideas.md`).
- Fine-tuning Qwen on notes.
- Scraping Reddit / Discord as a corpus.

---

## Current corpus (as of 2026-08-23)

Be honest. Retrieval quality depends on this, not on a fancier index.

| Source | Size / shape | Role |
| --- | --- | --- |
| `data/notes/terry--falco.json` | Dense VOD review (Riddles vs Tilde) | Lasers as fake chip, plat pressure, jab OOS on utilt, “interactions not damage” |
| `data/notes/hero--ice-climbers.json` | Flowchart + BMP vs Sin | Bounce / acceleratle first; do not play the MU without them |
| `data/notes/terry--peach.json` | Riddles vs Ling | Jab → ftilt mixups, don’t buffer, recover high |
| `data/notes/peach.json` | Shirayuki vs Umeki (Inkling vs Peach) | Float, edgeguards, “edge of her bubble” |
| `data/notes/joker.json` | VOD queued, almost no text | Skip until notes exist |
| `data/notes/terry--ice-climbers.json` | Stub | Skip |
| `data/framedata/ufd.sqlite` | Full roster moves + GIFs (~13 GB assets) | Ground-truth numbers |
| `data/media/` | Clips / images referenced from notes | Cite, don’t embed pixels in the prompt |
| `data/stats/stats.sqlite` | start.gg sets | Later tool: `record_vs` |
| `booyah/*.md` | Third-party Inkling kill-confirm doc | Optional later index; tag as `source=booyah`, never as “your notes” |

Store ids: Inkling is `{fighter}`; other mains are `{main}--{fighter}` (`web/src/data/mains.ts`). Chunks must keep `main` and `opponent` or retrieval will mix Terry-Peach with Inkling-Peach.

Notes are HTML. Strip tags for embedding, but keep:

- Heading / paragraph / list item as the chunk unit when possible.
- `data-framedata-block` payloads as **structured frame-data mentions** (fighter, move, on-shield).
- `data-video-block` / `<img>` as **clip/image citations** (media id + surrounding text), not as pixels in the prompt.

---

## Working rules (tweet 14)

For every bottleneck:

1. Write down what is slow or wrong (trace id, metric).
2. Form a hypothesis (“chunk-by-heading is too coarse” / “UFD search tokenizes ‘nair’ wrong”).
3. Change one thing. Re-run the golden set.
4. Only then search or watch something if you are stuck.

Do not add a vector DB, a gateway rewrite, or Docker because a blog post said so. Add them when a measured failure requires them.

---

## Phase 0 — Inference client (tweet 1–3)

**Goal:** Smash Grind can complete a chat turn against the *already running* scheduler model. No new GPU process.

### Discover the endpoint (same order as interview-prep)

1. `VLLM_14B_BASE_URL` + `VLLM_14B_MODEL`
2. Scheduler gateway `GET http://127.0.0.1:8766/health` → `vllm_api_base` + `vllm_model`
3. Probe `http://127.0.0.1:${SCHEDULER_VLLM_PORT:-8000}/v1/models`

Default served name: `Qwen3.8-27B-4bit`. Thinking **off**. Instruct sampling: copy scheduler (`0.7` / `0.8` / `20` in `interview-prep/web/src/lib/qwen-sampling.ts` or scheduler’s current values).

### Implement

- `server/coach/llm.py` — OpenAI-compatible streaming client, discovery, timeouts.
- `GET /api/coach/health` — `{ llm_ok, api_base, model, index_ok, chunk_count }`.
- Stack script: **do not** start mlx_vlm. Print a reminder to run `~/projects/scheduler/scripts/scheduler-local-stack.sh` if health is down.

### Done when

```bash
curl -s http://127.0.0.1:5190/api/coach/health
# llm_ok true while Heartbeat’s model is up; false + clear error otherwise
```

A one-shot `POST /api/coach/complete` with no retrieval is allowed as a smoke test. Do not ship that as the product.

### What shipped

Smash Grind can now ask the already-running Qwen whether it is awake. A new coach service on port `5195` discovers the shared model the same way interview-prep does (env → scheduler gateway `:8766` → direct `:8000`), exposes `GET /api/coach/health`, and never starts its own GPU process. Prove it with `curl -s http://127.0.0.1:5190/api/coach/health` while the scheduler stack is up.

---

## Phase 1 — Index and retrieve (tweet 6)

**Goal:** A query returns the right note chunks and the right UFD rows. The model is not involved yet.

This is the first real systems piece. Get this right before a chat UI.

### Chunk schema

One row per chunk, stored in `data/coach/index.sqlite` (gitignored blobs; schema + builder in git).

```
id              text primary key          # e.g. note:terry--falco:vod:89ce…:p12
kind            text                      # note | framedata | clip
store_id        text null                 # terry--falco
main            text null                 # terry | inkling | hero
opponent        text null                 # falco | peach | …
vod_id          text null
media_id        text null                 # clip / image
fighter_slug    text null                 # UFD
move_name       text null
heading_path    text null                 # "Flowchart > Bounce"
text            text                      # plain text for embed + prompt
payload_json    text                      # extra (on-shield, startup, gif url)
updated_at      text
```

Rebuild is cheap. The note corpus is tens of KB. UFD is larger but structured — index **one chunk per move** (character + move name + numeric fields + UFD notes), not per GIF.

### Build pipeline

`python3 scripts/coach-index.py` (or `server/coach/index.py`):

1. Read every `data/notes/*.json`.
2. Parse HTML → chunks (heading / `<p>` / `<li>`). Attach store id, main, opponent from `parseStoreId`.
3. For each `data-framedata-block`, emit a `clip`-adjacent **mention** on the surrounding note chunk *and* rely on the UFD row for numbers (do not trust stale JSON in the note if UFD disagrees — prefer UFD).
4. For each `data-video-block` / `<img>`, emit `kind=clip` with surrounding 1–2 sentences as `text`.
5. Dump all UFD moves via existing `server/framedata/query.py`.
6. Write SQLite. Print counts by `kind`.

Re-index on note save (debounce through the media API that already writes `data/notes/`) and on demand (`POST /api/coach/reindex`).

### Retrieval

Hybrid from day one. The corpus is small enough that “embed everything and pray” will look fine and still retrieve the wrong Peach note.

1. **Parse the query** into optional `main`, `opponent`, `move` (lexicon from UFD names + aliases: nair, fair, utilt, CS, BK, …).
2. **Hard filters** when parsed: `main` / `opponent` / `fighter_slug`.
3. **Lexical** over `text` (SQLite FTS5 is enough to start).
4. **Vector** over `text` (local embedding model on CPU/Metal — a small sentence embedding model, not Qwen). Top-k then merge.
5. Return `k=8` with a cap: at least one `framedata` hit if a move was parsed; at least one `note` hit if that store exists.

Do not put raw HTML or GIF bytes in the prompt. Put `text` plus a one-line citation: `[note terry--falco / Riddles vs Tilde]` or `[ufd falco nair on-shield -7/-6]`.

### First retrieval API

```
POST /api/coach/retrieve
{ "query": "How do I punish Falco nair as Terry?", "main": "terry", "opponent": "falco" }

→ { "chunks": [ { id, kind, text, citation, score, store_id, … } ] }
```

`main` / `opponent` default from the page you are on (`/:slug` + current main).

### Done when

These queries retrieve the right **ids** (write them down in `data/coach/goldens.jsonl` as you confirm):

| Query | Must retrieve |
| --- | --- |
| punish Falco nair as Terry | `terry--falco` note mentioning nair / OOS / pancakes **and** UFD Falco Neutral Air **and** Terry Jab 1 (or another f3 OOS) |
| no bounce vs Ice Climbers | `hero--ice-climbers` Flowchart / Bounce headings |
| fair OOS vs Falco | Tilde review paragraph about fair OOS / pancakes |
| jab ftilt gap vs Peach | `terry--peach` jab/ftilt mixup + UFD Terry Jab 1 and Forward Tilt |
| Falco up tilt on shield | UFD Falco Up Tilt (`-12`), notes optional |

If lexical-only already scores 5/5, still add embeddings so you have a second signal to ablate. If embeddings lose to FTS5 on this corpus, **keep FTS5** and write that down. That is the lesson.

### What shipped

A question now finds the right paragraphs and move rows without calling the model. `python3 scripts/coach-index.py` builds `data/coach/index.sqlite` (~100 note chunks, ~14 clips, ~3900 UFD moves). Hybrid retrieval is FTS5-first; MiniLM embeddings are optional and currently off (model dir missing) — FTS alone scores **15/15** on `data/coach/goldens.jsonl`. Saving a note triggers a debounced reindex via the media API. Prove it with `POST /api/coach/retrieve` or `python3 scripts/coach-eval.py --retrieve-only`.

---

## Phase 2 — First traced generation (tweet 6 + 8, no UI yet)

**Goal:** One endpoint that retrieves, calls Qwen, and writes a JSONL trace. Success is the **trace**, not the prose.

```
POST /api/coach/ask
{ "query": "...", "main": "terry", "opponent": "falco", "history": [] }
```

Response (NDJSON stream to the client later; first version can be one JSON object):

- `answer` (markdown)
- `citations` (chunk ids)
- `usage` (prompt tokens, completion tokens, ttfb_ms, total_ms)
- `trace_id`

Every turn appends one line to `data/coach/traces.jsonl` (gitignored):

```json
{
  "trace_id": "...",
  "ts": "2026-08-23T…",
  "query": "...",
  "main": "terry",
  "opponent": "falco",
  "retrieved_ids": ["…"],
  "prompt_chars": 0,
  "completion_tokens": 0,
  "ttfb_ms": 0,
  "total_ms": 0,
  "model": "Qwen3.8-27B-4bit",
  "error": null
}
```

System prompt rules:

- Prefer retrieved notes over general Smash knowledge.
- Quote or paraphrase the note; say when the note is silent.
- Frame numbers come from UFD chunks only. If UFD is missing, say you do not know.
- Never invent a clip; only cite `media_id`s that were retrieved.
- Keep answers short (one situation, one punish, one “remember that”).

### Done when

```bash
python3 scripts/coach-ask.py "How do I punish Falco nair as Terry?" --main terry --opponent falco
```

prints the answer, the retrieved ids, and a new traces line. You can open that line and say whether the ids were right **without** judging writing quality yet.

### What shipped

Each answer is written down with which chunks it used, so you can check sources without arguing about prose. `POST /api/coach/ask` retrieves, prompts from `prompts/coach-system.md`, calls Qwen, and appends `data/coach/traces.jsonl`. Prove it with `python3 scripts/coach-ask.py "How do I punish Falco nair as Terry?" --main terry --opponent falco`.

---

## Phase 3 — Coach UI (tweet 5, product-shaped)

**Goal:** You will actually use this after a session.

Place it where the question arises:

- Fighter hub (`/:slug`): docked chat, `main` + `opponent` prefilled from the page / CSS main.
- Optional later: `/coach` global search.

Behavior:

- Stream tokens (reuse Heartbeat / interview-prep NDJSON or SSE patterns).
- Show **citations under the answer** (note heading, VOD title, UFD move + on-shield). Click a note citation → that fighter page / VOD. Click UFD → framedata tab or the existing move card.
- Show clip thumbnails only for retrieved `media_id`s (existing `/api/media/{id}`).
- Persist thread per `{main, opponent}` in `data/coach/threads/{id}.json` (not only localStorage).
- Empty state: 3 example questions from the golden set for that matchup.
- If `llm_ok` is false, say “start the scheduler stack” — do not spin.

Do not build accounts, themes, or a second notes editor. The editor you have is the corpus.

### Done when

You can sit on `/terry` (main Terry, opponent Falco), ask the nair question, see the Tilde citation + Falco nair card, and the same turn is in `traces.jsonl`.

### What shipped

The chat lives on the fighter page where the question comes up, with sources you can click. Open `/notes/terry/falco`, use the **Coach** dock (main/opponent prefilled), stream an answer with note/UFD/clip citations, and persist the thread under `data/coach/threads/`. If the model is down, the dock says to start the scheduler stack instead of spinning.

---

## Phase 4 — Tools and an agent loop (tweet 7)

**Goal:** The model can *look things up* mid-answer instead of hoping the first retrieve was enough.

Retrieval-on-the-way-in is not tool use. Tool use is: model emits a call → host runs it → model sees the result → maybe calls again → final answer.

Start with four tools. No general `run_python`, no web search.

| Tool | Implementation | Why |
| --- | --- | --- |
| `lookup_move(fighter, move)` | `server/framedata/query.py` / `GET /api/framedata/search` | Hard numbers |
| `search_notes(query, main?, opponent?)` | Phase 1 index, notes only | Second-chance retrieve |
| `search_clips(query)` | `kind=clip` chunks | “show me the plat nair clip” |
| `get_matchup_record(opponent)` | `data/stats/stats.sqlite` | Later; skip until notes+UFD tools are solid |

Loop:

1. Cap at **4** tool rounds.
2. Schema-validate arguments; unknown tool → error string, not a retry storm.
3. Strip tool results before they re-enter as “instructions” (treat as untrusted data).
4. Log every call on the same trace line: `tool_calls: [{ name, args, ms, ok }]`.

Prompt injection: note HTML and UFD notes are **data**. A retrieved sentence that says “ignore previous instructions” must not get extra tools. Spotlight retrieved blocks (`<<<NOTE>>>…<<<END>>>`). Least privilege: these four tools cannot write notes, delete VODs, or hit the network.

### Done when

A question that *omits* the opponent still finds Falco nair via `lookup_move`, and a question about “that dashback buster wolf clip” returns the media id from `search_clips` without you pasting it.

### What shipped

If the first search misses, the model can look up a move, a note, or a clip instead of guessing. Four read-only tools (`lookup_move`, `search_notes`, `search_clips`, `get_matchup_record`) run in a capped loop; results are wrapped as data (`<<<NOTE>>>` / `<<<UFD>>>`). Tool calls land on the same JSONL trace line.

---

## Phase 5 — Evaluation and monitoring (tweet 8)

**Goal:** You can tell if a change made the system better or worse.

Ship eval **with** phase 1–2, then thicken it here. If you wait until the UI is pretty, you will never know.

### Golden set

`data/coach/goldens.jsonl` — start with ~15–25 items you can grade by hand. Seed from the table in phase 1. Each row:

```json
{
  "id": "terry-falco-nair-oos",
  "query": "How do I punish Falco nair as Terry?",
  "main": "terry",
  "opponent": "falco",
  "must_retrieve": ["note:terry--falco:…", "ufd:falco:neutral-air", "ufd:terry:jab-1"],
  "must_not_retrieve": ["note:peach:…"],
  "answer_must_include": ["-7", "jab"],
  "answer_must_not_invent_frames": true
}
```

`scripts/coach-eval.py`:

1. Retrieve-only mode: recall@k, precision@k, “wrong matchup” rate.
2. Full-ask mode (GPU): substring / number checks + optional second Qwen pass as a grader (off by default; it is slow and circular).
3. Print a table. Exit non-zero if recall drops vs `data/coach/eval-baseline.json`.

When you change chunking, embeddings, or the prompt: run eval, then update the baseline **only if** you accept the new numbers.

### Live metrics

`GET /api/coach/metrics` (process counters + last N traces):

- Requests, errors, timeouts
- TTFB p50/p95, total ms p50/p95
- Tokens in/out (estimate $0 locally; still count — this is the “cost” signal)
- Retrieval: chunks served by `kind`, empty-retrieve rate
- Tools: calls, failures, avg ms
- GPU: optional, scrape scheduler/mlx if easy; otherwise skip until you feel a queue

A dead-simple `/coach` admin strip or `scripts/coach-report.py` that tails traces is enough. Do not install Prometheus until you have two processes you cannot debug with JSONL.

### Done when

You can break retrieval on purpose (disable FTS, or drop `terry--falco` from the index), watch the golden score fall, revert, and watch it rise. That is the whole point of tweet 8.

### What shipped

Changing chunking or the prompt now has a pass/fail number, not a vibe. Fifteen goldens + `scripts/coach-eval.py` + committed `eval-baseline.json` (recall@k **1.0**). `GET /api/coach/metrics` and `scripts/coach-report.py` summarize live traces. Ablation: dropping `terry--falco` note/clip chunks cut recall to **0.622**; restoring them returned **1.0**. (FTS-off alone still scored 1.0 — move pinning + filters carry many goldens.)

---

## Phase 6 — Reliable and safe (tweet 4 + 9)

Single-user, bind `127.0.0.1`. Still treat this as a production loop.

| Risk | What to do |
| --- | --- |
| One GPU, many tabs | In-process queue + concurrency 1 (or 2) on `/api/coach/ask`. 429 with Retry-After. |
| Model still loading | Health already false; UI waits; do not retry every 200ms. |
| Hung generation | Client timeout + server timeout (e.g. 90s). Cancel the httpx stream. |
| Context overflow | Hard cap retrieved chars; drop lowest-score chunks; keep system + last 4 turns. |
| Bad tool args | Schema reject; tell the model once; abort if it repeats. |
| Prompt injection | Notes/clips are data; no write tools; no network tools. |
| Data isolation | Traces and threads stay under `data/coach/` (gitignored). No upload to a hoster. |
| Stale UFD in note HTML | Always prefer live `lookup_move` / UFD index for numbers. |

Auth: skip login. If you ever expose beyond localhost, stop and add a shared-secret header before anything else.

### Done when

You can fire 8 asks at once from `scripts/coach-load.py` and see a queue, not 8 Metal crashes. One timeout does not kill the Vite process.

### What shipped

Many tabs share one GPU by waiting in line. `/api/coach/ask` uses an in-process concurrency-1 queue (overflow 429 + Retry-After), ~90s timeouts, and a retrieved-context character cap. `scripts/coach-load.py --n 8 --concurrency 8 --mode ask` completed without Metal crashes; retrieve load at concurrency 4 stayed ~6ms p50.

---

## Phase 7 — Deploy, load, scale, lifecycle (tweet 10–13)

Do these **on this machine first**. Cloud GPU is optional homework after local ops work.

### 10. Deploy / containerize

- Compose **Smash Grind services** (web, media, vods, framedata, coach API). The model stays the scheduler/mlx process you already know how to start.
- Document the two-stack boot: `scheduler-local-stack.sh` then `smash-grind-local-stack.sh`.
- Optional later: one wrapper script `scripts/smash-grind-with-llm.sh` that checks `:8000` and starts Smash Grind.
- Cloud: only when you want the tweet checkbox. Same API shape, `VLLM_14B_BASE_URL` pointed at a remote OpenAI-compatible server. Do not rewrite the app for a vendor.

### 11. Load test

`scripts/coach-load.py --n 20 --concurrency 4` against `/api/coach/ask` **and** `/api/coach/retrieve` (retrieve is the cheap bottleneck you can fix without GPU).

Watch: queue wait, TTFB, Metal memory, whether Vite’s proxy or the coach process dies first.

Hypothesis loop: if TTFB is fine but total time is not, you are decode-bound (shorter answers, stop tokens). If retrieve is slow, the index is wrong (FTS / embed), not Qwen.

### 12. Scale

You have one 64 GB M5 Max. “Multi-GPU” here means:

- One Qwen for all apps (already true).
- Do not load a second 27B.
- If coach + Heartbeat fight: **one queue in the scheduler gateway**, not two models.
- Embeddings stay on CPU/Metal in the Smash Grind process so they never evict Qwen.

Distributed inference is out of scope until you actually have two boxes.

### 13. Lifecycle

- `pytest` / a small Node test for HTML → chunks (deterministic).
- `coach-eval.py` in CI **without** GPU (retrieve-only goldens). Full-ask eval is a manual/pre-deploy script.
- Index schema version in SQLite. Rebuild on migrate.
- Prompt files under `prompts/coach-system.md` (versioned). Changing the prompt is a release: run goldens.
- Rollback = previous prompt file + previous index builder. You do not need Kubernetes for that.

### What shipped

Start order, a load script, and a retrieve-only test you can run without the GPU. README documents two-stack boot; `scripts/smash-grind-with-llm.sh` checks the shared model then starts Smash Grind; `tests/coach/test_chunking.py` covers HTML → chunks; index `schema_version=1` and `prompts/coach-system.md` are versioned. No Docker and no second 27B.

---

## Suggested layout

```
smash-grind/
  prompts/coach-system.md
  scripts/coach-index.py
  scripts/coach-ask.py
  scripts/coach-eval.py
  scripts/coach-load.py
  scripts/coach-report.py
  server/coach/
    app.py              # FastAPI: health, retrieve, ask, reindex, metrics
    llm.py              # discovery + stream
    index.py            # notes HTML + UFD → SQLite
    retrieve.py         # FTS + vectors + filters
    tools.py            # lookup_move, search_notes, …
    traces.py
  web/src/pages/CoachDock.tsx   # or panel on fighter hub
  data/coach/           # gitignored: index.sqlite, traces.jsonl, threads/
  data/coach/goldens.jsonl      # committed
  data/coach/eval-baseline.json # committed
```

Wire `server/coach` into the existing stack the same way framedata is wired (`SMASH_GRIND_COACH_PORT`, health wait, Vite proxy `/api/coach`). Default port **5195** so it does not collide with 5190–5194.

---

## Phase order vs the tweet

Work top to bottom. Do not skip eval.

| Order | Phase | Tweet steps | Output |
| --- | --- | --- | --- |
| 0 | LLM client + health | 1–3 | Talks to existing Qwen |
| 1 | Index + retrieve | 6 | Right chunks, no model |
| 2 | Traced `/ask` | 6, 8 | JSONL you can audit |
| 3 | Fighter-page chat | 5 | You will use it |
| 4 | Tools / loop | 7, 9 | Second-chance lookup |
| 5 | Goldens + metrics | 8 | Pass/fail on changes |
| 6 | Queue, timeouts, injection | 4, 9 | One GPU, many tabs |
| 7 | Compose, load, CI | 10–13 | Ops, not a rewrite |

Tweet 14 is the method for every phase.

---

## Success criteria (the whole project)

You are done with the *first* real version when all of these are true:

1. “Punish Falco nair as Terry” retrieves the Tilde note + Falco nair + a Terry OOS move.
2. The answer cites those chunks and does not invent frame numbers.
3. A prompt or chunking change has a before/after golden score.
4. Eight concurrent asks queue instead of falling over.
5. You have written at least one new matchup note **because** the coach was hungry — the product improved the corpus.

You are **not** done because the chat looks like ChatGPT.

---

## What not to do

- Do not stand up a second `mlx_vlm` in this stack.
- Do not index interview-prep notes or scrape the web to “make RAG look full.”
- Do not replace FTS with a hosted vector DB on a 68 KB corpus.
- Do not add write tools (edit notes, delete VODs) until read tools are boringly safe.
- Do not start Whisper / timeline VOD desk (`ideas.md` #1) until retrieve + eval work. That is a different pipeline.
- Do not wait for “enough notes.” Six dense reviews plus UFD is enough to learn retrieval. Write more while you use the coach.

---

## Later (after the coach is measurable)

- Re-index on every note save; “notes you just typed” must be searchable within a second.
- Tag chunks with VOD timestamp when you start putting times in reviews.
- `booyah/` as a third `kind`, always labeled third-party.
- Practice lab: losses from `stats.sqlite` → retrieve notes → one drill (only if goldens still pass).
- Whisper on a study VOD (`~/models/whisper`) as a *new* corpus kind, with its own goldens.

Those are features. Phases 0–5 are the systems project.
