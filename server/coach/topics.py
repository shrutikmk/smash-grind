"""Cluster a notes page into color-coded topics (embeddings + Qwen labels)."""

from __future__ import annotations

import json
import re
from typing import Any

import httpx
import numpy as np

from server.framedata.search import expand_move_query

from .ask import ASK_TIMEOUT_SEC
from .embed import embed_available, embed_texts
from .llm import chat_completion, discover_local_vllm
from .paths import TOPICS_PROMPT_PATH

MAX_PASSAGES = 80
MAX_TOPICS = 8
MAX_PASSAGE_CHARS = 280
MIN_CLUSTER = 2
TFIDF_THRESHOLD = 0.34
EMBED_THRESHOLD = 0.48
_THINK_RE = re.compile(r"<think>[\s\S]*?</think>", re.I)
_TOKEN_RE = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)?")
_STOP = {
    "a", "an", "the", "is", "it", "to", "be", "of", "and", "or", "as", "for",
    "how", "do", "i", "my", "me", "we", "you", "your", "this", "that", "with",
    "from", "in", "on", "at", "if", "not", "so", "just", "his", "her", "he",
    "she", "they", "them", "vs", "very", "too", "can", "when", "then",
}
_DOMAIN = {
    "ledge", "laser", "lasers", "edgeguard", "edgeguarding", "recover", "recovery",
    "oos", "shield", "nair", "fair", "bair", "dair", "uair", "usmash", "dsmash",
    "fsmash", "platform", "juggle", "landing", "punish", "neutral", "spacing",
    "two-frame", "twoframe", "side-b", "up-b", "down-b",
}


def load_topics_prompt() -> str:
    if TOPICS_PROMPT_PATH.is_file():
        return TOPICS_PROMPT_PATH.read_text(encoding="utf-8").strip()
    return (
        "Group Smash Ultimate notes passages into at most 8 film-study topics. "
        "JSON only: {\"topics\":[{\"label\":\"Ledge\",\"passage_ids\":[\"0\"]}]}"
    )


def tokenize(text: str) -> list[str]:
    tokens: list[str] = []
    for raw in _TOKEN_RE.findall((text or "").lower()):
        if raw in _STOP or len(raw) < 2:
            continue
        tokens.append(raw)
        if raw in _DOMAIN:
            tokens.append(raw)
            tokens.append(raw)
        if raw.endswith("s") and len(raw) > 4:
            stem = raw[:-1]
            tokens.append(stem)
            if stem in _DOMAIN:
                tokens.append(stem)
        for extra in expand_move_query(raw)[:4]:
            piece = extra.replace(" ", "-")
            if piece != raw and piece not in _STOP:
                tokens.append(piece)
    return tokens


def tfidf_matrix(texts: list[str]) -> np.ndarray:
    docs = [tokenize(t) for t in texts]
    vocab: dict[str, int] = {}
    for tokens in docs:
        for tok in set(tokens):
            vocab.setdefault(tok, len(vocab))
    if not vocab:
        return np.zeros((len(texts), 1), dtype=np.float32)
    n_docs = max(len(texts), 1)
    df = np.zeros(len(vocab), dtype=np.float32)
    for tokens in docs:
        for tok in set(tokens):
            df[vocab[tok]] += 1
    idf = np.log((1.0 + n_docs) / (1.0 + df)) + 1.0
    mat = np.zeros((len(texts), len(vocab)), dtype=np.float32)
    for i, tokens in enumerate(docs):
        if not tokens:
            continue
        counts: dict[int, int] = {}
        for tok in tokens:
            counts[vocab[tok]] = counts.get(vocab[tok], 0) + 1
        total = float(len(tokens))
        for idx, count in counts.items():
            mat[i, idx] = (count / total) * idf[idx]
        norm = float(np.linalg.norm(mat[i]))
        if norm > 0:
            mat[i] /= norm
    return mat


def unpack_embeddings(texts: list[str]) -> np.ndarray | None:
    if not embed_available():
        return None
    blobs = embed_texts(texts)
    if not blobs or any(b is None or len(b) < 16 for b in blobs):
        return None
    rows = [np.frombuffer(b, dtype=np.float32) for b in blobs if b]
    if len(rows) != len(texts):
        return None
    width = rows[0].size
    if any(row.size != width for row in rows):
        return None
    mat = np.stack(rows)
    norms = np.linalg.norm(mat, axis=1, keepdims=True)
    norms = np.maximum(norms, 1e-8)
    return (mat / norms).astype(np.float32)


def cosine_sim(mat: np.ndarray) -> np.ndarray:
    if mat.size == 0:
        return np.zeros((len(mat), len(mat)), dtype=np.float32)
    sim = mat @ mat.T
    np.fill_diagonal(sim, 1.0)
    return np.clip(sim, 0.0, 1.0)


def cluster_indices(sim: np.ndarray, threshold: float, max_topics: int = MAX_TOPICS) -> list[list[int]]:
    n = int(sim.shape[0])
    parent = list(range(n))

    def find(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    edges: list[tuple[float, int, int]] = []
    for i in range(n):
        for j in range(i + 1, n):
            edges.append((float(sim[i, j]), i, j))
    edges.sort(reverse=True)
    for score, i, j in edges:
        if score < threshold:
            break
        a, b = find(i), find(j)
        if a != b:
            parent[b] = a

    groups: dict[int, list[int]] = {}
    for i in range(n):
        groups.setdefault(find(i), []).append(i)
    clusters = sorted(groups.values(), key=lambda g: (-len(g), g[0]))
    if len(clusters) <= max_topics:
        return clusters

    kept = clusters[:max_topics]
    extra = clusters[max_topics:]
    centroids = [float(np.mean(sim[np.ix_(g, g)])) for g in kept]
    for group in extra:
        best_i = 0
        best = -1.0
        for i, host in enumerate(kept):
            score = float(np.mean(sim[np.ix_(group, host)]))
            if score > best:
                best, best_i = score, i
        if best >= threshold * 0.85:
            kept[best_i].extend(group)
        else:
            smallest = min(range(len(kept)), key=lambda i: (len(kept[i]), centroids[i]))
            kept[smallest].extend(group)
    return [sorted(g) for g in kept]


def top_terms(texts: list[str], k: int = 3) -> str:
    counts: dict[str, int] = {}
    for text in texts:
        for tok in tokenize(text):
            counts[tok] = counts.get(tok, 0) + 1
    ranked = sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))
    labels = [name.replace("-", " ") for name, _ in ranked[:k]]
    return " / ".join(labels) if labels else "Notes"


def extract_topics_json(raw: str) -> list[dict[str, Any]]:
    text = _THINK_RE.sub("", raw or "").strip()
    text = re.sub(r"^```(?:json)?\s*", "", text)
    text = re.sub(r"\s*```$", "", text)
    start = text.find("{")
    end = text.rfind("}")
    if start < 0 or end <= start:
        return []
    try:
        data = json.loads(text[start : end + 1])
    except json.JSONDecodeError:
        return []
    topics = data.get("topics") if isinstance(data, dict) else None
    if not isinstance(topics, list):
        return []
    out: list[dict[str, Any]] = []
    for topic in topics:
        if not isinstance(topic, dict):
            continue
        label = str(topic.get("label") or "").strip()
        ids = topic.get("passage_ids") or topic.get("ids") or []
        if not label or not isinstance(ids, list):
            continue
        cleaned = [str(i) for i in ids if str(i).strip()]
        if not cleaned:
            continue
        out.append({"label": label[:48], "passage_ids": cleaned})
        if len(out) >= MAX_TOPICS:
            break
    return out


def _label_with_llm(
    passages: list[dict[str, str]],
    clusters: list[list[int]],
    *,
    main: str | None,
    opponent: str | None,
) -> list[dict[str, Any]] | None:
    lines = []
    for i, p in enumerate(passages):
        body = (p.get("text") or "").replace("\n", " ").strip()[:MAX_PASSAGE_CHARS]
        lines.append(f"{p.get('id') or i}. {body}")
    proposed = []
    for idx, members in enumerate(clusters):
        ids = [str(passages[i].get("id") or i) for i in members]
        sample = "; ".join((passages[i].get("text") or "")[:80] for i in members[:4])
        proposed.append(f"Cluster {idx}: ids={','.join(ids)} · {sample}")
    matchup = f"Playing as {main or '?'} vs {opponent or '?'}."
    user = (
        f"{matchup}\n\nPassages:\n"
        + "\n".join(lines)
        + "\n\nSimilarity clusters (assist, not final):\n"
        + "\n".join(proposed)
        + "\n\nJSON only.\n/no_think"
    )
    try:
        with httpx.Client() as client:
            endpoint = discover_local_vllm(client)
            result = chat_completion(
                client,
                api_base=endpoint.api_base,
                model=endpoint.model,
                messages=[
                    {"role": "system", "content": load_topics_prompt()},
                    {"role": "user", "content": user},
                ],
                temperature=0.2,
                max_tokens=2048,
                timeout_sec=ASK_TIMEOUT_SEC,
            )
    except Exception:
        return None
    choices = result.get("choices") if isinstance(result, dict) else None
    if not choices:
        return None
    content = ((choices[0] or {}).get("message") or {}).get("content") or ""
    return extract_topics_json(content) or None


def scan_topics(
    passages: list[dict[str, str]],
    *,
    main: str | None = None,
    opponent: str | None = None,
) -> dict[str, Any]:
    trimmed: list[dict[str, str]] = []
    for i, raw in enumerate(passages[:MAX_PASSAGES]):
        text = re.sub(r"\s+", " ", str(raw.get("text") or "")).strip()
        if len(text) < 12:
            continue
        trimmed.append({"id": str(raw.get("id") or i), "text": text})
    if not trimmed:
        return {"topics": [], "backend": "none", "passage_count": 0}

    texts = [p["text"] for p in trimmed]
    embeddings = unpack_embeddings(texts)
    if embeddings is not None:
        mat = embeddings
        threshold = EMBED_THRESHOLD
        backend = "minilm"
    else:
        mat = tfidf_matrix(texts)
        threshold = TFIDF_THRESHOLD
        backend = "tfidf"
    sim = cosine_sim(mat)
    clusters = cluster_indices(sim, threshold)
    clusters = [c for c in clusters if len(c) >= MIN_CLUSTER] or clusters

    labeled = _label_with_llm(trimmed, clusters, main=main, opponent=opponent)
    valid_ids = {p["id"] for p in trimmed}
    topics: list[dict[str, Any]] = []
    if labeled:
        for topic in labeled:
            ids = [pid for pid in topic["passage_ids"] if pid in valid_ids]
            if len(ids) < 1:
                continue
            topics.append({"id": str(len(topics)), "label": topic["label"], "passage_ids": ids})
            if len(topics) >= MAX_TOPICS:
                break

    if not topics:
        for members in clusters:
            if len(members) < MIN_CLUSTER:
                continue
            ids = [trimmed[i]["id"] for i in members]
            topics.append(
                {
                    "id": str(len(topics)),
                    "label": top_terms([trimmed[i]["text"] for i in members]),
                    "passage_ids": ids,
                }
            )
            if len(topics) >= MAX_TOPICS:
                break

    return {
        "topics": topics,
        "backend": backend,
        "passage_count": len(trimmed),
        "cluster_count": len(clusters),
    }
