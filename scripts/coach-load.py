#!/usr/bin/env python3
"""Load-test coach retrieve and/or ask endpoints."""

from __future__ import annotations

import argparse
import json
import statistics
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

import httpx

DEFAULT_QUERIES = [
    "How do I punish Falco nair as Terry?",
    "What do I do if I don't have bounce vs Ice Climbers?",
    "Why is fair OOS bad vs Falco?",
    "Jab into ftilt vs Peach — what's the gap?",
    "What's Falco up tilt on shield?",
]


def one_retrieve(base: str, query: str, main: str | None, opponent: str | None) -> dict:
    t0 = time.perf_counter()
    r = httpx.post(
        f"{base}/api/coach/retrieve",
        json={"query": query, "main": main, "opponent": opponent},
        timeout=30.0,
    )
    ms = (time.perf_counter() - t0) * 1000
    return {"ok": r.status_code == 200, "status": r.status_code, "ms": ms, "kind": "retrieve"}


def one_ask(base: str, query: str, main: str | None, opponent: str | None) -> dict:
    t0 = time.perf_counter()
    r = httpx.post(
        f"{base}/api/coach/ask",
        json={"query": query, "main": main, "opponent": opponent, "use_tools": False},
        timeout=120.0,
    )
    ms = (time.perf_counter() - t0) * 1000
    return {
        "ok": r.status_code in (200, 429),
        "status": r.status_code,
        "ms": ms,
        "kind": "ask",
        "queued": r.status_code == 429,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", default="http://127.0.0.1:5195")
    parser.add_argument("--n", type=int, default=20)
    parser.add_argument("--concurrency", type=int, default=4)
    parser.add_argument("--mode", choices=("retrieve", "ask", "both"), default="both")
    parser.add_argument("--main", default="terry")
    parser.add_argument("--opponent", default="falco")
    args = parser.parse_args()

    jobs = []
    for i in range(args.n):
        q = DEFAULT_QUERIES[i % len(DEFAULT_QUERIES)]
        if args.mode in ("retrieve", "both"):
            jobs.append(("retrieve", q))
        if args.mode in ("ask", "both"):
            jobs.append(("ask", q))

    results = []
    with ThreadPoolExecutor(max_workers=args.concurrency) as pool:
        futs = []
        for kind, q in jobs:
            if kind == "retrieve":
                futs.append(pool.submit(one_retrieve, args.base, q, args.main, args.opponent))
            else:
                futs.append(pool.submit(one_ask, args.base, q, args.main, args.opponent))
        for fut in as_completed(futs):
            results.append(fut.result())

    by_kind: dict[str, list] = {}
    for r in results:
        by_kind.setdefault(r["kind"], []).append(r)

    print(f"base={args.base} n_jobs={len(results)} concurrency={args.concurrency}")
    for kind, rows in by_kind.items():
        ms = [x["ms"] for x in rows]
        ok = sum(1 for x in rows if x["ok"])
        queued = sum(1 for x in rows if x.get("queued"))
        print(
            f"  {kind}: ok={ok}/{len(rows)} queued_429={queued} "
            f"p50={statistics.median(ms):.0f}ms max={max(ms):.0f}ms"
        )
    return 0 if all(r["ok"] for r in results) else 1


if __name__ == "__main__":
    raise SystemExit(main())
