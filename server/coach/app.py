"""FastAPI: matchup coach health, retrieve, ask, reindex, metrics, threads."""

from __future__ import annotations

import json
import os
from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, Field

from .ask import ask, ask_stream_events
from .embed import embed_status
from .index import index_stats, rebuild_if_stale, rebuild_index, reindex_store
from .llm import chat_completion, how_to_start, try_discover
from .metrics import snapshot as metrics_snapshot
from .organize import organize_stream_events
from .paths import ensure_coach_dirs
from .queue import AskBusy, acquire_ask_slot
from .retrieve import retrieve
from .threads import load_thread, save_thread
from .topics import scan_topics

HOST = os.environ.get("SMASH_GRIND_COACH_HOST", "127.0.0.1")
PORT = int(os.environ.get("SMASH_GRIND_COACH_PORT", "5195"))

app = FastAPI(title="Smash Grind Coach")


class CompleteBody(BaseModel):
    prompt: str = Field(..., min_length=1)
    max_tokens: int = 256


class RetrieveBody(BaseModel):
    query: str = Field(..., min_length=1)
    main: str | None = None
    opponent: str | None = None
    k: int = 10


class AskBody(BaseModel):
    query: str = Field(..., min_length=1)
    main: str | None = None
    opponent: str | None = None
    history: list[dict[str, str]] = Field(default_factory=list)
    stream: bool = False
    use_tools: bool = True


class OrganizeBody(BaseModel):
    selection_html: str = ""
    selection_text: str = Field(..., min_length=1)
    main: str | None = None
    opponent: str | None = None
    stream: bool = False


class TopicPassage(BaseModel):
    id: str
    text: str = Field(..., min_length=1)


class TopicsBody(BaseModel):
    passages: list[TopicPassage] = Field(..., min_length=1)
    main: str | None = None
    opponent: str | None = None


class ReindexBody(BaseModel):
    store_id: str | None = None


class ThreadBody(BaseModel):
    main: str
    opponent: str
    messages: list[dict[str, Any]] = Field(default_factory=list)


@app.on_event("startup")
def _startup() -> None:
    ensure_coach_dirs()
    rebuild_if_stale()


@app.get("/api/coach/health")
def health():
    endpoint, err = try_discover()
    stats = index_stats()
    emb = embed_status()
    return {
        "ok": True,
        "llm_ok": endpoint is not None and endpoint.vllm_ok,
        "api_base": endpoint.api_base if endpoint else None,
        "model": endpoint.model if endpoint else None,
        "llm_source": endpoint.source if endpoint else None,
        "llm_error": err,
        "how_to_start": how_to_start() if err else None,
        "index_ok": bool(stats.get("ok")),
        "chunk_count": stats.get("chunk_count", 0),
        "index": stats,
        "embed": emb,
    }


@app.post("/api/coach/complete")
def complete(body: CompleteBody):
    """Smoke-test completion with no retrieval. Not the product UI."""
    endpoint, err = try_discover()
    if not endpoint:
        raise HTTPException(503, err or "llm unavailable")
    import httpx

    with httpx.Client() as client:
        data = chat_completion(
            client,
            api_base=endpoint.api_base,
            model=endpoint.model,
            messages=[{"role": "user", "content": body.prompt}],
            max_tokens=body.max_tokens,
            timeout_sec=60.0,
        )
    msg = ((data.get("choices") or [{}])[0].get("message") or {})
    return {
        "text": msg.get("content") or "",
        "model": endpoint.model,
        "usage": data.get("usage"),
    }


@app.post("/api/coach/retrieve")
def retrieve_endpoint(body: RetrieveBody):
    from . import metrics

    metrics.incr("retrieves")
    chunks = retrieve(body.query, main=body.main, opponent=body.opponent, k=body.k)
    if not chunks:
        metrics.incr("empty_retrieves")
    metrics.note_chunks([c.kind for c in chunks])
    return {"chunks": [c.to_dict() for c in chunks], "count": len(chunks)}


@app.post("/api/coach/reindex")
def reindex_endpoint(body: ReindexBody | None = None):
    body = body or ReindexBody()
    if body.store_id:
        return reindex_store(body.store_id)
    return rebuild_index()


@app.post("/api/coach/organize")
async def organize_endpoint(body: OrganizeBody):
    return StreamingResponse(
        _ndjson_organize_queued(body),
        media_type="application/x-ndjson",
    )


@app.post("/api/coach/topics")
async def topics_endpoint(body: TopicsBody):
    try:
        async with acquire_ask_slot(timeout=90.0):
            import asyncio

            return await asyncio.to_thread(
                scan_topics,
                [p.model_dump() for p in body.passages],
                main=body.main,
                opponent=body.opponent,
            )
    except AskBusy as exc:
        return JSONResponse(
            status_code=429,
            content={"error": "busy", "detail": str(exc)},
            headers={"Retry-After": str(int(exc.retry_after))},
        )


@app.post("/api/coach/ask")
async def ask_endpoint(body: AskBody, request: Request):
    want_stream = body.stream or (request.headers.get("accept") or "").startswith(
        "application/x-ndjson"
    )
    if want_stream:
        return StreamingResponse(
            _ndjson_ask_queued(body),
            media_type="application/x-ndjson",
        )
    try:
        async with acquire_ask_slot(timeout=90.0):
            import asyncio

            result = await asyncio.to_thread(
                ask,
                body.query,
                main=body.main,
                opponent=body.opponent,
                history=body.history,
                use_tools=body.use_tools,
            )
            return result
    except AskBusy as exc:
        return JSONResponse(
            status_code=429,
            content={"error": "busy", "detail": str(exc)},
            headers={"Retry-After": str(int(exc.retry_after))},
        )


async def _ndjson_ask_queued(body: AskBody):
    import asyncio

    try:
        async with acquire_ask_slot(timeout=90.0):
            async for line in _ndjson_ask(body):
                yield line
    except AskBusy as exc:
        yield json.dumps(
            {"type": "error", "error": "busy", "retry_after": exc.retry_after},
            ensure_ascii=False,
        ) + "\n"


async def _ndjson_organize_queued(body: OrganizeBody):
    import asyncio

    try:
        async with acquire_ask_slot(timeout=90.0):
            async for line in _ndjson_organize(body):
                yield line
    except AskBusy as exc:
        yield json.dumps(
            {"type": "error", "error": "busy", "retry_after": exc.retry_after},
            ensure_ascii=False,
        ) + "\n"


async def _ndjson_organize(body: OrganizeBody):
    import asyncio

    queue: asyncio.Queue = asyncio.Queue()

    def run():
        try:
            for event in organize_stream_events(
                selection_html=body.selection_html,
                selection_text=body.selection_text,
                main=body.main,
                opponent=body.opponent,
            ):
                queue.put_nowait(event)
        except Exception as exc:  # noqa: BLE001
            queue.put_nowait({"type": "error", "error": str(exc)})
        finally:
            queue.put_nowait(None)

    loop = asyncio.get_event_loop()
    loop.run_in_executor(None, run)
    while True:
        event = await queue.get()
        if event is None:
            break
        yield json.dumps(event, ensure_ascii=False) + "\n"


async def _ndjson_ask(body: AskBody):
    import asyncio

    queue: asyncio.Queue = asyncio.Queue()

    def run():
        try:
            for event in ask_stream_events(
                body.query,
                main=body.main,
                opponent=body.opponent,
                history=body.history,
            ):
                queue.put_nowait(event)
        except Exception as exc:  # noqa: BLE001
            queue.put_nowait({"type": "error", "error": str(exc)})
        finally:
            queue.put_nowait(None)

    loop = asyncio.get_event_loop()
    loop.run_in_executor(None, run)
    while True:
        event = await queue.get()
        if event is None:
            break
        yield json.dumps(event, ensure_ascii=False) + "\n"


@app.get("/api/coach/metrics")
def metrics_endpoint():
    return metrics_snapshot()


@app.get("/api/coach/thread")
def get_thread(main: str, opponent: str):
    return load_thread(main, opponent)


@app.put("/api/coach/thread")
def put_thread(body: ThreadBody):
    return save_thread(body.main, body.opponent, body.messages)


def main() -> None:
    import uvicorn

    uvicorn.run("server.coach.app:app", host=HOST, port=PORT, reload=False)


if __name__ == "__main__":
    main()
