import logging
import math
import re
from datetime import datetime, timezone
from pydantic import BaseModel, Field
from typing import Callable 

from app.schemas.memory import MemoryItem
from app.storage.memory_store import MemoryStore
from app.providers.embeddings import EmbeddingProvider, reciprocal_rank_fusion, cosine_similarity

logger = logging.getLogger(__name__)


def bm25_idf_term(
        N: int,
        n_q: int
) -> float:
    """Returns BM25 IDF term for a single query term in a document"""
    idf = math.log(1 + ((N-n_q+0.5)/(n_q+0.5)))
    return idf

def bm25_tf_term(
      k1: float,
      b: float,
      f_qd: float,
      doc_len: int,
      avgdl: float  
) -> float:
    """Returns BM25 TF term for a single query term in a document"""
    tf = (f_qd*(k1+1)) / (f_qd + k1*(1-b+ b*(doc_len/avgdl)))
    return tf

def _normalize(text: str) -> str:
    cleaned = re.sub(r"[^\w\s]", "", text.lower())
    return " ".join(cleaned.split())

def _frequency_map(
        query_tokens: list[str],
        docs_tokens: list[list[str]],
) -> dict[str, list[tuple[int,int]]]:
    mapped = {}
    for query in query_tokens:
        query = _normalize(query)
        values = []
        for i in range(len(docs_tokens)):
            f_qd = 0
            for token in docs_tokens[i]:
                token = _normalize(token)
                if token == query:
                    f_qd +=1
            if f_qd > 0:
                values.append((i,f_qd))
        mapped[query] = values
    return mapped
            
class RetrievalResult(BaseModel):
    items: list[MemoryItem] = Field(default_factory=list)
    scores: dict[str, float] = Field(default_factory=dict)

class RetrievalService:
    def __init__(
        self,
        store: MemoryStore,
        k1: float = 1.5,
        b: float = 0.75,
        tokenizer: Callable[[str], list[str]] | None = None,
        embeddings_model: EmbeddingProvider | None = None,
    ) -> None:
        self._store = store
        self._k1 = k1
        self._b = b
        self._tokenizer= tokenizer
        self._embeddings_model = embeddings_model

    def _tokenize(self, text: str) -> list[str]:
        if self._tokenizer is not None:
            return self._tokenizer(text)
        else:
            tokens = re.split(r"[^a-zA-Z0-9]+", text.lower())
            return [token for token in tokens if token]

    def _filter_eligible(self, now: datetime) -> list[MemoryItem]:
        memories = self._store.list_all()
        eligible = [
            memory for memory in memories if memory.status == "active" and memory.shareable == True and memory.valid_from <= now and (memory.valid_until is None or memory.valid_until > now)
        ]
        return eligible

    def _bm25_scores(
        self, query_tokens: list[str], docs_tokens: list[list[str]]
    ) -> list[float]:
        if not docs_tokens or not query_tokens:
            return [0.0]*len(docs_tokens)
        avgdl = 0
        for doc in docs_tokens:
            avgdl += len(doc)
        avgdl = avgdl/len(docs_tokens)
        if avgdl == 0:
            return [0.0]*len(docs_tokens)
        N = len(docs_tokens)
        scores = [0.0]*N
        mapped = _frequency_map(query_tokens, docs_tokens)
        for query in query_tokens:
            n_q = len(mapped[_normalize(query)])
            for doc in mapped[_normalize(query)]:
                score = bm25_idf_term(N, n_q)* bm25_tf_term(k1=self._k1, b= self._b, f_qd=doc[1], doc_len = len(docs_tokens[doc[0]]), avgdl = avgdl)
                scores[doc[0]] += score
        return scores

    def retrieve(
        self,
        query: str,
        top_k: int = 10,
        now: datetime | None = None,
        touch_access: bool = True,
    ) -> RetrievalResult:
        current_time = now or datetime.now(timezone.utc)
        eligible = self._filter_eligible(current_time)
        if not eligible:
            return RetrievalResult()
        query_tokens = self._tokenize(query)
        docs_tokens = [
            self._tokenize(f"{m.subject_key} {m.category} {m.content}") for m in eligible
        ]
        scores = self._bm25_scores(query_tokens, docs_tokens)
        max_score = max(scores)
        if max_score > 0:
            scores = [score/max_score for score in scores]

        if self._embeddings_model is not None:
            doc_texts = [f"{m.subject_key} {m.category} {m.content}" for m in eligible]
            text = [query, *doc_texts]
            try:
                embeddings = self._embeddings_model.embed(text)
                query_embd = embeddings[0]
                docs_embds = embeddings[1:]
                cosine_sim = [0.0]*len(docs_embds)
                for i,doc in enumerate(docs_embds): #vectorize later
                    cosine_sim[i] = cosine_similarity(query_embd,doc)

                ranked_cosine_sim = sorted(range(len(cosine_sim)), key = lambda i: cosine_sim[i], reverse=True)
                ranked_cosine_ids = [eligible[i].id for i in ranked_cosine_sim if cosine_sim[i]>0.0]
                ranked_bm25 = sorted(range(len(scores)), key = lambda i: scores[i], reverse = True)
                ranked_bm25_ids = [eligible[i].id for i in ranked_bm25 if scores[i]>0.0]
                rrf_scores = reciprocal_rank_fusion(ranked_lists=[ranked_cosine_ids,ranked_bm25_ids])
                max_rrf = max(rrf_scores.values(), default=0.0)
                if max_rrf>0:
                    scores = [rrf_scores.get(m.id, 0.0)/max_rrf for m in eligible]
            except Exception as exc:
                logger.warning("Embedding retrieval failed; falling back to BM25: %s", exc)

        for i, m  in enumerate(eligible):
            age_days = (current_time - m.last_accessed_at).total_seconds() / 86400.0
            recency_score = 1.0 / (1.0 + max(0.0, age_days) / 30.0)
            reinforcement_boost = min(1.0, math.log1p(m.reinforcement_count) / 3.0)
            scope_boost = 0.25 if m.scope == "short_term" else 0.0
            scores[i] = 0.6 * scores[i] + 0.2 * recency_score + 0.2 * reinforcement_boost + scope_boost
        ranked = sorted(
            zip(eligible,scores),
            key = lambda x: x[1],
            reverse = True
        )[:top_k]
        eligible = [memory for memory,_ in ranked]
        if touch_access:
            for memory in eligible:
                self._store.upsert(memory.model_copy(update={"last_accessed_at": current_time}))
                memory.last_accessed_at = current_time
        return RetrievalResult(
            items = eligible,
            scores = {m.id: score for m,score in ranked}
        )
        

