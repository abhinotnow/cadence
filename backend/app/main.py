import os
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware

load_dotenv()

from app.adapters.token_counter import make_token_counter
from app.adapters.tokenizer import bm25_tokenizer
from app.providers.base import LLMProvider
from app.providers.openai_compat import OpenAICompatibleProvider
import math
import time
from datetime import datetime, timezone

from app.eval.scenarios import NOW as EVAL_NOW, build_base_snapshot, build_vault
from app.providers.embeddings import cosine_similarity, reciprocal_rank_fusion
from app.schemas.chat import ChatRequest, ChatResponse
from app.schemas.inspect import (
    ActionsInspectResponse,
    InspectRequest,
    LifecycleInspectResponse,
    PrivacyInspectResponse,
    RetrievalInspectResponse,
    RetrievalRankedItem,
)
from app.schemas.memory import MemoryProvenance
from app.services.action_service import ActionService
from app.services.context_builder import ContextBuilder
from app.services.memory_service import MemoryService
from app.services.retrieval_service import RetrievalService
from app.services.reflection_service import ReflectionService
from app.services.orchestrator import WorkflowOrchestrator
from app.services.rate_limiter import RateLimiter
from app.storage.memory_store import InMemoryStore
from app.adapters.embeddings_local import FastEmbedProvider
from app.adapters.ner_detector import PresidioNERDetector
from app.services.privacy_gate import PrivacyGate

def get_origins() -> list[str]:
    origins = os.getenv("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173")
    return [o.strip() for o in origins.split(",") if o.strip()]

app = FastAPI(title="Cadence Tempo API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins = get_origins(),
    allow_methods= ["GET", "POST"],
    allow_headers = ["*"]
)

def get_llm_provider() -> LLMProvider:
    key = os.getenv("GROQ_API_KEY") or os.getenv("TEMPO_LLM_API_KEY")
    if not key:
        raise HTTPException(status_code=503, detail="API key not configured")
    return OpenAICompatibleProvider(
        api_key=key,
        model=os.getenv("TEMPO_LLM_MODEL") or "openai/gpt-oss-120b",
        base_url=os.getenv("TEMPO_LLM_BASE_URL") or "https://api.groq.com/openai/v1",
    )


_TOKEN_COUNTER = make_token_counter()
_EMBEDDING_PROVIDER = FastEmbedProvider()
_PRIVACY_GATE = PrivacyGate(ner_detector=PresidioNERDetector())
_CHAT_LIMITER = RateLimiter(
    per_minute_limit=int(os.getenv("CHAT_RATE_LIMIT_PER_MIN", "20")),
    daily_global_cap=int(os.getenv("CHAT_DAILY_CAP", "200")),
)
_INSPECT_LIMITER = RateLimiter(
    per_minute_limit=int(os.getenv("INSPECT_RATE_LIMIT_PER_MIN", "30")),
    daily_global_cap=int(os.getenv("INSPECT_DAILY_CAP", "2000")),
)


def _client_ip(http_request: Request) -> str:
    cf_ip = http_request.headers.get("cf-connecting-ip", "").strip()
    if cf_ip:
        return cf_ip
    forwarded = [part.strip() for part in http_request.headers.get("x-forwarded-for", "").split(",") if part.strip()]
    if forwarded:
        # Use rightmost proxy-appended IP to resist leftmost header spoofing
        return forwarded[-1]
    return http_request.client.host if http_request.client else "unknown"


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/chat", response_model=ChatResponse)
def chat(
    request: ChatRequest,
    http_request: Request,
    llm_provider: LLMProvider = Depends(get_llm_provider),
) -> ChatResponse:
    client_ip = _client_ip(http_request)
    allowed, retry_after, reason = _CHAT_LIMITER.check_and_record(client_ip)
    if not allowed:
        raise HTTPException(
            status_code=429,
            detail=reason,
            headers={"Retry-After": str(retry_after)},
        )
    memory_store = InMemoryStore(request.memories)
    memory_service = MemoryService(memory_store)
    context_builder = ContextBuilder(token_counter=_TOKEN_COUNTER, privacy_gate=_PRIVACY_GATE,)
    action_service = ActionService()
    workflow_orchestrator = WorkflowOrchestrator(
        store = memory_store,
        memory_service = memory_service,
        context_builder = context_builder,
        action_service = action_service,
        llm_provider = llm_provider,
        retrieval_service = RetrievalService(
            memory_store,
            tokenizer=bm25_tokenizer,
            embeddings_model= _EMBEDDING_PROVIDER,
        ),
        reflection_service = ReflectionService(),
    )
    return workflow_orchestrator.run_turn(request)


@app.post("/debug/inspect")
def inspect(request: InspectRequest, http_request: Request):
    client_ip = _client_ip(http_request)
    allowed, retry_after, reason = _INSPECT_LIMITER.check_and_record(client_ip)
    if not allowed:
        raise HTTPException(
            status_code=429,
            detail=reason,
            headers={"Retry-After": str(retry_after)},
        )
    if request.mode == "privacy":
        # Measure regex layer separately from Presidio NER layer for transparent Lab display
        regex_only_gate = PrivacyGate(ner_detector=None)
        regex_report = regex_only_gate.redact_structured_pii(request.text)
        full_report = _PRIVACY_GATE.redact_structured_pii(request.text)
        ner_counts: dict[str, int] = {}
        for label, count in full_report.redacted_counts.items():
            diff = count - regex_report.redacted_counts.get(label, 0)
            if diff > 0:
                ner_counts[label] = diff
        framed = _PRIVACY_GATE.frame_untrusted(full_report.sanitized_text, tag="user_data")
        return PrivacyInspectResponse(
            original_text=request.text,
            sanitized_text=full_report.sanitized_text,
            framed_text=framed,
            regex_counts=regex_report.redacted_counts,
            ner_counts=ner_counts,
            total_counts=full_report.redacted_counts,
        )

    if request.mode == "retrieval":
        raw_vault = request.memories if request.memories is not None else build_vault()
        now = EVAL_NOW if request.memories is None else datetime.now(timezone.utc)
        store = InMemoryStore([m.model_copy(deep=True) for m in raw_vault])
        MemoryService(store).expire_stale(now=now)
        helper = RetrievalService(store, tokenizer=bm25_tokenizer, embeddings_model=None)
        eligible = helper._filter_eligible(now)
        if not eligible:
            return RetrievalInspectResponse(
                query=request.query,
                vault_size=len(raw_vault),
                eligible_count=0,
                filtered_out_count=len(raw_vault),
                bm25_latency_ms=0.0,
                hybrid_latency_ms=0.0,
                items=[],
            )

        t0 = time.perf_counter()
        q_toks = helper._tokenize(request.query)
        docs_text = [f"{m.subject_key} {m.category} {m.content}" for m in eligible]
        d_toks = [helper._tokenize(txt) for txt in docs_text]
        bm25_raw = helper._bm25_scores(q_toks, d_toks)
        max_b = max(bm25_raw, default=0.0)
        bm25_norm = [s / max_b if max_b > 0 else 0.0 for s in bm25_raw]
        bm25_ms = (time.perf_counter() - t0) * 1000.0

        t1 = time.perf_counter()
        embeddings = _EMBEDDING_PROVIDER.embed([request.query, *docs_text])
        q_vec = embeddings[0]
        dense_raw = [cosine_similarity(q_vec, d_vec) for d_vec in embeddings[1:]]

        bm25_order = sorted(range(len(eligible)), key=lambda i: bm25_norm[i], reverse=True)
        dense_order = sorted(range(len(eligible)), key=lambda i: dense_raw[i], reverse=True)
        bm25_rank_map = {eligible[i].id: rank for rank, i in enumerate(bm25_order, start=1) if bm25_norm[i] > 0}
        dense_rank_map = {eligible[i].id: rank for rank, i in enumerate(dense_order, start=1) if dense_raw[i] > 0}

        rrf_map = reciprocal_rank_fusion([
            [eligible[i].id for i in dense_order if dense_raw[i] > 0],
            [eligible[i].id for i in bm25_order if bm25_norm[i] > 0],
        ])
        max_rrf = max(rrf_map.values(), default=0.0)
        rrf_order = sorted(eligible, key=lambda m: rrf_map.get(m.id, 0.0), reverse=True)
        rrf_rank_map = {m.id: rank for rank, m in enumerate(rrf_order, start=1) if rrf_map.get(m.id, 0.0) > 0}

        final_scores: list[float] = []
        for m in eligible:
            rrf_norm = rrf_map.get(m.id, 0.0) / max_rrf if max_rrf > 0 else 0.0
            age_days = (now - m.last_accessed_at).total_seconds() / 86400.0
            recency = 1.0 / (1.0 + max(0.0, age_days) / 30.0)
            reinforcement = min(1.0, math.log1p(m.reinforcement_count) / 3.0)
            scope_boost = 0.25 if m.scope == "short_term" else 0.0
            final_scores.append(0.6 * rrf_norm + 0.2 * recency + 0.2 * reinforcement + scope_boost)
        hybrid_ms = bm25_ms + (time.perf_counter() - t1) * 1000.0

        ranked_indices = sorted(range(len(eligible)), key=lambda i: final_scores[i], reverse=True)[: request.top_k]
        items = [
            RetrievalRankedItem(
                id=eligible[i].id,
                subject_key=eligible[i].subject_key,
                category=eligible[i].category,
                content=eligible[i].content,
                scope=eligible[i].scope,
                bm25_score=round(bm25_norm[i], 3),
                bm25_rank=bm25_rank_map.get(eligible[i].id),
                dense_score=round(dense_raw[i], 3),
                dense_rank=dense_rank_map.get(eligible[i].id),
                rrf_score=round(rrf_map.get(eligible[i].id, 0.0), 4),
                rrf_rank=rrf_rank_map.get(eligible[i].id),
                final_score=round(final_scores[i], 3),
                final_rank=rank,
            )
            for rank, i in enumerate(ranked_indices, start=1)
        ]
        return RetrievalInspectResponse(
            query=request.query,
            vault_size=len(raw_vault),
            eligible_count=len(eligible),
            filtered_out_count=len(raw_vault) - len(eligible),
            bm25_latency_ms=round(bm25_ms, 2),
            hybrid_latency_ms=round(hybrid_ms, 2),
            items=items,
        )

    if request.mode == "actions":
        snapshot = request.snapshot or build_base_snapshot()
        results = ActionService().validate_batch(request.actions, snapshot)
        return ActionsInspectResponse(results=results)

    # mode == "lifecycle"
    now = request.now or datetime.now(timezone.utc)
    before = [m.model_copy(deep=True) for m in request.existing]
    store = InMemoryStore([m.model_copy(deep=True) for m in request.existing])
    svc = MemoryService(store)
    expired = svc.expire_stale(now=now)
    mutated = (
        svc.ingest_candidates(
            request.candidates,
            provenance=MemoryProvenance(source="chat", turn_id="lab"),
            now=now,
        )
        if request.candidates
        else []
    )
    return LifecycleInspectResponse(
        before=before,
        after=store.list_all(),
        expired_ids=[m.id for m in expired],
        mutated_ids=[m.id for m in mutated],
    )