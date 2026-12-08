# Smash Grind

Local notes hub for Super Smash Bros. Ultimate. The homepage is a character-select roster; each fighter opens a page for combos, general notes, notes on specific players, and a VOD queue. Note text, player lists, VOD queues, and stage rankings are written to `data/notes/` (the browser keeps a cache). Every pasted image, upload, clip, and downloaded VOD stays inside this repo under `data/` (see [data/README.md](data/README.md)).

## Run locally

Primary path — one script for start / stop / restart:

```bash
./scripts/smash-grind-local-stack.sh restart
```

Then open [http://127.0.0.1:5190/](http://127.0.0.1:5190/).

| Command | What it does |
| --- | --- |
| `./scripts/smash-grind-local-stack.sh start` | Background Vite + media + VODs + framedata + B0XX + coach + Discord sync; wait until the UI is up |
| `./scripts/smash-grind-local-stack.sh stop` | SIGTERM, then free the ports |
| `./scripts/smash-grind-local-stack.sh restart` | Full stop → start cycle |
| `./scripts/smash-grind-local-stack.sh status` | Pidfile health |
| `./scripts/smash-grind-local-stack.sh logs` | `tail -f` web + media + vods + framedata + boxx + coach + Discord logs |
| `./scripts/smash-grind-local-stack.sh run` | Start + foreground tail; Ctrl+C stops the stack |

Env knobs: `SMASH_GRIND_WEB_PORT` (default `5190`), `SMASH_GRIND_MEDIA_PORT` (default `5191`), `SMASH_GRIND_VODS_PORT` (default `5192`), `SMASH_GRIND_FRAMEDATA_PORT` (default `5193`), `SMASH_GRIND_BOXX_PORT` (default `5194`), `SMASH_GRIND_COACH_PORT` (default `5195`), `SMASH_GRIND_DISCORD_PORT` (default `5196`), `SMASH_GRIND_DATA_DIR` (default `data/`), `SMASH_GRIND_MEDIA_DIR` (default `data/media/`), `SMASH_GRIND_NOTES_DIR` (default `data/notes/`), `SMASH_GRIND_VODS_DIR` (default `data/vods/`), `SMASH_GRIND_BOXX_DIR` (default `data/boxx/`), `SMASH_GRIND_COACH_DIR` (default `data/coach/`), `SMASH_GRIND_WIKI_DIR` (default `data/wiki/`), `BOXX_MACRO_ROOT` (default `../boxx-macro`), `SMASH_GRIND_WEB_WAIT_SEC`, `SMASH_GRIND_VENV` / `LOCAL_STACK_VENV` (default `$ROOT/.venv`, created on first start). Optional LLM overrides: `VLLM_14B_BASE_URL`, `VLLM_14B_MODEL`. The notes homepage schedule rail needs a start.gg token: `STARTGG_API_TOKEN` or `STARTGG_API_KEY` in `.env` (copy `.env.example`). If unset, it reuses `../norcal-smash-pr-maker/.env`. Optional: `SMASH_GRIND_STARTGG_USER` (default `e81679bd`). Discord import uses `DISCORD_BOT_TOKEN` and `DISCORD_GUILD_ID` (see **Import Discord notes**).

**Matchup coach** (port `5195`) reuses the shared Qwen from the scheduler stack — this repo never starts a second model. Boot order:

```bash
~/projects/scheduler/scripts/scheduler-local-stack.sh start
./scripts/smash-grind-local-stack.sh restart
# or: ./scripts/smash-grind-with-llm.sh restart
```

On a fighter page (`/notes/terry/falco`), open the **Coach** dock to ask questions against your notes + UFD + SmashWiki SSBU kits. Discord/markdown imports rebuild the coach index; the API also rebuilds on startup if `data/notes/` is newer than `data/coach/index.sqlite`. Pull character pages: `python3 scripts/pull-ssbu-wiki.py`. Manual rebuild: `python3 scripts/coach-index.py`. Eval: `python3 scripts/coach-eval.py --retrieve-only`.

Binds to `127.0.0.1`. Stack logs live under `scripts/.smash-grind-stack/` (gitignored). The local library lives under `data/` (gitignored blobs): notes/lists in `data/notes/{storeId}.json`, images/videos/clips in `data/media/{kind}/{shard}/`, study VODs in `data/vods/{shard}/`, cookies in `data/cookies/`, yt-dlp cache in `data/cache/`. Opening the app migrates any leftover browser-only notes onto disk. Link downloads need `ffmpeg` on PATH (`brew install ffmpeg`). YouTube may ask for a `cookies.txt` export — the same upload dialog as the video downloader. Smash Grind also reuses a sibling `video-scraper` `www.youtube.com_cookies.txt` if that file is newer, and writes uploads back to both places. Or set `YOUTUBE_COOKIES_FILE`.

## Import Discord notes

If your Inkling lab notes live in a Discord server with one text channel per fighter (`#mario`, `#donkey-kong`, `#ice-climbers`, …), a bot can dump them into `data/notes/`.

```bash
python3 scripts/import-discord-notes.py --setup      # bot creation steps
python3 scripts/import-discord-notes.py --dry-run    # preview channel → fighter mapping
python3 scripts/import-discord-notes.py              # write notes + download images
```

Put `DISCORD_BOT_TOKEN` and `DISCORD_GUILD_ID` in `.env`. Enable **Message Content Intent** on the bot, and invite it with View Channel + Read Message History. Re-run the script anytime to append new messages. `--replace` overwrites that fighter’s main note (matchups, players, and VODs stay). Default roster is Inkling; pass `--main terry` or `--main hero` if needed.

Or skip the bot: paste each Discord channel under its heading in `tmp/discord-notes.md`, then:

```bash
python3 scripts/import-markdown-notes.py --dry-run
python3 scripts/import-markdown-notes.py
```

Close the app tab and reopen after an import so the browser picks up `data/notes/` instead of an older local cache.

## Publish notes to Discord

With `DISCORD_BOT_TOKEN` and `DISCORD_GUILD_ID` in `.env`, the local stack keeps the Discord server in step with the site. Saving general notes or a VOD review updates that fighter's channel: the matching thread is edited in place, a new review becomes a thread, a rename follows the review title, and the table of contents stays the last message. Clips already on Discord are left in place. A one-shot copy of the whole roster is still `python3 scripts/push-discord-notes.py --all`.

## Notes editor

Each fighter’s Combos / General Notes page is a document-style editor:

- Type freely; markdown shortcuts work (`#` headings, `-` bullets, `1.` lists, `>` quotes, `---` divider)
- Type `/` for a command menu; `/video` opens an insert prompt
- Paste or drop images — they persist in `data/media/images/`
- `/video` accepts a YouTube / Twitch / Vimeo / Discord media / direct clip link, or a local video upload you can play back in the note. Discord `cdn.discordapp.com` / `media.discordapp.net` attachment links are downloaded onto this machine so they do not expire.
- `/framedata` opens a picker: type to filter a fighter, then a move, and embed that move’s hitbox GIF plus startup / on-shield / etc.
- `/from-vod` lists clips already cut in this matchup’s VOD reviews and inserts one at the cursor. The file stays shared — deleting the review copy does not remove a clip that Notes still uses.

## VOD queue

Each fighter’s **Vods** page is a review queue:

- **+** adds a titled card from a local upload or a YouTube / Twitch / X link
- Link VODs can take start/end timestamps (same rules as `video-scraper`: both empty = full video)
- Open cards play immediately (YouTube / Twitch embed). A local copy downloads in the background under `data/vods/` — switch to it when it is ready for `,` / `.` frame-step and disk clips
- Selecting a VOD opens a watch page: player on the left, notes on the right, drag the divider to resize. Playback position is remembered, so coming back resumes where you left off. `/clip 1:23 1:45` cuts that range and saves it under `data/media/clips/`
- A failed download no longer blocks watching; retry from the bar under the player
- **Delete video** removes only the main file (the download or upload). The card stays, and so do the notes and clips. Open the card again to read the review
- **Delete card** removes the whole review: card, notes, clips, and any leftover main file
- **Done** switches a link VOD back to the original embed and leaves the local file on disk. **Delete video** is what removes that file
- Below your queue, a **suggested matchup** list shows VODs of your selected main (Inkling / Terry) against that fighter. Default is the 10 most recent; search a tag in English or kana (`shirayuki` matches シラユキ), filter by player or date, then **Add** to drop one onto the queue. Searching a player pulls [start.gg](https://www.start.gg) sets that already have a VOD attached (the same `vodUrl` [Supermajor](https://www.supermajor.gg) uses), then YouTube title search for unlinked uploads, then [Smasharchives](https://smasharchives.com) for pre-2024 sets. Cached under `data/catalog/`.
- On a tournament, **Find my VODs** reads the bracket stream (or a per-set start.gg link) and lines your sets up by chapter titles, the set's start and report time, or tags read off a low-resolution copy of the recording. Confident matches are queued. Anything uncertain stays in the portal so you can fix the timestamp. Recordings download under `data/scratch/bracket-vods/`.

## Framedata

Every fighter's frame data and hitbox GIFs from [Ultimate Frame Data](https://ultimateframedata.com/smash) are archived locally, so lookups work offline and never hit the site at read time.

```bash
python3 scripts/pull-ufd-framedata.py              # full archive (~14 GB of GIFs)
python3 scripts/pull-ufd-framedata.py --character fox --force-html
python3 scripts/pull-ufd-framedata.py --skip-assets  # refresh the DB only
```

Everything lands in `data/framedata/` (gitignored): moves and stats in `ufd.sqlite`, hitbox GIFs under `assets/`, and raw page HTML in `pages/` so re-parsing needs no network. Re-runs skip GIFs already on disk.

Query it from the shell:

```bash
python3 scripts/ufd-query.py fox nair
python3 scripts/ufd-query.py "captain falcon" usmash
python3 scripts/ufd-query.py --list
```

Or over HTTP while the stack is up (`/api/framedata/…`): `health`, `characters`, `characters/{fighter-slug}`, `search?q=fox+nair`, `stats`, and `assets/{path}` for the GIFs.

Two places in the UI read this archive: each fighter's **Framedata** tab lists every move in UFD's section order (only the columns a section actually fills), and `/framedata` in the notes editor embeds a single move card. GIFs load only when you open a move, since each one is 1–2 MB.

Data is farmed and maintained by MetalMusicMan and contributors listed on [Ultimate Frame Data](https://ultimateframedata.com/smash) — this is a personal local mirror, so keep re-scrapes infrequent.

## B0XX firmware studio

`/b0xx` edits plugin-hold profiles (default Rivals of Aether / Generic), compiles a `.uf2` via the sibling [`boxx-macro`](../boxx-macro) HayBox tree, flashes over **Start + C-Down** (`RPI-RP2`), then verifies live outputs on the official Nintendo GameCube adapter (WebHID — Chrome/Edge).

```bash
./scripts/smash-grind-local-stack.sh restart
# open http://127.0.0.1:5190/b0xx
```

Requires PlatformIO (`pio`) on `PATH` and `BOXX_MACRO_ROOT` pointing at your boxx-macro checkout (default `$ROOT/../boxx-macro`). Studio JSON lives in `data/boxx/studio.json`; builds under `data/boxx/builds/`.

## Practice

`/practice` pulls every Ultimate singles set for `SMASH_GRIND_STARTGG_USER` (default nazura) through the start.gg token already used by the schedule rail. The default account also includes the second nazura user (`68fbef6c`, EB$). Add more with `SMASH_GRIND_STARTGG_ALIASES` (comma-separated slugs). Opening the site checks that history for gaps and fills them in the background; the media server repeats the check every 10 minutes.

- Sets, opponents, and reported character picks land in `data/stats/stats.sqlite`
- Missing picks use that opponent's other reported sets: same event first, then recency-weighted history
- The left rail is a lab: general things to practice, per-main drills (Inkling / Terry), and named training-mode routines
- The Characters tab is winrate vs the character they played (or we inferred), DQs skipped
- The Players tab is the same record vs each opponent. Pin rivals to a separate list; click a name for Supermajor-style set history
- **Fill characters** walks every opponent's full start.gg history (no early exit). Each page is cached in SQLite; the job resumes after a stack restart

Open [http://127.0.0.1:5190/practice](http://127.0.0.1:5190/practice) after `./scripts/smash-grind-local-stack.sh restart`. `/stats` redirects here.

## Switch launcher

`/switch` is a local copy of [Web Fusée Launcher](https://atlas44.s3-us-west-2.amazonaws.com/web-fusee-launcher/index.html): put an unpatched Switch in RCM, pick the latest [Hekate](https://github.com/CTCaer/hekate) release (looked up from GitHub), the bundled `fusee.bin`, or upload a payload, then **Do the thing!** Chrome WebUSB talks to the APX device (vendor `0x0955`). Windows is not supported; Linux may need a udev rule for that vendor. Notes and the port credit sit in the Random stuff disclosure.

```bash
./scripts/smash-grind-local-stack.sh restart
# open http://127.0.0.1:5190/switch
```

## Pages

- `/b0xx` — B0XX firmware studio (edit → build/flash → adapter test)
- `/practice` — Practice desk: winrate vs characters and vs players. Pin opponents and open a set-history overlay. Syncs start.gg into `data/stats/stats.sqlite`. Missing character picks are inferred from that opponent's other reported sets (same idea as [Supermajor](https://www.supermajor.gg)). `/stats` redirects here.
- `/switch` — WebUSB Fusée launcher: latest Hekate, example `fusee.bin`, or an uploaded payload, then inject over RCM (Chrome; not Windows)
- `/notes/:main` — character-select roster (Ultimate CSS order), plus Random. Collapsible left rail: next 5 start.gg events and last 10 attended. Stock icons from [SmashWiki](https://www.ssbwiki.com/Category:Character_icons_(SSBU)) live in `web/public/icons/` (`python3 scripts/pull-ssbu-icons.py` to refresh). Head icons from [SmashWiki](https://www.ssbwiki.com/Category:Head_icons_(SSBU)) live in `web/public/heads/` (`python3 scripts/pull-ssbu-heads.py` to refresh).
- `/:slug` — fighter notes hub (e.g. `/inkling`, `/terry`, `/sephiroth`)
- `/:slug/players` — notes on specific players for that fighter
- `/:slug/vods` — film-study queue for that fighter, plus suggested matchup VODs
- `/:slug/framedata` — every move for that fighter, laid out like Ultimate Frame Data
- `/:slug/vods/:vodId` — watch a VOD with notes beside the player

## Project notes

See [ideas.md](ideas.md) for later tools this repo may grow into (VOD desk, clip library, etc.). The matchup coach / local-LLM systems plan is [ai-systems-roadmap.md](ai-systems-roadmap.md).
