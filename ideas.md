# Smash Grind — project ideas

Local-first tools you actually use, Smash (playing, TOing, hardware), vLLM on the Mac, and small polished UIs. The interesting next project is one that *reuses that stack* but forces a skill you have not really built yet.

Existing projects this draws from: Heartbeat (`scheduler`), NorCal Smash PR Maker, tourney-tracker, boxx-macro, video-scraper, interview-prep.

---

## 1. Smash VOD review desk

**Why you:** You already clip YouTube/Twitch and you already have start.gg + local Gemma. You do not have a tool that *watches a set with you*.

Paste a VOD (or a start.gg set URL). The app pulls the set metadata, lets you mark games on a timeline, and uses **local Whisper + Gemma** to turn your raw notes into a post-set card: what lost neutral, what you mashed, one drill for next week. Export a 20-second punish clip the same way `video-scraper` already does.

**You learn:** multimodal pipelines (ASR → structured notes → clips), timeline UIs, joining two APIs you already own.

**Vibe-code shape:** Vite + FastAPI, reuse your local-stack script pattern, SQLite for reviews.

---

## 2. B0XX input lab (WebHID)

**Why you:** `boxx-macro` is firmware. You have no visual loop for “did the stick actually do the thing I flashed.”

A local page that talks to the B0XX over **WebHID**, draws the box in real time, records a 10-second take, and overlays it on a Melee/Ultimate stick plot. Optional: compare a take against a target sequence (your LS/MS/MX cycles) and score tightness.

**You learn:** HID, real-time canvas, input timing — none of your current apps do this.

**Vibe-code shape:** one HTML/canvas page + a tiny recorder. Weekend project that stays fun because you can plug the box in and *see* it.

---

## 3. Local TO overlay for OBS

**Why you:** `tourney-tracker` already does check-in and money. `norcal-smash-pr-maker` already has ELO. Stream overlays are the missing “make locals look official” piece.

Browser sources for OBS: now-playing, winners/losers, player cards with NorCal ELO, a check-in ticker. A phone-friendly “next set” remote so you are not alt-tabbing on stream.

**You learn:** WebSockets, OBS browser sources, designing for a 1920×1080 safe area — different from a normal web app.

**Vibe-code shape:** Next or Vite + a tiny WS server. Steal start.gg fetching from tourney-tracker.

---

## 4. Drawing studio with a local critic

**Why you:** Draw is a real habit in Heartbeat, but the habit app only knows “did you do 45 minutes,” not *what* you drew.

A local studio: gesture timer, reference board, save-to-folder gallery, and a **vision-capable local model** (or Gemma + a captioner) that only comments on construction — gesture, proportion, silhouette — never “nice drawing.” Weekly recap: 12 thumbnails + one sentence on what improved.

**You learn:** canvas, file/gallery UX, and (if you go vision) a second local model besides chat/Whisper.

**Vibe-code shape:** static + Python, same `~/models` convention you already use.

---

## 5. Personal clip library with search

**Why you:** `video-scraper` is a *download* tool. After a month of Smash VODs and YouTube study, you will have a pile of files and no way to find “that Fox shine clip from June.”

Drop clips in. Whisper transcribes. Gemma tags (`fox`, `edgeguard`, `norcal-local`, `neetcode-heap`). Search is **local embeddings** (you have already talked about Qdrant in other work). Click a hit → jump to the timestamp.

**You learn:** embeddings, chunking, hybrid search. That is the gap between “I run an LLM” and “I built retrieval.”

**Vibe-code shape:** FastAPI + a folder watcher + a simple search UI. Highest “teaches you something lasting” of the list.

---

## 6. Season recap generator

**Why you:** You already have a year of start.gg history sitting in the PR maker cache. Nobody in NorCal has a *personal* recap that looks like a Spotify Wrapped.

Pick a player (you, or anyone). Pull sets, placements, rivalries, character usage. Local Gemma writes the copy; the UI is a scrollable story: peak ELO, nemesis, best loser run, “you 0-2’d into top 8 this many times.” Export PNG/markdown for Twitter.

**You learn:** data storytelling and generative layout, not more scraping.

**Vibe-code shape:** one React page on top of the existing SQLite cache. Fastest to a cool screenshot.

---

## Where to start

- **VOD review desk** if you want something you will open after every local.
- **B0XX lab** if you want a smaller, weirder project that teaches a new layer (hardware).
- **Clip library** if the goal is “learn a real new CS idea” (retrieval) you can reuse in interview-prep and Heartbeat later.
