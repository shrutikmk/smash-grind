"""Cluster Smash Ultimate notes passages; fallback labels when Qwen is offline."""

from __future__ import annotations

import numpy as np

from server.coach.topics import (
    cluster_indices,
    cosine_sim,
    extract_topics_json,
    tfidf_matrix,
    tokenize,
    top_terms,
)


def test_tokenize_expands_nair():
    tokens = tokenize("Falling nair is minus on shield")
    assert "nair" in tokens
    assert "neutral-air" in tokens or "neutral" in tokens


def test_tfidf_clusters_ledge_vs_laser():
    texts = [
        "Look for the DJ when you are edgeguarding at ledge",
        "Be ready to two-frame side b at ledge with dtilt",
        "Ignore lasers and do not jump when you get hit by one",
        "Laser respect is the most broken habit to unlearn vs Falco",
        "Ledge trap drop down jump upair reversal",
        "Training yourself not to jump on laser is huge in this MU",
    ]
    sim = cosine_sim(tfidf_matrix(texts))
    clusters = cluster_indices(sim, threshold=0.28, max_topics=4)
    assert len(clusters) >= 2
    ledge = next(g for g in clusters if 0 in g)
    laser = next(g for g in clusters if 3 in g)
    assert 1 in ledge or 4 in ledge
    assert 5 in laser
    assert set(ledge) != set(laser)


def test_extract_topics_json_strips_fences():
    raw = """<think>plan</think>
```json
{"topics":[{"label":"Ledge / edgeguard","passage_ids":["0","4"]},{"label":"Lasers","passage_ids":[2,5]}]}
```
"""
    topics = extract_topics_json(raw)
    assert topics[0]["label"] == "Ledge / edgeguard"
    assert topics[0]["passage_ids"] == ["0", "4"]
    assert topics[1]["passage_ids"] == ["2", "5"]


def test_top_terms_prefers_repeated_moves():
    label = top_terms(["nair on shield is minus", "falling nair gets usmashed", "nair bair fair"])
    assert "nair" in label.lower()


def test_cosine_self_is_one():
    mat = tfidf_matrix(["laser laser laser", "ledge ledge"])
    sim = cosine_sim(mat)
    assert sim.shape == (2, 2)
    assert float(sim[0, 0]) == 1.0
    assert float(np.min(sim)) >= 0.0
