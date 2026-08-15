# Smash Grind

Local notes hub for Super Smash Bros. Ultimate. The homepage is a two-desk landing (Notes and B0XX). Notes is a character-select roster; each fighter opens a page for notes, notes on specific players, and a VOD queue. B0XX is a placeholder for an input lab. Note text lives in the browser (`localStorage`); pasted images and uploaded files are stored under `data/media/`; queued link VODs are downloaded under `data/vods/` until you mark them done.

## Run locally

Primary path — one script for start / stop / restart:

```bash
./scripts/smash-grind-local-stack.sh restart
```

Then open [http://127.0.0.1:5190/](http://127.0.0.1:5190/).

| Command | What it does |
| --- | --- |
| `./scripts/smash-grind-local-stack.sh start` | Background Vite + media API + VOD + framedata; wait until the UI is up |
| `./scripts/smash-grind-local-stack.sh stop` | SIGTERM, then free the ports |
| `./scripts/smash-grind-local-stack.sh restart` | Full stop → start cycle |
| `./scripts/smash-grind-local-stack.sh status` | Pidfile health |
| `./scripts/smash-grind-local-stack.sh logs` | `tail -f` web + media + vods + framedata logs |
| `./scripts/smash-grind-local-stack.sh run` | Start + foreground tail; Ctrl+C stops the stack |

Env knobs: `SMASH_GRIND_WEB_PORT` (default `5190`), `SMASH_GRIND_MEDIA_PORT` (default `5191`), `SMASH_GRIND_VODS_PORT` (default `5192`), `SMASH_GRIND_FRAMEDATA_PORT` (default `5193`), `SMASH_GRIND_MEDIA_DIR` (default `data/media/`), `SMASH_GRIND_VODS_DIR` (default `data/vods/`), `SMASH_GRIND_FRAMEDATA_DIR` (default `data/framedata/`), `SMASH_GRIND_WEB_WAIT_SEC`, `SMASH_GRIND_VENV` / `LOCAL_STACK_VENV` (default `$ROOT/.venv`, created on first start).

Binds to `127.0.0.1`. Stack logs live under `scripts/.smash-grind-stack/` (gitignored). Uploaded images and videos live under `data/media/`; downloaded study VODs live under `data/vods/`; Ultimate Frame Data lives under `data/framedata/` (all gitignored). Link downloads need `ffmpeg` on PATH (`brew install ffmpeg`). YouTube may ask for a `cookies.txt` export — the add-VOD dialog can upload one, or set `YOUTUBE_COOKIES_FILE`. The downloader also reuses a sibling `video-scraper` cookies file if present.

## Frame data

Local archive of [Ultimate Frame Data](https://ultimateframedata.com/smash) (moves, stats, hitbox GIFs). Credit MetalMusicMan and the farmers listed on that site — this repo only stores a private copy.

```bash
python3 scripts/pull-ufd-framedata.py            # full roster + GIFs (resumable)
python3 scripts/pull-ufd-framedata.py --character fox
python3 scripts/ufd-query.py fox nair            # invoke a move from the terminal
```

After a pull, each fighter’s **Frames** tab reads `data/framedata/ufd.sqlite`. HTTP: `GET /api/framedata/search?q=fox+nair` and `GET /api/framedata/characters/fox`.

## Notes editor

Each fighter’s Notes page is a single document-style editor:

- Type freely; markdown shortcuts work (`#` headings, `-` bullets, `1.` lists, `>` quotes, `---` divider)
- Type `/` for a command menu (headings, lists, to-dos, quote, code, divider, table, image, video)
- Paste or drop images — they persist in `data/media/`
- `/video` accepts a YouTube / Twitch / Vimeo / direct clip link, or a local video upload you can play back in the note

## VOD queue

Each fighter’s **Vods** page is a review queue:

- **+** adds a titled card from a local upload or a YouTube / Twitch / X link
- Link VODs can take start/end timestamps (same rules as `video-scraper`: both empty = full video)
- Open cards play in a local player. If the source was a link, the stack downloads a copy under `data/vods/` first
- **Done** on a link VOD deletes that local file and switches playback back to the original embed — mark it undone to download again

## Pages

- `/` — landing with Notes and B0XX cards
- `/notes` — 13-column roster (Ultimate CSS order), plus Random. Stock icons from [SmashWiki](https://www.ssbwiki.com/Category:Character_icons_(SSBU)) live in `web/public/icons/` (`python3 scripts/pull-ssbu-icons.py` to refresh). Legal-stage stills live in `web/public/stages/` (`python3 scripts/pull-ssbu-stages.py` to refresh).
- `/b0xx` — B0XX input lab placeholder
- `/:slug` — fighter notes hub (e.g. `/inkling`, `/terry`, `/sephiroth`)
- `/:slug/frames` — local Ultimate Frame Data (startup, on-shield, hitbox GIFs)
- `/:slug/players` — notes on specific players for that fighter
- `/:slug/vods` — film-study queue for that fighter
- `/:slug/stages` — legal-stage cards; drag to rank best → worst (saved per fighter in the browser)

## Project notes

See [ideas.md](ideas.md) for later tools this repo may grow into (VOD desk, clip library, etc.).

## License

MIT. SmashWiki icons/stills, Ultimate Frame Data, and the Boo-Yah notes are third-party; this repo does not claim them.
