"""Pure-Python information-retrieval and latency metrics for Cadence Tempo evals.

Formulas follow standard IR evaluation conventions (BEIR, LongMemEval, LoCoMo):
- Hit@k: 1 if any relevant item appears in ranked[:k], else 0.
- Recall@k: |relevant ∩ ranked[:k]| / |relevant|.
- MRR (Mean Reciprocal Rank): 1 / rank of the first relevant item (0 if absent).
- NDCG@k (Normalized Discounted Cumulative Gain): DCG@k / IDCG@k with binary relevance.
- percentile: linear-interpolated percentile (p50, p95) for latency in milliseconds.
"""

import math


def hit_at_k(ranked_ids: list[str], expected_ids: set[str], k: int = 1) -> float:
    if not expected_ids:
        return 0.0
    return 1.0 if any(mid in expected_ids for mid in ranked_ids[:k]) else 0.0


def recall_at_k(ranked_ids: list[str], expected_ids: set[str], k: int = 5) -> float:
    if not expected_ids:
        return 0.0
    hits = sum(1 for mid in ranked_ids[:k] if mid in expected_ids)
    return hits / len(expected_ids)


def mrr(ranked_ids: list[str], expected_ids: set[str], k: int = 5) -> float:
    if not expected_ids:
        return 0.0
    for rank, mid in enumerate(ranked_ids[:k], start=1):
        if mid in expected_ids:
            return 1.0 / rank
    return 0.0


def ndcg_at_k(ranked_ids: list[str], expected_ids: set[str], k: int = 5) -> float:
    if not expected_ids:
        return 0.0
    dcg = 0.0
    for rank, mid in enumerate(ranked_ids[:k], start=1):
        if mid in expected_ids:
            dcg += 1.0 / math.log2(rank + 1)

    ideal_hits = min(len(expected_ids), k)
    idcg = sum(1.0 / math.log2(rank + 1) for rank in range(1, ideal_hits + 1))
    return dcg / idcg if idcg > 0.0 else 0.0


def percentile(values: list[float], p: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    idx = (len(ordered) - 1) * (p / 100.0)
    lo = math.floor(idx)
    hi = math.ceil(idx)
    if lo == hi:
        return ordered[lo]
    frac = idx - lo
    return ordered[lo] + frac * (ordered[hi] - ordered[lo])
