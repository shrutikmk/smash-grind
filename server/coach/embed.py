"""Optional local sentence embeddings (MiniLM via ONNX or sentence-transformers). Never Qwen."""

from __future__ import annotations

import hashlib
import struct
from functools import lru_cache
from pathlib import Path

from .paths import EMBED_MODEL_DIR

EMBED_DIM = 384


def embed_available() -> bool:
    return _load_backend() is not None


def embed_status() -> dict:
    backend = _load_backend()
    return {
        "ok": backend is not None,
        "model_dir": str(EMBED_MODEL_DIR),
        "backend": backend[0] if backend else None,
        "hint": None
        if backend
        else (
            f"Optional: place MiniLM under {EMBED_MODEL_DIR} "
            "(sentence-transformers or ONNX) for hybrid retrieval. FTS still works."
        ),
    }


@lru_cache(maxsize=1)
def _load_backend() -> tuple[str, object] | None:
    path = EMBED_MODEL_DIR
    if not path.exists():
        return None
    # Prefer sentence-transformers if installed and model looks like one.
    try:
        from sentence_transformers import SentenceTransformer  # type: ignore

        model = SentenceTransformer(str(path))
        return ("sentence-transformers", model)
    except Exception:
        pass
    onnx = path / "model.onnx"
    if onnx.is_file():
        try:
            import onnxruntime as ort  # type: ignore

            sess = ort.InferenceSession(str(onnx), providers=["CPUExecutionProvider"])
            return ("onnx", sess)
        except Exception:
            pass
    return None


def embed_texts(texts: list[str]) -> list[bytes | None]:
    if not texts:
        return []
    backend = _load_backend()
    if backend is None:
        return [None] * len(texts)
    kind, model = backend
    if kind == "sentence-transformers":
        vectors = model.encode(texts, normalize_embeddings=True, show_progress_bar=False)
        return [_pack_f32(v) for v in vectors]
    # ONNX path is best-effort; fall back to None if we cannot tokenize simply.
    return [None] * len(texts)


def embed_one(text: str) -> bytes | None:
    return embed_texts([text])[0]


def cosine_blob(a: bytes | None, b: bytes | None) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    n = len(a) // 4
    if n == 0:
        return 0.0
    va = struct.unpack(f"<{n}f", a)
    vb = struct.unpack(f"<{n}f", b)
    return float(sum(x * y for x, y in zip(va, vb)))


def _pack_f32(vec) -> bytes:
    vals = [float(x) for x in vec]
    return struct.pack(f"<{len(vals)}f", *vals)


def stable_hash(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8")).hexdigest()[:12]
