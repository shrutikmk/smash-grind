#!/usr/bin/env python3
"""Post Smash Grind notes into Discord as markdown.

Creates #fighter under that character's debut category (64, Melee, Brawl,
Smash 4, Ultimate). Threads go in this order: Inkling general notes, then
each Inkling VOD review (thread title is the review name), then Terry, then
Hero. The channel's last message is a Table of Contents with a message link
to every thread. Review notes and small clips are posted. A YouTube or
Twitch link is placed above the review. The full local VOD file is not
uploaded.

  python3 scripts/push-discord-notes.py --fighter snake --dry-run
  python3 scripts/push-discord-notes.py --all

Needs DISCORD_BOT_TOKEN and DISCORD_GUILD_ID in .env. Re-invite so the bot
can create the channel:

  https://discord.com/oauth2/authorize?client_id=APPLICATION_ID&permissions=2252109051456528&scope=bot

That integer is Manage Channels + Manage Messages + Pin Messages + Send
Messages + Embed Links + Attach Files + View Channel + Read Message History
+ Create Public Threads + Send Messages in Threads. Pin Messages is its own
permission. A later run replaces this bot’s own messages in the thread and
leaves everyone else’s.
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from server.localstore import find_media, read_media_meta, read_note_doc  # noqa: E402
from server.notesimport import (  # noqa: E402
    DEBUT_ORDER,
    MAINS,
    format_table_of_contents,
    html_to_discord_blocks,
    pack_discord_text,
    plan_fighter_entries,
    section_label,
    store_id_for,
)

# Manage Channels, Manage Messages, Pin Messages, View Channel, Send Messages,
# Embed Links, Attach Files, Read Message History, Create Public Threads,
# Send Messages in Threads.
INVITE_PERMISSIONS = 2252109051456528
# Discord's free upload cap. Larger local VODs stay on disk.
DISCORD_UPLOAD_LIMIT = 20 * 1024 * 1024

# Smash 64 is the "64" category already on the server. Accept either label.
CATEGORY_ALIASES = {
    "64": ("64", "smash 64"),
    "melee": ("melee",),
    "brawl": ("brawl",),
    "smash4": ("smash 4", "smash4"),
    "ultimate": ("ultimate",),
}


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


def debut_bucket(slug: str) -> str:
    for game, slugs in DEBUT_ORDER.items():
        if slug in slugs:
            return game
    return ""


def invite_url(client_id: int | str) -> str:
    return (
        "https://discord.com/oauth2/authorize"
        f"?client_id={client_id}&permissions={INVITE_PERMISSIONS}&scope=bot"
    )


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--all", action="store_true", help="Import every fighter that has notes, in debut order")
    parser.add_argument("--fighter", default="mario", help="Fighter slug to post (default: mario)")
    parser.add_argument("--dry-run", action="store_true", help="Print the thread list; do not touch Discord")
    parser.add_argument("--guild-id", default="", help="Override DISCORD_GUILD_ID")
    return parser.parse_args()


def load_plan(slug: str) -> list[tuple[str, str, list[dict]]] | None:
    notes: dict[str, dict] = {}
    for main in MAINS:
        doc = read_note_doc(store_id_for(main, slug))
        if doc:
            notes[main] = doc
    planned = plan_fighter_entries(notes)
    if not planned:
        return None
    return [(item["title"], item["key"], html_to_discord_blocks(item["html"])) for item in planned]


def import_targets() -> list[tuple[str, str, list[tuple[str, list[dict]]]]]:
    targets = []
    for bucket, slugs in DEBUT_ORDER.items():
        for slug in slugs:
            plan = load_plan(slug)
            if plan:
                targets.append((bucket, slug, plan))
    return targets


def media_file(media_id: str) -> tuple[Path | None, str]:
    path = find_media(media_id)
    meta = read_media_meta(media_id, path)
    name = ""
    if isinstance(meta, dict):
        name = str(meta.get("name") or "").strip()
    if path is not None and not name:
        name = path.name
    return path, name or media_id


def print_plan(slug: str, bucket: str, plan: list[tuple[str, str, list[dict]]]) -> None:
    aliases = CATEGORY_ALIASES.get(bucket) or (bucket or "notes",)
    print(f"#{slug} under {aliases[0]!r} (also matches {', '.join(aliases)})")
    for title, _key, blocks in plan:
        messages = 0
        files = 0
        for block in blocks:
            if block["kind"] == "text":
                messages += len(pack_discord_text(block["text"]))
            else:
                files += 1
                messages += 1
        print(f"  {title} ({messages} messages, {files} files)")
    print("  Table of Contents")


def require_discord():
    try:
        import discord
    except ImportError:
        print(
            "discord.py is missing. From the repo root:\n"
            "  .venv/bin/pip install -r requirements.txt",
            file=sys.stderr,
        )
        raise SystemExit(1) from None
    return discord


def find_category(guild, bucket: str):
    aliases = {name.casefold() for name in (CATEGORY_ALIASES.get(bucket) or (bucket,))}
    for category in guild.categories:
        if category.name.casefold() in aliases:
            return category
    return None


async def ensure_channel(guild, bucket: str, channel_name: str):
    discord = require_discord()
    category = find_category(guild, bucket)
    label = (CATEGORY_ALIASES.get(bucket) or (bucket or "notes",))[0]
    try:
        if category is None:
            category = await guild.create_category(label)
            print(f"Created category {category.name}")
        else:
            print(f"Category {category.name}")
        channel = discord.utils.get(guild.text_channels, name=channel_name)
        if channel is None:
            channel = await guild.create_text_channel(channel_name, category=category)
            print(f"Created #{channel.name}")
        elif channel.category_id != category.id:
            await channel.edit(category=category)
            print(f"Moved #{channel.name} under {category.name}")
        else:
            print(f"Using #{channel.name}")
    except discord.Forbidden:
        client_id = guild.me.id if guild.me else "APPLICATION_ID"
        print(
            "The bot cannot create channels yet. On the Notes Bot role, turn on "
            "Manage Channels, or open this invite and authorize again:\n"
            f"  {invite_url(client_id)}",
            file=sys.stderr,
        )
        raise SystemExit(1) from None
    return channel


async def ensure_thread(channel, title: str):
    discord = require_discord()
    for thread in list(channel.threads):
        if thread.name == title:
            if thread.archived:
                await thread.edit(archived=False)
                print(f"Reopened thread {thread.name}")
            else:
                print(f"Using thread {thread.name}")
            return thread
    try:
        archived = channel.archived_threads(private=False, limit=None)
        async for thread in archived:
            if thread.name != title:
                continue
            await thread.edit(archived=False)
            print(f"Reopened thread {thread.name}")
            return thread
    except (discord.Forbidden, discord.HTTPException):
        pass
    try:
        thread = await channel.create_thread(name=title, type=discord.ChannelType.public_thread)
    except discord.Forbidden:
        client_id = channel.guild.me.id if channel.guild and channel.guild.me else "APPLICATION_ID"
        print(
            "The bot cannot create threads yet. Re-invite it so Create Public Threads is included:\n"
            f"  {invite_url(client_id)}",
            file=sys.stderr,
        )
        raise SystemExit(1) from None
    print(f"Created thread {thread.name}")
    return thread


async def clear_own_messages(channel, user_id: int) -> int:
    discord = require_discord()
    removed = 0
    async for message in channel.history(limit=None):
        if message.author.id != user_id:
            continue
        try:
            await message.delete()
        except discord.HTTPException:
            continue
        removed += 1
    return removed


async def thread_message_link(guild_id: int, thread) -> str:
    discord = require_discord()
    try:
        async for message in thread.history(limit=1, oldest_first=True):
            return f"https://discord.com/channels/{guild_id}/{thread.id}/{message.id}"
    except discord.HTTPException:
        pass
    return f"https://discord.com/channels/{guild_id}/{thread.id}"


async def publish_contents(channel, threads: list, pin_note: dict | None = None) -> None:
    discord = require_discord()
    entries = []
    for thread, key in threads:
        link = await thread_message_link(channel.guild.id, thread)
        entries.append((thread.name, link, section_label(key)))
    text = format_table_of_contents(entries, ordered=True)
    allowed = discord.AllowedMentions.none()
    sent = []
    for chunk in pack_discord_text(text):
        sent.append(await channel.send(chunk, allowed_mentions=allowed))
    if not sent:
        return
    try:
        await sent[0].pin()
    except discord.Forbidden:
        if pin_note is not None and pin_note.get("warned"):
            return
        if pin_note is not None:
            pin_note["warned"] = True
        client_id = channel.guild.me.id if channel.guild and channel.guild.me else "APPLICATION_ID"
        print(
            "The table of contents is the last message, but the bot cannot pin it yet. "
            "Re-invite so Pin Messages is included:\n"
            f"  {invite_url(client_id)}",
            file=sys.stderr,
        )
        return
    async for message in channel.history(limit=6):
        if message.type is discord.MessageType.pins_add:
            try:
                await message.delete()
            except discord.HTTPException:
                pass
    print(f"Pinned Table of Contents in #{channel.name}")


async def post_blocks(channel, blocks: list[dict]) -> int:
    discord = require_discord()
    allowed = discord.AllowedMentions.none()
    sent = 0
    for block in blocks:
        if block["kind"] == "text":
            for chunk in pack_discord_text(block["text"]):
                await channel.send(chunk, allowed_mentions=allowed)
                sent += 1
            continue
        if block["kind"] == "frame":
            uploads = []
            for item in block.get("files") or []:
                file_path = Path(str(item.get("path") or ""))
                if not file_path.is_file() or file_path.stat().st_size > DISCORD_UPLOAD_LIMIT:
                    continue
                uploads.append(discord.File(file_path, filename=str(item.get("name") or file_path.name)))
            text = block.get("text") or None
            if uploads:
                await channel.send(text, files=uploads, allowed_mentions=allowed)
                sent += 1
                print(f"  uploaded {', '.join(item.filename for item in uploads)}", flush=True)
            elif text:
                await channel.send(text, allowed_mentions=allowed)
                sent += 1
            continue
        path, name = media_file(block["media_id"])
        if path is None or path.stat().st_size > DISCORD_UPLOAD_LIMIT:
            if path is not None:
                print(f"  attachment skipped (over 20 MB): {name}", flush=True)
            await channel.send(f"[video: {name}]", allowed_mentions=allowed)
            sent += 1
            continue
        try:
            await channel.send(file=discord.File(path, filename=name), allowed_mentions=allowed)
            sent += 1
            print(f"  uploaded {name}")
        except discord.HTTPException as exc:
            print(f"  attachment skipped ({exc.status} {exc.text}): {name}")
            await channel.send(f"[video: {name}]", allowed_mentions=allowed)
            sent += 1
    return sent


async def import_fighter(guild, slug: str, bucket: str, plan: list[tuple[str, str, list[dict]]], user_id: int, pin_note: dict) -> None:
    print(f"\n#{slug}", flush=True)
    channel = await ensure_channel(guild, bucket, slug)
    removed = await clear_own_messages(channel, user_id)
    if removed:
        print(f"Removed {removed} older bot messages in #{channel.name}", flush=True)
    posted = []
    for title, key, blocks in plan:
        thread = await ensure_thread(channel, title)
        cleared = await clear_own_messages(thread, user_id)
        if cleared:
            print(f"Removed {cleared} older bot messages in {thread.name}", flush=True)
        sent = await post_blocks(thread, blocks)
        print(f"Posted {sent} messages to {thread.name}", flush=True)
        posted.append((thread, key))
    await publish_contents(channel, posted, pin_note)
    print(f"https://discord.com/channels/{guild.id}/{channel.id}", flush=True)


async def order_debut_channels(guild) -> None:
    by_name = {channel.name: channel for channel in guild.text_channels}
    payload = []
    for bucket, slugs in DEBUT_ORDER.items():
        category = find_category(guild, bucket)
        if category is None:
            continue
        position = 0
        for slug in slugs:
            channel = by_name.get(slug)
            if channel is None or channel.category_id != category.id:
                continue
            payload.append({"id": channel.id, "position": position})
            position += 1
    if not payload:
        return
    await guild._state.http.bulk_channel_update(guild.id, payload, reason="Smash Grind debut order")
    print(f"Ordered {len(payload)} channels by debut", flush=True)


def run_bot(args: argparse.Namespace, targets: list[tuple[str, str, list[tuple[str, list[dict]]]]]) -> int:
    discord = require_discord()
    token = os.environ.get("DISCORD_BOT_TOKEN", "").strip()
    if not token:
        print("Missing DISCORD_BOT_TOKEN. Add it to .env.", file=sys.stderr)
        return 1
    guild_id = (args.guild_id or os.environ.get("DISCORD_GUILD_ID", "")).strip()
    if not guild_id:
        print("Missing DISCORD_GUILD_ID. Add it to .env.", file=sys.stderr)
        return 1

    intents = discord.Intents.default()
    intents.guilds = True
    client = discord.Client(intents=intents)
    started = False

    @client.event
    async def on_ready() -> None:
        nonlocal started
        if started:
            return
        started = True
        exit_code = 0
        failures: list[str] = []
        pin_note: dict = {"warned": False}
        try:
            guild = client.get_guild(int(guild_id))
            if guild is None:
                print(f"Bot is not in guild {guild_id}. Invite it, then retry.", file=sys.stderr)
                exit_code = 1
                return
            print(f"Connected as {client.user} in {guild.name}", flush=True)
            for index, (bucket, slug, plan) in enumerate(targets, start=1):
                print(f"[{index}/{len(targets)}]", flush=True)
                try:
                    await import_fighter(guild, slug, bucket, plan, client.user.id, pin_note)
                except SystemExit:
                    raise
                except Exception as exc:  # noqa: BLE001 — keep going through the roster
                    failures.append(f"{slug}: {exc}")
                    print(f"error: {slug}: {exc}", file=sys.stderr, flush=True)
            try:
                await order_debut_channels(guild)
            except Exception as exc:  # noqa: BLE001 — notes are posted even if order fails
                print(f"error: channel order: {exc}", file=sys.stderr, flush=True)
            print(f"Done. {len(targets) - len(failures)} channels imported.", flush=True)
            if failures:
                print("Failed:", flush=True)
                for line in failures:
                    print(f"  {line}", flush=True)
                exit_code = 1
        except SystemExit as exc:
            exit_code = int(exc.code or 1)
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


def main() -> int:
    load_root_env()
    args = parse_args()
    if args.all:
        targets = import_targets()
        if not targets:
            print("No notes to import.", file=sys.stderr)
            return 1
        if args.dry_run:
            for bucket, slug, plan in targets:
                print_plan(slug, bucket, plan)
            print(f"\n{len(targets)} channels")
            return 0
        return run_bot(args, targets)
    slug = args.fighter.strip().lower()
    bucket = debut_bucket(slug)
    plan = load_plan(slug)
    if not plan:
        print(f"No notes or VOD reviews for {slug}.", file=sys.stderr)
        return 1
    if args.dry_run:
        print_plan(slug, bucket, plan)
        return 0
    return run_bot(args, [(bucket, slug, plan)])


if __name__ == "__main__":
    raise SystemExit(main())
