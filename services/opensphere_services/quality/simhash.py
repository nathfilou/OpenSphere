from __future__ import annotations
import hashlib
import re
from collections import Counter

_TOKEN_RE = re.compile(r"\w+", re.UNICODE)
MASK64 = (1 << 64) - 1


def _tokens(text: str) -> list[str]:
    return [t.lower() for t in _TOKEN_RE.findall(text)]


def _shingles(tokens: list[str], size: int = 3) -> list[str]:
    if len(tokens) < size:
        return [" ".join(tokens)] if tokens else []
    return [" ".join(tokens[i:i + size]) for i in range(len(tokens) - size + 1)]


def simhash(text: str, shingle_size: int = 3) -> int:
    tokens = _tokens(text)
    shingles = _shingles(tokens, shingle_size)
    if not shingles:
        return 0
    weights: Counter[str] = Counter(shingles)
    v = [0] * 64
    for shingle, weight in weights.items():
        h = int.from_bytes(
            hashlib.blake2b(shingle.encode("utf-8"), digest_size=8).digest(),
            "big",
        )
        for i in range(64):
            if h >> i & 1:
                v[i] += weight
            else:
                v[i] -= weight
    out = 0
    for i in range(64):
        if v[i] > 0:
            out |= 1 << i
    return out & MASK64


def hamming(a: int, b: int) -> int:
    return bin((a ^ b) & MASK64).count("1")