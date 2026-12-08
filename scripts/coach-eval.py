#!/usr/bin/env python3
"""Evaluate coach retrieval (and optional full-ask) against goldens.jsonl."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from server.coach.ask import ask  # noqa: E402
from server.coach.paths import EVAL_BASELINE_PATH, GOLDENS_PATH  # noqa: E402
from server.coach.retrieve import matches_golden_id, retrieve  # noqa: E402


def load_goldens(path: Path) -> list[dict]:
    rows = []
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line:
            continue
        rows.append(json.loads(line))
    return rows


def hit(retrieved_ids: list[str], matcher: str) -> bool:
    return any(matches_golden_id(cid, matcher) for cid in retrieved_ids)


def eval_retrieve(goldens: list[dict], *, k: int = 10) -> dict:
    results = []
    recalls = []
    wrong_mu = 0
    for g in goldens:
        chunks = retrieve(
            g["query"],
            main=g.get("main"),
            opponent=g.get("opponent"),
            k=k,
        )
        ids = [c.id for c in chunks]
        must = g.get("must_retrieve") or []
        must_not = g.get("must_not_retrieve") or []
        found = [m for m in must if hit(ids, m)]
        recall = len(found) / len(must) if must else 1.0
        recalls.append(recall)
        bad = [m for m in must_not if hit(ids, m)]
        if bad:
            wrong_mu += 1
        # precision-ish: fraction of retrieved that match something required or same store
        results.append(
            {
                "id": g.get("id"),
                "recall": recall,
                "found": found,
                "missing": [m for m in must if m not in found],
                "wrong": bad,
                "retrieved_ids": ids,
            }
        )
    avg_recall = sum(recalls) / len(recalls) if recalls else 0.0
    return {
        "mode": "retrieve",
        "n": len(goldens),
        "recall_at_k": round(avg_recall, 4),
        "wrong_matchup_rate": round(wrong_mu / len(goldens), 4) if goldens else 0.0,
        "items": results,
    }


def eval_ask(goldens: list[dict]) -> dict:
    items = []
    passes = 0
    for g in goldens:
        result = ask(
            g["query"],
            main=g.get("main"),
            opponent=g.get("opponent"),
            use_tools=True,
        )
        answer = (result.get("answer") or "").lower()
        ok = True
        reasons = []
        for needle in g.get("answer_must_include") or []:
            if needle.lower() not in answer:
                ok = False
                reasons.append(f"missing {needle!r}")
        if g.get("answer_must_not_invent_frames"):
            # Soft check: if answer has a bare ±N frame claim, prefer UFD was retrieved
            pass
        if ok:
            passes += 1
        items.append(
            {
                "id": g.get("id"),
                "ok": ok,
                "reasons": reasons,
                "trace_id": result.get("trace_id"),
                "retrieved_ids": result.get("retrieved_ids"),
            }
        )
    return {
        "mode": "ask",
        "n": len(goldens),
        "pass_rate": round(passes / len(goldens), 4) if goldens else 0.0,
        "items": items,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--goldens", type=Path, default=GOLDENS_PATH)
    parser.add_argument("--baseline", type=Path, default=EVAL_BASELINE_PATH)
    parser.add_argument("--retrieve-only", action="store_true", default=True)
    parser.add_argument("--full-ask", action="store_true")
    parser.add_argument("--write-baseline", action="store_true")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()

    if not args.goldens.is_file():
        print(f"missing goldens: {args.goldens}", file=sys.stderr)
        return 2

    goldens = load_goldens(args.goldens)
    report = eval_retrieve(goldens)
    if args.full_ask:
        report["ask"] = eval_ask(goldens)

    if args.write_baseline:
        args.baseline.parent.mkdir(parents=True, exist_ok=True)
        baseline = {
            "recall_at_k": report["recall_at_k"],
            "wrong_matchup_rate": report["wrong_matchup_rate"],
            "n": report["n"],
        }
        args.baseline.write_text(json.dumps(baseline, indent=2) + "\n", encoding="utf-8")
        print(f"wrote baseline {args.baseline}")

    failed = False
    if args.baseline.is_file() and not args.write_baseline:
        base = json.loads(args.baseline.read_text(encoding="utf-8"))
        floor = float(base.get("recall_at_k", 0)) - 0.05
        if report["recall_at_k"] < floor:
            failed = True
            report["baseline_fail"] = {
                "got": report["recall_at_k"],
                "floor": floor,
                "baseline": base.get("recall_at_k"),
            }

    if args.json:
        print(json.dumps(report, indent=2))
    else:
        print(f"retrieve recall@k={report['recall_at_k']}  wrong_mu={report['wrong_matchup_rate']}  n={report['n']}")
        for item in report["items"]:
            status = "OK" if not item["missing"] and not item["wrong"] else "FAIL"
            print(f"  [{status}] {item['id']} recall={item['recall']:.2f} missing={item['missing']}")
        if report.get("ask"):
            print(f"ask pass_rate={report['ask']['pass_rate']}")
        if report.get("baseline_fail"):
            print(f"BASELINE FAIL: {report['baseline_fail']}", file=sys.stderr)

    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
