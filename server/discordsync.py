"""Keep Discord fighter channels in step with notes saved on the site.

The media server POSTs `/api/discord/sync` after a notes write. This process
holds one gateway connection, waits briefly so a burst of saves collapses into
one update, then edits the fighter's threads. Text edits reuse the existing
messages, so clips are not uploaded again. A new or renamed VOD review updates
that thread and the channel's table of contents.

  uvicorn server.discordsync:app --host 127.0.0.1 --port 5196

Needs DISCORD_BOT_TOKEN and DISCORD_GUILD_ID in the environment or `.env`.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI
from pydantic import BaseModel, Field

from server.localstore import DATA_DIR, find_media, read_media_meta, read_note_doc
from server.notesimport import (
    MAINS,
    debut_bucket,
    fighter_slug_for_store,
    format_table_of_contents,
    html_to_discord_blocks,
    pack_discord_text,
    plan_fighter_entries,
    section_label,
    store_id_for,
)

# Same invite as scripts/push-discord-notes.py (includes Pin Messages).
INVITE_PERMISSIONS = 2252109051456528
DISCORD_UPLOAD_LIMIT = 20 * 1024 * 1024
DEBOUNCE_SEC = 1.5
TOC_FORMAT = 2
STATE_PATH = DATA_DIR / "discord-sync.json"
ROOT = Path(__file__).resolve().parents[1]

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


def invite_url(client_id: int | str) -> str:
    return (
        "https://discord.com/oauth2/authorize"
        f"?client_id={client_id}&permissions={INVITE_PERMISSIONS}&scope=bot"
    )


def fingerprint(parts: list[dict]) -> str:
    payload = []
    for part in parts:
        kind = part.get("kind")
        if kind == "text":
            payload.append(["text", part.get("text") or ""])
        elif kind == "file":
            payload.append(["file", part.get("media_id") or "", part.get("name") or ""])
        elif kind == "frame":
            names = [item.get("name") or "" for item in part.get("files") or []]
            payload.append(["frame", part.get("text") or "", names])
        else:
            payload.append(["placeholder", part.get("text") or ""])
    raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def resolve_media_part(media_id: str) -> dict:
    path = find_media(media_id)
    meta = read_media_meta(media_id, path)
    name = ""
    if isinstance(meta, dict):
        name = str(meta.get("name") or "").strip()
    if path is not None and not name:
        name = path.name
    label = name or media_id
    if path is None or path.stat().st_size > DISCORD_UPLOAD_LIMIT:
        return {"kind": "placeholder", "text": f"[video: {label}]"}
    return {"kind": "file", "media_id": media_id, "name": label}


def message_parts(blocks: list[dict], resolve=resolve_media_part) -> list[dict]:
    parts: list[dict] = []
    for block in blocks:
        if block.get("kind") == "text":
            for chunk in pack_discord_text(str(block.get("text") or "")):
                parts.append({"kind": "text", "text": chunk})
            continue
        if block.get("kind") == "frame":
            parts.append(
                {
                    "kind": "frame",
                    "text": str(block.get("text") or ""),
                    "files": list(block.get("files") or []),
                }
            )
            continue
        parts.append(resolve(str(block.get("media_id") or "")))
    return parts


def same_layout(parts: list[dict], existing: list[dict]) -> bool:
    """True when the new note can be written by editing messages already in the thread."""
    if len(parts) != len(existing):
        return False
    for part, have in zip(parts, existing):
        if part.get("kind") != have.get("kind"):
            return False
        if part.get("kind") == "file" and part.get("name") != have.get("filename"):
            return False
        if part.get("kind") == "frame":
            names = [item.get("name") or "" for item in part.get("files") or []]
            if names != list(have.get("filenames") or []):
                return False
        if part.get("kind") == "placeholder" and part.get("text") != have.get("text"):
            return False
    return True


def text_replacements(parts: list[dict], existing: list[dict]) -> list[tuple[int, str]]:
    edits: list[tuple[int, str]] = []
    for index, (part, have) in enumerate(zip(parts, existing)):
        if part.get("kind") in {"text", "frame"} and part.get("text") != have.get("text"):
            edits.append((index, str(part.get("text") or "")))
    return edits


def load_entries(slug: str) -> list[dict]:
    notes: dict[str, dict] = {}
    for main in MAINS:
        doc = read_note_doc(store_id_for(main, slug))
        if doc:
            notes[main] = doc
    entries = []
    for item in plan_fighter_entries(notes):
        blocks = html_to_discord_blocks(item["html"])
        parts = message_parts(blocks)
        entries.append({**item, "parts": parts, "hash": fingerprint(parts)})
    return entries


def load_state() -> dict:
    try:
        raw = json.loads(STATE_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {"fighters": {}}
    if not isinstance(raw, dict):
        return {"fighters": {}}
    fighters = raw.get("fighters")
    if not isinstance(fighters, dict):
        raw["fighters"] = {}
    return raw


def save_state(state: dict) -> None:
    STATE_PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp = STATE_PATH.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(state, indent=2) + "\n", encoding="utf-8")
    tmp.replace(STATE_PATH)


def cached_hit(guild, state: dict, entries: list[dict]) -> bool:
    """Skip Discord when this process already published this exact plan."""
    channel_id = state.get("channel_id")
    saved = state.get("threads") if isinstance(state.get("threads"), dict) else None
    if not channel_id or saved is None:
        return False
    if guild.get_channel(int(channel_id)) is None:
        return False
    if state.get("toc_format") != TOC_FORMAT:
        return False
    if set(saved) != {entry["key"] for entry in entries}:
        return False
    for entry in entries:
        info = saved.get(entry["key"]) or {}
        if info.get("hash") != entry["hash"] or info.get("title") != entry["title"]:
            return False
        thread = guild.get_thread(int(info.get("thread_id") or 0))
        if thread is None or getattr(thread, "archived", False):
            return False
    return True


class Hub:
    def __init__(self) -> None:
        self.client = None
        self.status = "starting"
        self.ready = asyncio.Event()
        self.queue: asyncio.Queue[tuple[str, bool]] = asyncio.Queue()
        self.debounce: dict[str, asyncio.Task] = {}
        self.sync_flags: dict[str, dict[str, bool]] = {}
        self.lock = asyncio.Lock()
        self.pin_warned = False
        self.guild_id = 0


hub = Hub()


def schedule(slug: str, *, contents_only: bool = False) -> None:
    flag = hub.sync_flags.get(slug)
    if flag is None:
        flag = {"contents_only": contents_only}
        hub.sync_flags[slug] = flag
    else:
        # A note edit wins over a table-of-contents-only refresh.
        flag["contents_only"] = flag["contents_only"] and contents_only
    previous = hub.debounce.pop(slug, None)
    if previous is not None:
        previous.cancel()

    async def wait_then_queue() -> None:
        try:
            await asyncio.sleep(DEBOUNCE_SEC)
        except asyncio.CancelledError:
            return
        hub.debounce.pop(slug, None)
        current = hub.sync_flags.pop(slug, flag)
        await hub.queue.put((slug, bool(current.get("contents_only"))))

    hub.debounce[slug] = asyncio.create_task(wait_then_queue())


async def run_worker() -> None:
    await hub.ready.wait()
    while True:
        slug, contents_only = await hub.queue.get()
        batch = [(slug, contents_only)]
        while True:
            try:
                batch.append(hub.queue.get_nowait())
            except asyncio.QueueEmpty:
                break
        ordered: list[tuple[str, bool]] = []
        seen: dict[str, int] = {}
        for item_slug, item_contents_only in batch:
            if item_slug in seen:
                index = seen[item_slug]
                # A note edit wins over a table-of-contents-only refresh.
                ordered[index] = (item_slug, ordered[index][1] and item_contents_only)
                continue
            seen[item_slug] = len(ordered)
            ordered.append((item_slug, item_contents_only))
        try:
            if hub.status != "ready" or hub.client is None:
                for item_slug, _contents_only in ordered:
                    print(f"Discord sync skipped #{item_slug}: {hub.status}", flush=True)
                continue
            async with hub.lock:
                for item_slug, item_contents_only in ordered:
                    try:
                        await sync_fighter(hub.client, item_slug, contents_only=item_contents_only)
                    except Exception as exc:  # noqa: BLE001 — one fighter must not stop the worker
                        print(f"Discord sync #{item_slug}: {exc}", flush=True)
        finally:
            for _ in batch:
                hub.queue.task_done()


async def run_gateway() -> None:
    load_root_env()
    token = os.environ.get("DISCORD_BOT_TOKEN", "").strip()
    guild_raw = os.environ.get("DISCORD_GUILD_ID", "").strip()
    try:
        hub.guild_id = int(guild_raw) if guild_raw else 0
    except ValueError:
        hub.guild_id = 0
    if not token or not hub.guild_id:
        hub.status = "unconfigured"
        print("Discord sync idle: set DISCORD_BOT_TOKEN and DISCORD_GUILD_ID", flush=True)
        hub.ready.set()
        return
    import discord

    intents = discord.Intents.default()
    intents.guilds = True
    client = discord.Client(intents=intents)
    hub.client = client

    @client.event
    async def on_ready() -> None:
        if hub.status == "ready":
            return
        hub.status = "ready"
        print(f"Discord sync connected as {client.user}", flush=True)
        hub.ready.set()

    try:
        await client.start(token)
    except discord.LoginFailure:
        hub.status = "login_failed"
        print("Discord sync: Discord rejected the bot token", flush=True)
        hub.ready.set()
    except asyncio.CancelledError:
        raise
    except Exception as exc:  # noqa: BLE001 — keep the HTTP server up
        hub.status = "error"
        print(f"Discord sync gateway error: {exc}", flush=True)
        hub.ready.set()


def find_category(guild, bucket: str):
    aliases = {name.casefold() for name in (CATEGORY_ALIASES.get(bucket) or (bucket,))}
    for category in guild.categories:
        if category.name.casefold() in aliases:
            return category
    return None


async def ensure_channel(guild, bucket: str, channel_name: str):
    import discord

    category = find_category(guild, bucket)
    label = (CATEGORY_ALIASES.get(bucket) or (bucket or "notes",))[0]
    created = False
    moved = False
    if category is None:
        category = await guild.create_category(label)
        print(f"Created category {category.name}", flush=True)
    channel = discord.utils.get(guild.text_channels, name=channel_name)
    if channel is None:
        channel = await guild.create_text_channel(channel_name, category=category)
        created = True
        print(f"Created #{channel.name}", flush=True)
    elif channel.category_id != category.id:
        await channel.edit(category=category)
        moved = True
        print(f"Moved #{channel.name} under {category.name}", flush=True)
    return channel, created or moved


async def order_category(guild, bucket: str) -> None:
    from server.notesimport import DEBUT_ORDER

    category = find_category(guild, bucket)
    if category is None:
        return
    by_name = {channel.name: channel for channel in guild.text_channels}
    payload = []
    position = 0
    for slug in DEBUT_ORDER.get(bucket, ()):
        channel = by_name.get(slug)
        if channel is None or channel.category_id != category.id:
            continue
        payload.append({"id": channel.id, "position": position})
        position += 1
    if payload:
        await guild._state.http.bulk_channel_update(guild.id, payload, reason="Smash Grind debut order")


async def list_threads(guild, channel) -> dict[int, Any]:
    import discord

    found: dict[int, Any] = {}
    try:
        active = await guild.active_threads()
    except discord.HTTPException:
        active = []
    for thread in list(active) + list(channel.threads):
        if getattr(thread, "parent_id", None) == channel.id:
            found[thread.id] = thread
    try:
        archived = channel.archived_threads(private=False, limit=None)
        async for thread in archived:
            found[thread.id] = thread
    except discord.HTTPException:
        pass
    return found


def take_thread(pool: dict[int, Any], entry: dict, saved: dict | None):
    thread_id = int((saved or {}).get("thread_id") or 0)
    if thread_id and thread_id in pool:
        return pool.pop(thread_id)
    title = entry["title"]
    for key, thread in list(pool.items()):
        if thread.name == title:
            return pool.pop(key)
    return None


def describe_message(message, bot_id: int) -> dict | None:
    if message.author.id != bot_id:
        return None
    if message.attachments:
        if (message.content or "").strip():
            return {
                "kind": "frame",
                "text": message.content or "",
                "filenames": [item.filename for item in message.attachments],
            }
        return {"kind": "file", "filename": message.attachments[0].filename}
    content = message.content or ""
    if content.startswith("[video: ") and content.endswith("]"):
        return {"kind": "placeholder", "text": content}
    return {"kind": "text", "text": content}


async def post_parts(channel, parts: list[dict]) -> list:
    import discord

    allowed = discord.AllowedMentions.none()
    sent = []
    for part in parts:
        if part["kind"] == "frame":
            from pathlib import Path

            uploads = []
            for item in part.get("files") or []:
                path = Path(str(item.get("path") or ""))
                if not path.is_file() or path.stat().st_size > DISCORD_UPLOAD_LIMIT:
                    continue
                uploads.append(discord.File(path, filename=str(item.get("name") or path.name)))
            text = part.get("text") or None
            if uploads:
                sent.append(await channel.send(text, files=uploads, allowed_mentions=allowed))
                print(f"  uploaded {', '.join(item.filename for item in uploads)}", flush=True)
            elif text:
                sent.append(await channel.send(text, allowed_mentions=allowed))
            continue
        if part["kind"] == "text" or part["kind"] == "placeholder":
            sent.append(await channel.send(part["text"], allowed_mentions=allowed))
            continue
        path = find_media(part["media_id"])
        if path is None:
            sent.append(await channel.send(f"[video: {part['name']}]", allowed_mentions=allowed))
            continue
        try:
            sent.append(
                await channel.send(file=discord.File(path, filename=part["name"]), allowed_mentions=allowed)
            )
            print(f"  uploaded {part['name']}", flush=True)
        except discord.HTTPException as exc:
            print(f"  attachment skipped ({exc.status}): {part['name']}", flush=True)
            sent.append(await channel.send(f"[video: {part['name']}]", allowed_mentions=allowed))
    return sent


async def apply_parts(thread, parts: list[dict], bot_id: int) -> int | None:
    import discord

    messages = []
    async for message in thread.history(limit=None, oldest_first=True):
        if message.author.id == bot_id and message.type is discord.MessageType.default:
            messages.append(message)
    described = [describe_message(message, bot_id) for message in messages]
    described = [item for item in described if item is not None]
    if messages and same_layout(parts, described):
        allowed = discord.AllowedMentions.none()
        for index, text in text_replacements(parts, described):
            await messages[index].edit(content=text, allowed_mentions=allowed)
        return messages[0].id
    for message in messages:
        try:
            await message.delete()
        except discord.HTTPException:
            pass
    sent = await post_parts(thread, parts)
    return sent[0].id if sent else None


async def retire_thread(thread, bot_id: int) -> None:
    import discord

    try:
        await thread.delete()
        print(f"Removed thread {thread.name}", flush=True)
        return
    except discord.Forbidden:
        pass
    except discord.HTTPException as exc:
        print(f"Could not remove thread {thread.name}: {exc}", flush=True)
        return
    async for message in thread.history(limit=None):
        if message.author.id != bot_id:
            continue
        try:
            await message.delete()
        except discord.HTTPException:
            pass
    try:
        await thread.edit(archived=True)
        print(f"Archived thread {thread.name}", flush=True)
    except discord.HTTPException as exc:
        print(f"Could not archive thread {thread.name}: {exc}", flush=True)


def is_contents_heading(content: str) -> bool:
    text = (content or "").lstrip()
    return text.startswith("# Table of Contents") or text.startswith("**Table of Contents**")


def message_link(guild_id: int, thread_id: int, message_id: int | None) -> str:
    if message_id:
        return f"https://discord.com/channels/{guild_id}/{thread_id}/{message_id}"
    return f"https://discord.com/channels/{guild_id}/{thread_id}"


async def sync_contents(channel, threads: list[tuple], bot_id: int) -> None:
    import discord

    entries = []
    for row in threads:
        title, thread_id, message_id = row[0], row[1], row[2]
        section = row[3] if len(row) > 3 else ""
        entries.append((title, message_link(channel.guild.id, thread_id, message_id), section))
    chunks = (
        pack_discord_text(format_table_of_contents(entries, ordered=True)) if entries else []
    )
    system = {discord.MessageType.thread_created, discord.MessageType.pins_add}
    prefix: list = []
    run: list = []
    toc: list = []
    async for message in channel.history(limit=120):
        if (
            message.author.id == bot_id
            and message.type is discord.MessageType.default
            and not toc
        ):
            run.append(message)
            if is_contents_heading(message.content or ""):
                toc = list(reversed(run))
                run = []
                break
            continue
        if run:
            prefix.extend(run)
            run = []
        prefix.append(message)
    deletable = [message for message in prefix if message.type in system]
    blocked = [message for message in prefix if message.type not in system]
    allowed = discord.AllowedMentions.none()
    contents = [message.content or "" for message in toc]
    if toc and not blocked and contents == chunks:
        for message in deletable:
            try:
                await message.delete()
            except discord.HTTPException:
                pass
        return
    if toc and not blocked and len(toc) == len(chunks):
        for message, chunk in zip(toc, chunks):
            if (message.content or "") != chunk:
                await message.edit(content=chunk, allowed_mentions=allowed)
        for message in deletable:
            try:
                await message.delete()
            except discord.HTTPException:
                pass
        await pin_contents(toc[0])
        return
    for message in toc + deletable:
        try:
            await message.delete()
        except discord.HTTPException:
            pass
    if not chunks:
        return
    sent = []
    for chunk in chunks:
        sent.append(await channel.send(chunk, allowed_mentions=allowed))
    if sent:
        await pin_contents(sent[0])


async def pin_contents(message) -> None:
    import discord

    if getattr(message, "pinned", False):
        return
    try:
        await message.pin()
    except discord.Forbidden:
        if hub.pin_warned:
            return
        hub.pin_warned = True
        client_id = message.guild.me.id if message.guild and message.guild.me else "APPLICATION_ID"
        print(
            "Table of contents is last, but the bot cannot pin it yet. "
            "Re-invite so Pin Messages is included:\n"
            f"  {invite_url(client_id)}",
            flush=True,
        )
    except discord.HTTPException:
        return
    async for item in message.channel.history(limit=6):
        if item.type is discord.MessageType.pins_add:
            try:
                await item.delete()
            except discord.HTTPException:
                pass


async def channel_is_only_ours(channel, threads: dict, bot_id: int) -> bool:
    import discord

    for thread in threads.values():
        owner = getattr(thread, "owner_id", None)
        if owner and owner != bot_id:
            return False
    async for message in channel.history(limit=50):
        if message.type in {discord.MessageType.thread_created, discord.MessageType.pins_add}:
            continue
        if message.author.id != bot_id:
            return False
    return True


async def clear_fighter(guild, slug: str, state: dict) -> None:
    import discord

    fighters = state.setdefault("fighters", {})
    record = fighters.get(slug) if isinstance(fighters.get(slug), dict) else {}
    channel = None
    channel_id = record.get("channel_id")
    if channel_id:
        channel = guild.get_channel(int(channel_id))
    if channel is None:
        channel = discord.utils.get(guild.text_channels, name=slug)
    if channel is None:
        fighters.pop(slug, None)
        save_state(state)
        return
    bot_id = guild.me.id if guild.me else 0
    threads = await list_threads(guild, channel)
    if await channel_is_only_ours(channel, threads, bot_id):
        await channel.delete(reason="Smash Grind notes removed")
        print(f"Removed #{slug}", flush=True)
    else:
        for thread in threads.values():
            if getattr(thread, "owner_id", None) == bot_id:
                await retire_thread(thread, bot_id)
        await sync_contents(channel, [], bot_id)
        print(f"Cleared bot notes in #{slug}", flush=True)
    fighters.pop(slug, None)
    save_state(state)


async def first_message_id(thread) -> int | None:
    import discord

    try:
        async for message in thread.history(limit=1, oldest_first=True):
            return message.id
    except discord.HTTPException:
        return None
    return None


async def sync_fighter(client, slug: str, *, contents_only: bool = False) -> None:
    import discord

    slug = slug.strip().lower()
    bucket = debut_bucket(slug)
    if not bucket:
        return
    entries = load_entries(slug)
    state = load_state()
    fighters = state.setdefault("fighters", {})
    saved_fighter = fighters.get(slug) if isinstance(fighters.get(slug), dict) else {}
    guild = client.get_guild(hub.guild_id)
    if guild is None:
        guild = await client.fetch_guild(hub.guild_id)
    if not entries:
        await clear_fighter(guild, slug, state)
        return
    if cached_hit(guild, saved_fighter, entries):
        print(f"#{slug} unchanged", flush=True)
        return

    bot_id = client.user.id
    try:
        channel, placed = await ensure_channel(guild, bucket, slug)
    except discord.Forbidden:
        client_id = guild.me.id if guild.me else "APPLICATION_ID"
        print(
            f"Discord sync cannot edit channels for #{slug}. Re-invite the bot:\n  {invite_url(client_id)}",
            flush=True,
        )
        return
    if placed:
        try:
            await order_category(guild, bucket)
        except Exception as exc:  # noqa: BLE001 — the notes still publish if order fails
            print(f"channel order: {exc}", flush=True)

    pool = await list_threads(guild, channel)
    saved_threads = saved_fighter.get("threads") if isinstance(saved_fighter.get("threads"), dict) else {}
    published: list[tuple] = []
    stored: dict[str, dict] = {}
    changed = 0
    for entry in entries:
        previous = saved_threads.get(entry["key"]) if isinstance(saved_threads.get(entry["key"]), dict) else None
        thread = take_thread(pool, entry, previous)
        created = thread is None
        if created:
            thread = await channel.create_thread(name=entry["title"], type=discord.ChannelType.public_thread)
            print(f"Created thread {thread.name}", flush=True)
        elif thread.archived:
            await thread.edit(archived=False, name=entry["title"])
        elif thread.name != entry["title"]:
            await thread.edit(name=entry["title"])
            print(f"Renamed thread to {entry['title']}", flush=True)
        trusted = bool(
            previous
            and previous.get("hash") == entry["hash"]
            and int(previous.get("thread_id") or 0) == thread.id
        )
        if trusted:
            first_id = int(previous.get("first_message_id") or 0) or None
        elif contents_only and not created:
            first_id = await first_message_id(thread)
            if first_id is None:
                first_id = await apply_parts(thread, entry["parts"], bot_id)
                changed += 1
        else:
            first_id = await apply_parts(thread, entry["parts"], bot_id)
            changed += 1
            print(f"Updated {entry['title']}", flush=True)
        published.append((entry["title"], thread.id, first_id, section_label(entry["key"])))
        stored[entry["key"]] = {
            "thread_id": thread.id,
            "title": entry["title"],
            "hash": entry["hash"],
            "first_message_id": first_id,
        }
    if not contents_only:
        for thread in pool.values():
            if getattr(thread, "owner_id", None) == bot_id:
                await retire_thread(thread, bot_id)
                changed += 1
    await sync_contents(channel, published, bot_id)
    fighters[slug] = {"channel_id": channel.id, "threads": stored, "toc_format": TOC_FORMAT}
    save_state(state)
    print(
        f"#{slug} synced ({changed} thread{'s' if changed != 1 else ''} updated) "
        f"https://discord.com/channels/{guild.id}/{channel.id}",
        flush=True,
    )


class SyncBody(BaseModel):
    store_id: str = Field(..., min_length=1)
    contents_only: bool = False


@asynccontextmanager
async def lifespan(app: FastAPI):
    gateway = asyncio.create_task(run_gateway())
    worker = asyncio.create_task(run_worker())
    yield
    worker.cancel()
    if hub.client is not None and not hub.client.is_closed():
        await hub.client.close()
    gateway.cancel()
    for task in (worker, gateway):
        try:
            await task
        except (asyncio.CancelledError, Exception):
            pass


app = FastAPI(title="Smash Grind Discord sync", lifespan=lifespan)


@app.get("/api/discord/health")
async def health() -> dict[str, Any]:
    return {"ok": True, "discord": hub.status}


@app.post("/api/discord/sync")
async def sync_route(body: SyncBody) -> dict[str, Any]:
    slug = fighter_slug_for_store(body.store_id)
    if not slug:
        return {"ok": True, "skipped": True}
    schedule(slug, contents_only=body.contents_only)
    return {"ok": True, "slug": slug}
