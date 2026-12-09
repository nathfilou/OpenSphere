from __future__ import annotations
from dataclasses import dataclass, field

SPAM_KEYWORDS = {
    "casino", "viagra", "cialis", "porn", "xxx", "escort",
    "betting", "loan", "payday", "crypto-pump", "pump-and-dump",
    "replica", "counterfeit", "hack", "crack", "keygen",
}


@dataclass
class QualitySignal:
    verdict: str
    score: float
    reasons: dict = field(default_factory=dict)


def evaluate(
    text: str,
    title: str | None,
    description: str | None,
    link_count: int,
    domain_link_ratio: float,
    duplicate_of: int | None,
) -> QualitySignal:
    reasons: dict = {}
    text = (text or "").strip()
    words = text.split()
    word_count = len(words)
    char_count = len(text)
    reasons["chars"] = char_count
    reasons["words"] = word_count
    reasons["links"] = link_count

    if word_count == 0 and link_count == 0:
        return QualitySignal("spam", 0.0, {**reasons, "reason": "empty"})

    if duplicate_of is not None:
        return QualitySignal(
            "duplicate", 0.0,
            {**reasons, "reason": "near_duplicate", "duplicate_of": duplicate_of},
        )

    if word_count < 20 and link_count < 3:
        return QualitySignal("spam", 0.0, {**reasons, "reason": "tiny_content"})

    link_ratio = link_count / max(word_count, 1)
    reasons["link_ratio"] = round(link_ratio, 3)

    if link_ratio > 0.7 and word_count < 200:
        return QualitySignal("spam", 0.1, {**reasons, "reason": "link_farm"})

    lower = text.lower()
    spam_hits = sum(1 for kw in SPAM_KEYWORDS if kw in lower)
    reasons["spam_hits"] = spam_hits

    if spam_hits >= 3:
        return QualitySignal("spam", 0.0, {**reasons, "reason": "spam_keywords"})

    # score 0..1
    score = 0.5
    score += min(0.3, word_count / 2000)
    if title:
        score += 0.05
    if description:
        score += 0.05
    if link_ratio > 0.3:
        score -= 0.2
    if spam_hits > 0:
        score -= 0.15 * spam_hits
    score = max(0.0, min(1.0, score))
    reasons["score"] = round(score, 3)

    if word_count < 80:
        return QualitySignal("weak", score, {**reasons, "reason": "short_content"})
    if score < 0.35:
        return QualitySignal("weak", score, {**reasons, "reason": "low_score"})
    return QualitySignal("usable", score, {**reasons, "reason": "ok"})