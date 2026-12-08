# Local library

Every file Smash Grind downloads or you paste/upload stays **inside this repo** under `data/`. Nothing is written to `~/Downloads`, `~/.cache`, or other home-directory defaults.

```
data/
  notes/
    {storeId}.json           # fighter notes, players, VOD queue, stage order
  media/
    images/{ab}/{id}.png     # pasted / dropped note images
    videos/{ab}/{id}.mp4     # uploaded note or VOD files
    clips/{ab}/{id}.mp4      # /clip cuts from a study VOD
  vods/
    {ab}/{id}.mp4            # link-queue downloads (kept when you mark Done; removed by Delete video)
  scratch/                   # ffmpeg / yt-dlp temp files; safe to empty
    clips/
    downloads/
  cache/yt-dlp/              # yt-dlp fragment cache (stays in-project)
  cookies/                   # Netscape cookies.txt exports
  framedata/                 # Ultimate Frame Data SQLite + GIFs
  wiki/
    {slug}.json              # SmashWiki SSBU character pages (CC-BY-SA, gitignored)
  catalog/                   # Smasharchives matchup cache (24h) + YouTube (6h) + start.gg VODs (6h)
    matchups/
    youtube/
    startgg/
    players/
    player-search/
    discord-import.json      # last imported Discord message id per channel
  stats/
    stats.sqlite             # start.gg set history, character cache, job resume
    lab.json                 # Practice inbox, per-main drills, training routines
    practice-clocks.json     # Per-main practice countdowns (mirrors localStorage)
  coach/
    index.sqlite             # note + UFD + clip chunks (gitignored)
    traces.jsonl             # ask traces (gitignored)
    threads/                 # coach chat threads (gitignored)
    goldens.jsonl            # committed retrieval/ask goldens
    eval-baseline.json       # committed recall baseline
  boxx/
    studio.json              # B0XX firmware studio profiles
    builds/*.uf2             # compiled UF2s (gitignored)
```

`{ab}` is the first two hex characters of the id (256 shards) so folders stay small as the library grows. Public URLs stay `/api/media/{id}` and `/api/vods/files/{id}` — the on-disk path is an implementation detail.

Sidecar `{id}.json` next to each media file holds `name`, `mime`, `kind`, `size`, `rel`, and `createdAt`.

Each `data/notes/{storeId}.json` is the durable copy of that fighter’s editor HTML, player list, VOD queue, and stage ranking. The UI still caches the same data in `localStorage` for instant reads; every save writes through to disk, and the first load after an upgrade copies any browser-only leftovers into this folder.

Blobs and note documents are gitignored. Back up this `data/` tree (Time Machine, `rsync`, a disk image) if you care about the files. Override the root with `SMASH_GRIND_DATA_DIR` if you ever need the library on another volume; keep that path inside a folder you control.
