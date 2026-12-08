#!/usr/bin/env python3
"""Import Smash notes from a Discord server into data/notes/.

Each text channel whose name matches a fighter (mario, donkey-kong, …) becomes
that fighter’s Inkling note. Re-runs only pull messages after the last imported
id. Images and uploaded clips land in data/media/.

Setup:
  1. https://discord.com/developers/applications → New Application → Bot
  2. Privileged Gateway Intents: enable Message Content Intent
  3. Invite the bot (Manage Channels, Send Messages, Attach Files,
     View Channel, Read Message History):
       https://discord.com/oauth2/authorize?client_id=APP_ID&permissions=2252109051456528&scope=bot
  4. Discord → Settings → Advanced → Developer Mode
     Right-click the server → Copy Server ID
  5. Put DISCORD_BOT_TOKEN and DISCORD_GUILD_ID in .env
  6. python3 scripts/import-discord-notes.py --dry-run
     python3 scripts/import-discord-notes.py

Re-run anytime to append new messages. --replace overwrites that fighter’s
main note with a fresh dump (matchups / players / VODs stay).
"""

from __future__ import annotations

import argparse
import html
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from server.localstore import (  # noqa: E402
    CATALOG_DIR,
    IMAGE_EXT,
    SCRATCH_DOWNLOADS_DIR,
    VIDEO_EXT,
    ensure_layout,
    kind_from_mime,
    put_media_file,
    read_note_doc,
    write_note_doc,
)
from server.notesimport import (  # noqa: E402
    DEFAULT_MAIN,
    MAINS,
    discord_text_to_html,
    hyphenate,
    load_fighter_map,
    merge_html,
    note_is_empty,
    parse_video_url,
    resolve_fighter,
    self_check,
    store_id_for,
    video_block,
    URL,
)

STATE_PATH = CATALOG_DIR / "discord-import.json"


def load_root_env() -> None:
    path = ROOT / ".env"
    if not path.is_file():
        return
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip("'").strip('"')
        if key and key not in os.environ:
            os.environ[key] = value


def load_state() -> dict:
    try:
        raw = json.loads(STATE_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {"channels": {}}
    if not isinstance(raw, dict):
        return {"channels": {}}
    raw.setdefault("channels", {})
    return raw


def save_state(state: dict) -> None:
    ensure_layout()
    STATE_PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp = STATE_PATH.with_name(".discord-import.json.tmp")
    tmp.write_text(json.dumps(state, indent=2) + "\n", encoding="utf-8")
    tmp.replace(STATE_PATH)


def print_setup() -> None:
    print(
        """
Create a bot (one-time), then invite it to the notes server.

1. Open https://discord.com/developers/applications
2. New Application → Bot → Reset Token. Copy it into .env as DISCORD_BOT_TOKEN
3. Bot → Privileged Gateway Intents → enable Message Content Intent → Save
4. OAuth2 → copy Application ID. Invite with Manage Channels, Manage Messages,
   Pin Messages, Send Messages, Attach Files, View Channel, Read Message
   History, and Create Public Threads:

   https://discord.com/oauth2/authorize?client_id=APPLICATION_ID&permissions=2252109051456528&scope=bot

5. Discord Settings → Advanced → Developer Mode
   Right-click the server → Copy Server ID → DISCORD_GUILD_ID in .env
6. Dry-run, then import:

   python3 scripts/import-discord-notes.py --dry-run
   python3 scripts/import-discord-notes.py
""".strip()
    )


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--dry-run", action="store_true", help="Print channel → fighter mapping; write nothing")
    parser.add_argument("--replace", action="store_true", help="Overwrite each matched fighter’s main note")
    parser.add_argument("--yes", action="store_true", help="Skip the --replace confirmation")
    parser.add_argument("--channel", action="append", default=[], help="Only this channel name (repeatable)")
    parser.add_argument("--main", choices=MAINS, default=DEFAULT_MAIN, help="Notes roster (default: inkling)")
    parser.add_argument("--guild-id", default="", help="Override DISCORD_GUILD_ID")
    parser.add_argument("--setup", action="store_true", help="Print bot creation steps and exit")
    parser.add_argument("--self-check", action="store_true", help="Test fighter mapping and markdown, then exit")
    return parser.parse_args()


def require_discord():
    try:
        import discord
    except ImportError:
        print(
            "discord.py is missing. From the repo root:\n"
            "  .venv/bin/pip install -r requirements.txt\n"
            "or: python3 -m pip install -r requirements.txt",
            file=sys.stderr,
        )
        raise SystemExit(1) from None
    return discord


def confirm_replace() -> bool:
    answer = input("Overwrite main notes for matched fighters? [y/N] ").strip().lower()
    return answer in {"y", "yes"}


async def save_attachment(attachment) -> str:
    name = attachment.filename or "upload"
    mime = attachment.content_type or ""
    kind = kind_from_mime(mime, name)
    suffix = Path(name).suffix.lower()
    if suffix not in IMAGE_EXT and suffix not in VIDEO_EXT:
        if kind == "images":
            suffix = ".png"
        elif kind == "videos":
            suffix = ".mp4"
        else:
            return f'<p><a href="{html.escape(attachment.url, quote=True)}">{html.escape(name)}</a></p>'
    ensure_layout()
    SCRATCH_DOWNLOADS_DIR.mkdir(parents=True, exist_ok=True)
    tmp = SCRATCH_DOWNLOADS_DIR / f"discord-{attachment.id}{suffix}"
    await attachment.save(tmp)
    media = put_media_file(tmp, name=name, mime=mime or ("image/png" if kind == "images" else "video/mp4"), kind=kind)
    url = str(media["url"])
    if kind == "images":
        return f'<img src="{html.escape(url, quote=True)}" alt="{html.escape(name, quote=True)}">'
    return video_block("file", url)


def message_urls(text: str) -> list[str]:
    return [part.rstrip(").,]>") for part in URL.findall(text or "")]


async def message_to_html(message) -> str:
    parts: list[str] = []
    content = message.clean_content or ""
    body = discord_text_to_html(content)
    videos = [parse_video_url(url) for url in message_urls(content)]
    videos = [item for item in videos if item]
    only_video = bool(videos) and note_is_empty(body) and not message.attachments
    if body and not only_video:
        parts.append(body)
    seen: set[tuple[str, str]] = set()
    for item in videos:
        if item in seen:
            continue
        seen.add(item)
        parts.append(video_block(*item))
    for embed in message.embeds:
        url = embed.url or ""
        parsed = parse_video_url(url) if url else None
        if parsed and parsed not in seen:
            seen.add(parsed)
            parts.append(video_block(*parsed))
        elif embed.image and embed.image.url and not message.attachments:
            parts.append(f'<p><a href="{html.escape(embed.image.url, quote=True)}">{html.escape(embed.title or "image")}</a></p>')
    for attachment in message.attachments:
        parts.append(await save_attachment(attachment))
    return "".join(part for part in parts if part)


async def history_html(channel, after_id: str | None) -> tuple[str, str | None, int]:
    discord = require_discord()
    after = discord.Object(id=int(after_id)) if after_id else None
    chunks: list[str] = []
    last_id: str | None = after_id
    count = 0
    keep = {discord.MessageType.default, discord.MessageType.reply}
    if hasattr(discord.MessageType, "thread_starter_message"):
        keep.add(discord.MessageType.thread_starter_message)
    try:
        async for message in channel.history(limit=None, oldest_first=True, after=after):
            if message.author.bot or message.type not in keep:
                last_id = str(message.id)
                continue
            rendered = await message_to_html(message)
            if rendered:
                chunks.append(rendered)
                count += 1
            last_id = str(message.id)
    except discord.Forbidden:
        print(f"  skip (no permission): #{getattr(channel, 'name', channel.id)}")
        return "", after_id, 0
    return "".join(chunks), last_id, count


async def iter_threads(channel):
    discord = require_discord()
    threads = []
    if hasattr(channel, "threads"):
        threads.extend(channel.threads)
    archived = getattr(channel, "archived_threads", None)
    if archived is not None:
        try:
            async for thread in channel.archived_threads(limit=None):
                threads.append(thread)
        except (discord.Forbidden, discord.HTTPException):
            pass
    seen: set[int] = set()
    for thread in threads:
        if thread.id in seen:
            continue
        seen.add(thread.id)
        yield thread


def pick_guild(client, guild_id: str):
    if guild_id:
        guild = client.get_guild(int(guild_id))
        if guild is None:
            raise RuntimeError(f"Bot is not in guild {guild_id}. Invite it, then retry.")
        return guild
    guilds = list(client.guilds)
    if len(guilds) == 1:
        return guilds[0]
    if not guilds:
        raise RuntimeError("Bot is in no servers. Invite it first (--setup).")
    names = ", ".join(f"{g.name} ({g.id})" for g in guilds)
    raise RuntimeError(f"Bot is in multiple servers. Set DISCORD_GUILD_ID.\n  {names}")


def run_bot(args: argparse.Namespace) -> int:
    discord = require_discord()
    token = os.environ.get("DISCORD_BOT_TOKEN", "").strip()
    if not token:
        print("Missing DISCORD_BOT_TOKEN. Run --setup or add it to .env.", file=sys.stderr)
        return 1
    guild_id = (args.guild_id or os.environ.get("DISCORD_GUILD_ID", "")).strip()
    mapping = load_fighter_map()
    only = {hyphenate(name) for name in args.channel}

    intents = discord.Intents.default()
    intents.message_content = True
    intents.guilds = True
    client = discord.Client(intents=intents)

    @client.event
    async def on_ready() -> None:
        exit_code = 0
        try:
            exit_code = await import_guild(client, args, mapping, only, guild_id)
        except Exception as exc:  # noqa: BLE001 — surface, then close the gateway
            print(f"error: {exc}", file=sys.stderr)
            exit_code = 1
        finally:
            await client.close()
            client._smash_exit = exit_code  # type: ignore[attr-defined]

    try:
        client.run(token, log_handler=None)
    except discord.LoginFailure:
        print("Discord rejected the bot token. Reset it in the Developer Portal.", file=sys.stderr)
        return 1
    return int(getattr(client, "_smash_exit", 1))


async def import_guild(client, args, mapping: dict[str, str], only: set[str], guild_id: str) -> int:
    discord = require_discord()
    guild = pick_guild(client, guild_id)
    print(f"Connected as {client.user} in {guild.name} ({guild.id})")

    channels = [
        channel
        for channel in guild.channels
        if isinstance(channel, (discord.TextChannel, discord.ForumChannel))
    ]
    channels.sort(key=lambda ch: ((ch.category.position if ch.category else 0), ch.position, ch.name))

    matched: list[tuple[object, str]] = []
    skipped: list[str] = []
    for channel in channels:
        slug = resolve_fighter(channel.name, mapping)
        if only and hyphenate(channel.name) not in only and (not slug or slug not in only):
            continue
        if slug:
            matched.append((channel, slug))
        elif not only:
            skipped.append(f"#{channel.name}")

    if not matched:
        print("No fighter channels found. Channel names should match slugs (mario, donkey-kong, …).")
        if skipped:
            print("Skipped:", ", ".join(skipped[:20]))
        return 1

    print(f"Matched {len(matched)} channels:")
    for channel, slug in matched:
        dest = store_id_for(args.main, slug)
        print(f"  #{channel.name} → {dest}.json")
    if skipped:
        print(f"Skipped {len(skipped)} non-fighter channels")

    if args.dry_run:
        return 0
    if args.replace and not args.yes and not confirm_replace():
        print("Aborted.")
        return 1

    state = load_state()
    if str(state.get("guildId") or "") != str(guild.id) or state.get("main") != args.main:
        state = {"guildId": str(guild.id), "main": args.main, "channels": {}}
    else:
        state["channels"] = dict(state.get("channels") or {})

    totals = {"messages": 0, "fighters": 0}
    for channel, slug in matched:
        dest = store_id_for(args.main, slug)
        existing = read_note_doc(dest) or {"id": dest}
        previous = existing.get("general") or ""
        had_content = not note_is_empty(previous)
        if args.replace:
            previous = ""
            had_content = False
            for key, meta in list(state["channels"].items()):
                if meta.get("slug") == slug:
                    state["channels"].pop(key, None)

        imported_parts: list[str] = []
        sources = [] if isinstance(channel, discord.ForumChannel) else [channel]
        async for thread in iter_threads(channel):
            sources.append(thread)

        for source in sources:
            source_id = str(source.id)
            meta = state["channels"].get(source_id) or {}
            after_id = None if args.replace else meta.get("lastMessageId")
            heading = ""
            if source is not channel:
                heading = f"<h2>{html.escape(getattr(source, 'name', 'thread'))}</h2>"
            chunk, last_id, count = await history_html(source, after_id)
            if heading and chunk:
                chunk = heading + chunk
            if chunk:
                imported_parts.append(chunk)
            if last_id:
                state["channels"][source_id] = {
                    "name": getattr(source, "name", source_id),
                    "slug": slug,
                    "lastMessageId": last_id,
                    "importedAt": datetime.now(timezone.utc).isoformat(),
                }
            totals["messages"] += count
            label = getattr(source, "name", source_id)
            print(f"  #{label}: {count} new messages → {dest}.json")
            if count == 0 and not after_id and getattr(source, "last_message_id", None):
                print("    hint: channel has messages but none imported — enable Message Content Intent")

        imported = "".join(imported_parts)
        if note_is_empty(imported) and not args.replace:
            continue
        existing["general"] = merge_html(previous, imported, had_content=had_content)
        existing["id"] = dest
        existing["updatedAt"] = datetime.now(timezone.utc).isoformat()
        write_note_doc(existing)
        totals["fighters"] += 1

    save_state(state)
    if totals["fighters"]:
        from server.coach.index import refresh_coach_index

        counts = refresh_coach_index()
        print(f"Coach index rebuilt: {counts.get('note', 0)} note chunks.")
    print(
        f"Done. {totals['fighters']} notes updated, {totals['messages']} messages imported.\n"
        "Close the Smash Grind tab (or restart the stack) and reopen so the browser loads data/notes/."
    )
    return 0


def main() -> int:
    load_root_env()
    args = parse_args()
    if args.setup:
        print_setup()
        return 0
    if args.self_check:
        return self_check()
    return run_bot(args)


if __name__ == "__main__":
    raise SystemExit(main())
