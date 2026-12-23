from datetime import datetime, timezone

from app.providers.embeddings import cosine_similarity, reciprocal_rank_fusion
from app.schemas.memory import MemoryItem, MemoryProvenance
from app.services.retrieval_service import RetrievalService
from app.storage.memory_store import InMemoryStore


class _ConceptEmbedder:
    """Deterministic fake embedder mapping fitness/sleep synonyms onto 2 axes: [cardio, sleep]."""

    def embed(self, texts: list[str]) -> list[list[float]]:
        vectors: list[list[float]] = []
        for t in texts:
            low = t.lower()
            cardio = 1.0 if any(w in low for w in ("cardio", "jog", "run", "running")) else 0.0
            sleep = 1.0 if any(w in low for w in ("sleep", "bed", "bedtime", "rest")) else 0.0
            vectors.append([cardio, sleep])
        return vectors


def _mem(subject_key: str, content: str) -> MemoryItem:
    t0 = datetime(2026, 12, 10, 10, 0, tzinfo=timezone.utc)
    return MemoryItem(
        category="preference",
        subject_key=subject_key,
        content=content,
        provenance=MemoryProvenance(source="chat", turn_id="t1"),
        confidence=0.9,
        scope="global",
        created_at=t0,
        valid_from=t0,
        last_accessed_at=t0,
    )


def test_cosine_similarity_edge_cases():
    assert cosine_similarity([1.0, 0.0], [1.0, 0.0]) == 1.0
    assert cosine_similarity([1.0, 0.0], [0.0, 1.0]) == 0.0
    assert cosine_similarity([], []) == 0.0
    assert cosine_similarity([1.0], [1.0, 2.0]) == 0.0
    assert cosine_similarity([0.0, 0.0], [1.0, 2.0]) == 0.0


def test_reciprocal_rank_fusion_orders_shared_top_hit_first():
    scores = reciprocal_rank_fusion(
        [["a", "b", "c"], ["b", "a", "d"]],
        k=60,
    )
    assert scores["a"] == scores["b"]
    assert scores["a"] > scores["c"]
    assert scores["b"] > scores["d"]


def test_hybrid_rrf_retrieves_synonym_match():
    now = datetime(2026, 12, 23, 10, 0, tzinfo=timezone.utc)
    # Zero keyword overlap with query "cardio": BM25 alone misses it,
    # Hybrid RRF (BM25 + _ConceptEmbedder) surfaces "jogging" first!
    jogging = _mem("morning_jog", "Likes jogging in the park")
    bedtime = _mem("sleep_routine", "Goes to bed at 10pm")

    store = InMemoryStore([bedtime, jogging])
    svc = RetrievalService(store, embeddings_model=_ConceptEmbedder())

    res = svc.retrieve("Should I do cardio today?", top_k=2, now=now, touch_access=False)
    assert res.items[0].subject_key == "morning_jog"
    assert res.scores[jogging.id] > res.scores[bedtime.id]
