"""Discover and call the shared scheduler Qwen (OpenAI-compatible). Never starts a model."""

from __future__ import annotations

import json
import os
import time
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx

DEFAULT_SERVED_MODEL = "Qwen3.8-27B-4bit"
DEFAULT_VLLM_PORT = 8000
DEFAULT_GATEWAY = "http://127.0.0.1:8766"
SCHEDULER_STACK = Path.home() / "projects" / "scheduler" / "scripts" / "scheduler-local-stack.sh"

QWEN_INSTRUCT_TEMPERATURE = 0.7
QWEN_INSTRUCT_TOP_P = 0.8
QWEN_TOP_K = 20


@dataclass(frozen=True, slots=True)
class LocalVllmEndpoint:
    api_base: str
    model: str
    source: str
    max_model_len: int | None = None
    gateway_origin: str | None = None
    vllm_ok: bool = True


@dataclass(frozen=True, slots=True)
class StreamDelta:
    content: str | None = None
    thinking: str | None = None
    finish_reason: str | None = None


def _env(*names: str, default: str = "") -> str:
    for name in names:
        v = (os.environ.get(name) or "").strip()
        if v:
            return v
    return default


def normalize_api_base(raw: str) -> str:
    base = raw.strip().rstrip("/")
    if not base:
        return f"http://127.0.0.1:{DEFAULT_VLLM_PORT}/v1"
    if not base.endswith("/v1"):
        base = base + "/v1"
    return base


def served_name_from_path_or_id(raw: str) -> str:
    p = Path(raw).expanduser()
    if p.is_dir():
        return p.name
    return raw.rstrip("/").split("/")[-1] or DEFAULT_SERVED_MODEL


def default_model_hint() -> str:
    home = Path.home() / "models"
    for dirname in ("Qwen3.8-27B-4bit", "gemma-4-26B-A4B-it", "gemma-4-26B-A4B"):
        if (home / dirname).is_dir():
            return dirname
    return DEFAULT_SERVED_MODEL


def gateway_origin() -> str:
    return _env(
        "NEETCODE_SCHEDULER_GATEWAY",
        "MLX_SCHEDULER_LLM_API",
        "SCHEDULER_GATEWAY_URL",
        default=DEFAULT_GATEWAY,
    ).rstrip("/")


def how_to_start() -> str:
    script = SCHEDULER_STACK
    if script.is_file():
        return (
            "Start the shared scheduler stack (do not launch a second local LLM):\n"
            f"  {script} start"
        )
    return (
        "Start the Qwen 4-bit server once on :8000, then set "
        "VLLM_14B_BASE_URL=http://127.0.0.1:8000/v1"
    )


def _probe_models(
    client: httpx.Client, api_base: str, *, timeout_sec: float = 3.0
) -> tuple[list[str], int | None]:
    url = normalize_api_base(api_base) + "/models"
    r = client.get(url, timeout=timeout_sec)
    r.raise_for_status()
    data = r.json()
    ids: list[str] = []
    max_len: int | None = None
    for item in data.get("data") or []:
        mid = item.get("id")
        if mid:
            ids.append(str(mid))
        mml = item.get("max_model_len")
        if isinstance(mml, int) and mml > 0 and max_len is None:
            max_len = mml
    return ids, max_len


def _read_gateway_health(
    client: httpx.Client, origin: str, *, timeout_sec: float = 2.0
) -> dict[str, Any] | None:
    try:
        r = client.get(f"{origin.rstrip('/')}/health", timeout=timeout_sec)
        r.raise_for_status()
        data = r.json()
        return data if isinstance(data, dict) else None
    except (httpx.HTTPError, ValueError):
        return None


def discover_local_vllm(
    client: httpx.Client,
    *,
    api_base_override: str | None = None,
    model_override: str | None = None,
    wait_sec: float = 0.0,
) -> LocalVllmEndpoint:
    deadline = time.monotonic() + max(0.0, wait_sec)
    last_err = "vLLM not reachable"
    while True:
        try:
            return _discover_once(
                client,
                api_base_override=api_base_override,
                model_override=model_override,
            )
        except RuntimeError as exc:
            last_err = str(exc)
            if time.monotonic() >= deadline:
                raise RuntimeError(last_err) from exc
            time.sleep(2.0)


def try_discover(client: httpx.Client | None = None) -> tuple[LocalVllmEndpoint | None, str | None]:
    """Soft discovery for /health — never raises."""
    owns = client is None
    if owns:
        client = httpx.Client()
    try:
        return discover_local_vllm(client), None
    except RuntimeError as exc:
        return None, str(exc)
    finally:
        if owns:
            client.close()


def _discover_once(
    client: httpx.Client,
    *,
    api_base_override: str | None,
    model_override: str | None,
) -> LocalVllmEndpoint:
    env_base = _env("NEETCODE_VLLM_BASE_URL", "VLLM_14B_BASE_URL", "VLLM_BASE_URL")
    env_model = _env(
        "NEETCODE_VLLM_MODEL",
        "VLLM_14B_MODEL",
        "SCHEDULER_VLLM_SERVED_NAME",
        "VLLM_MODEL",
        "SCHEDULER_MODEL",
    )
    if env_model:
        env_model = served_name_from_path_or_id(env_model)

    preferred_base = (api_base_override or env_base or "").strip()
    if preferred_base:
        api_base = normalize_api_base(preferred_base)
        try:
            ids, max_len = _probe_models(client, api_base)
        except httpx.HTTPError as exc:
            raise RuntimeError(
                f"Configured vLLM at {api_base} is not answering /models ({exc}).\n{how_to_start()}"
            ) from exc
        model = model_override or env_model or (ids[0] if ids else default_model_hint())
        if ids and model not in ids:
            model = ids[0]
        return LocalVllmEndpoint(
            api_base=api_base,
            model=model,
            source="cli" if api_base_override else "env VLLM_14B_BASE_URL",
            max_model_len=max_len,
        )

    gw = gateway_origin()
    health = _read_gateway_health(client, gw)
    if health and str(health.get("backend", "")).lower() == "vllm":
        api_base = normalize_api_base(
            str(health.get("vllm_api_base") or f"http://127.0.0.1:{DEFAULT_VLLM_PORT}/v1")
        )
        vllm_ok = bool(health.get("vllm_ok"))
        model = model_override or env_model or str(
            health.get("vllm_model") or health.get("model") or default_model_hint()
        )
        model = served_name_from_path_or_id(model)
        if not vllm_ok:
            raise RuntimeError(
                f"Scheduler gateway at {gw} is up, but vLLM is still loading "
                f"(vllm_ok=false). Wait for the model, then retry.\n"
                f"  Gateway reports: {api_base} model={model}\n"
                f"  Watch: {SCHEDULER_STACK} logs"
            )
        try:
            ids, max_len = _probe_models(client, api_base)
        except httpx.HTTPError as exc:
            raise RuntimeError(
                f"Gateway says vLLM is at {api_base}, but /models failed ({exc}).\n{how_to_start()}"
            ) from exc
        if ids and model not in ids:
            model = ids[0]
        return LocalVllmEndpoint(
            api_base=api_base,
            model=model,
            source=f"scheduler gateway {gw}/health",
            max_model_len=max_len,
            gateway_origin=gw,
            vllm_ok=True,
        )

    port = _env("SCHEDULER_VLLM_PORT", default=str(DEFAULT_VLLM_PORT))
    api_base = normalize_api_base(f"http://127.0.0.1:{port}/v1")
    try:
        ids, max_len = _probe_models(client, api_base)
    except httpx.HTTPError as exc:
        raise RuntimeError(
            f"No shared vLLM found (tried env, gateway {gw}, {api_base}).\n"
            f"Last error: {exc}\n{how_to_start()}"
        ) from exc
    model = model_override or env_model or (ids[0] if ids else default_model_hint())
    if ids and model not in ids:
        model = ids[0]
    return LocalVllmEndpoint(
        api_base=api_base,
        model=model,
        source=f"direct probe :{port}",
        max_model_len=max_len,
    )


def build_chat_completion_body(
    *,
    model: str,
    messages: list[dict[str, Any]],
    temperature: float = QWEN_INSTRUCT_TEMPERATURE,
    top_p: float = QWEN_INSTRUCT_TOP_P,
    max_tokens: int = 1024,
    stream: bool = False,
    enable_thinking: bool = False,
    top_k: int | None = QWEN_TOP_K,
    tools: list[dict[str, Any]] | None = None,
    tool_choice: str | None = None,
) -> dict[str, Any]:
    body: dict[str, Any] = {
        "model": model,
        "messages": messages,
        "temperature": float(temperature),
        "top_p": float(top_p),
        "max_tokens": int(max_tokens),
        "stream": bool(stream),
        "chat_template_kwargs": {"enable_thinking": bool(enable_thinking)},
    }
    if top_k is not None and int(top_k) > 0:
        body["top_k"] = int(top_k)
    if tools:
        body["tools"] = tools
        if tool_choice is not None:
            body["tool_choice"] = tool_choice
    return body


def chat_completion(
    client: httpx.Client,
    *,
    api_base: str,
    model: str,
    messages: list[dict[str, Any]],
    temperature: float = QWEN_INSTRUCT_TEMPERATURE,
    top_p: float = QWEN_INSTRUCT_TOP_P,
    max_tokens: int = 1024,
    timeout_sec: float = 90.0,
    tools: list[dict[str, Any]] | None = None,
    tool_choice: str | None = None,
) -> dict[str, Any]:
    url = api_base.rstrip("/") + "/chat/completions"
    body = build_chat_completion_body(
        model=model,
        messages=messages,
        temperature=temperature,
        top_p=top_p,
        max_tokens=max_tokens,
        stream=False,
        enable_thinking=False,
        tools=tools,
        tool_choice=tool_choice,
    )
    r = client.post(url, json=body, timeout=httpx.Timeout(timeout_sec, read=timeout_sec))
    r.raise_for_status()
    return r.json()


def chat_completion_stream(
    client: httpx.Client,
    *,
    api_base: str,
    model: str,
    messages: list[dict[str, Any]],
    temperature: float = QWEN_INSTRUCT_TEMPERATURE,
    top_p: float = QWEN_INSTRUCT_TOP_P,
    max_tokens: int = 1024,
    timeout_sec: float = 90.0,
) -> Iterator[StreamDelta]:
    url = api_base.rstrip("/") + "/chat/completions"
    body = build_chat_completion_body(
        model=model,
        messages=messages,
        temperature=temperature,
        top_p=top_p,
        max_tokens=max_tokens,
        stream=True,
        enable_thinking=False,
    )
    with client.stream(
        "POST",
        url,
        json=body,
        timeout=httpx.Timeout(timeout_sec, read=timeout_sec),
    ) as r:
        r.raise_for_status()
        for raw in r.iter_lines():
            if not raw:
                continue
            yield from _iter_sse_deltas(raw)


def _iter_sse_deltas(line: str) -> Iterator[StreamDelta]:
    line = line.strip()
    if not line.startswith("data:"):
        return
    payload = line[5:].strip()
    if payload == "[DONE]":
        return
    try:
        evt = json.loads(payload)
    except json.JSONDecodeError:
        return
    choices = evt.get("choices") or []
    if not choices:
        return
    choice = choices[0]
    delta = choice.get("delta") or {}
    thinking = delta.get("reasoning") or delta.get("reasoning_content")
    content = delta.get("content")
    finish_reason = choice.get("finish_reason")
    if not thinking and not content and not finish_reason:
        return
    yield StreamDelta(
        content=str(content) if content else None,
        thinking=str(thinking) if thinking else None,
        finish_reason=str(finish_reason) if finish_reason else None,
    )
