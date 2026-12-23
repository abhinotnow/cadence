"""Comprehensive 4-table evaluation suite for Cadence Tempo.

Offline (reproducible, deterministic, zero LLM cost):
    uv --directory backend run python -m app.eval.run_benchmark

Include live Groq LLM evaluation (requires GROQ_API_KEY in environment):
    uv --directory backend run python -m app.eval.run_benchmark --live
"""

import argparse
import json
import os
import re
import time
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable
from dotenv import load_dotenv

load_dotenv()

from app.adapters.embeddings_local import FastEmbedProvider
from app.adapters.ner_detector import PresidioNERDetector
from app.adapters.token_counter import make_token_counter
from app.adapters.tokenizer import bm25_tokenizer
from app.eval.metrics import hit_at_k, mrr, ndcg_at_k, percentile, recall_at_k
from app.eval.scenarios import (
    NOW,
    QueryBucket,
    RetrievalQueryCase,
    build_action_cases,
    build_base_snapshot,
    build_live_cases,
    build_memory_cases,
    build_privacy_cases,
    build_retrieval_queries,
    build_vault,
)
from app.providers.embeddings import cosine_similarity, reciprocal_rank_fusion
from app.providers.openai_compat import OpenAICompatibleProvider
from app.schemas.chat import ChatRequest
from app.schemas.memory import MemoryItem, MemoryProvenance
from app.services.action_service import ActionService
from app.services.context_builder import ContextBuilder
from app.services.memory_service import MemoryService
from app.services.orchestrator import WorkflowOrchestrator
from app.services.privacy_gate import PrivacyGate
from app.services.retrieval_service import RetrievalService
from app.storage.memory_store import InMemoryStore

TOP_K = 5


def _format_mem_tokens(memories: list[MemoryItem], token_counter: Callable[[str], int]) -> int:
    if not memories:
        return 0
    text = "\n".join(f"- [{m.subject_key}] ({m.category}): {m.content}" for m in memories)
    return token_counter(text)


def _simple_keyword_retrieve(query: str, memories: list[MemoryItem], top_k: int) -> list[MemoryItem]:
    q_words = set(re.findall(r"[a-z0-9]+", query.lower()))
    scored = []
    for m in memories:
        d_words = set(re.findall(r"[a-z0-9]+", f"{m.subject_key} {m.category} {m.content}".lower()))
        scored.append((len(q_words & d_words), m))
    scored.sort(key=lambda pair: pair[0], reverse=True)
    return [m for _, m in scored[:top_k]]


def _run_retrieval_mode(
    queries: list[RetrievalQueryCase],
    vault: list[MemoryItem],
    token_counter: Callable[[str], int],
    *,
    mode: str,
    embedding_provider: FastEmbedProvider | None = None,
) -> tuple[dict[str, float], dict[QueryBucket, dict[str, float]]]:
    hit1_list: list[float] = []
    r3_list: list[float] = []
    r5_list: list[float] = []
    mrr_list: list[float] = []
    ndcg5_list: list[float] = []
    mem_tokens_list: list[int] = []
    latencies_ms: list[float] = []
    stale_leaks = 0
    stale_queries = 0
    private_leaks = 0

    by_bucket: dict[QueryBucket, dict[str, list[float]]] = defaultdict(lambda: defaultdict(list))

    # Build fresh store with expired items marked once if temporal filter is active
    use_memcon = mode not in ("A", "B", "C", "no_memcon")
    if use_memcon:
        base_vault = [m.model_copy(deep=True) for m in vault]
        temp_store = InMemoryStore(base_vault)
        MemoryService(temp_store).expire_stale(now=NOW)
        working_vault = temp_store.list_all()
    else:
        working_vault = [m.model_copy(deep=True) for m in vault]

    store = InMemoryStore(working_vault)

    # Pre-configure retriever for modes that use RetrievalService
    retriever: RetrievalService | None = None
    if mode in ("D", "no_embed"):
        retriever = RetrievalService(store, tokenizer=bm25_tokenizer, embeddings_model=None)
    elif mode == "no_stem":
        retriever = RetrievalService(store, tokenizer=None, embeddings_model=embedding_provider)
    elif mode in ("E", "full"):
        retriever = RetrievalService(store, tokenizer=bm25_tokenizer, embeddings_model=embedding_provider)

    for qc in queries:
        t0 = time.perf_counter()
        if mode == "A":
            retrieved: list[MemoryItem] = []
        elif mode == "B":
            retrieved = store.list_all()
        elif mode == "C":
            retrieved = _simple_keyword_retrieve(qc.query, store.list_all(), TOP_K)
        elif mode == "no_memcon":
            # Disable MemCon/temporal filtering to measure stale/private leakage honestly
            eligible = store.list_all()
            docs = [f"{m.subject_key} {m.category} {m.content}" for m in eligible]
            bm25_helper = RetrievalService(store, tokenizer=bm25_tokenizer, embeddings_model=None)
            q_toks = bm25_helper._tokenize(qc.query)
            d_toks = [bm25_helper._tokenize(d) for d in docs]
            bm25_scores = bm25_helper._bm25_scores(q_toks, d_toks)
            max_b = max(bm25_scores, default=0.0)
            if max_b > 0:
                bm25_scores = [s / max_b for s in bm25_scores]
            if embedding_provider is not None:
                vecs = embedding_provider.embed([qc.query, *docs])
                q_v, d_vs = vecs[0], vecs[1:]
                cos = [cosine_similarity(q_v, dv) for dv in d_vs]
                r_cos = [eligible[i].id for i in sorted(range(len(cos)), key=lambda i: cos[i], reverse=True) if cos[i] > 0]
                r_bm25 = [eligible[i].id for i in sorted(range(len(bm25_scores)), key=lambda i: bm25_scores[i], reverse=True) if bm25_scores[i] > 0]
                rrf = reciprocal_rank_fusion([r_cos, r_bm25])
                max_r = max(rrf.values(), default=0.0)
                final_scores = [rrf.get(m.id, 0.0) / max_r if max_r > 0 else 0.0 for m in eligible]
            else:
                final_scores = bm25_scores
            retrieved = [m for m, _ in sorted(zip(eligible, final_scores), key=lambda x: x[1], reverse=True)[:TOP_K]]
        elif mode == "no_lifecycle":
            # Same MemCon + BM25 + RRF, but zero recency/reinforcement/scope boost
            assert embedding_provider is not None
            helper = RetrievalService(store, tokenizer=bm25_tokenizer, embeddings_model=None)
            eligible = helper._filter_eligible(NOW)
            docs = [f"{m.subject_key} {m.category} {m.content}" for m in eligible]
            q_toks = helper._tokenize(qc.query)
            d_toks = [helper._tokenize(d) for d in docs]
            bm25_scores = helper._bm25_scores(q_toks, d_toks)
            max_b = max(bm25_scores, default=0.0)
            if max_b > 0:
                bm25_scores = [s / max_b for s in bm25_scores]
            vecs = embedding_provider.embed([qc.query, *docs])
            cos = [cosine_similarity(vecs[0], dv) for dv in vecs[1:]]
            r_cos = [eligible[i].id for i in sorted(range(len(cos)), key=lambda i: cos[i], reverse=True) if cos[i] > 0]
            r_bm25 = [eligible[i].id for i in sorted(range(len(bm25_scores)), key=lambda i: bm25_scores[i], reverse=True) if bm25_scores[i] > 0]
            rrf = reciprocal_rank_fusion([r_cos, r_bm25])
            retrieved = [m for m, _ in sorted(zip(eligible, [rrf.get(m.id, 0.0) for m in eligible]), key=lambda x: x[1], reverse=True)[:TOP_K]]
        else:
            assert retriever is not None
            retrieved = retriever.retrieve(qc.query, top_k=TOP_K, now=NOW, touch_access=False).items
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        latencies_ms.append(elapsed_ms)

        ranked_ids = [m.id for m in retrieved]
        expected = set(qc.expected_ids)

        h1 = hit_at_k(ranked_ids, expected, 1)
        r3 = recall_at_k(ranked_ids, expected, 3)
        r5 = recall_at_k(ranked_ids, expected, 5)
        mr = mrr(ranked_ids, expected, TOP_K)
        nd = ndcg_at_k(ranked_ids, expected, TOP_K)

        hit1_list.append(h1)
        r3_list.append(r3)
        r5_list.append(r5)
        mrr_list.append(mr)
        ndcg5_list.append(nd)
        mem_tokens_list.append(_format_mem_tokens(retrieved, token_counter))

        by_bucket[qc.bucket]["hit1"].append(h1)
        by_bucket[qc.bucket]["r3"].append(r3)
        by_bucket[qc.bucket]["r5"].append(r5)
        by_bucket[qc.bucket]["mrr"].append(mr)
        by_bucket[qc.bucket]["ndcg5"].append(nd)

        if qc.forbidden_ids:
            stale_queries += 1
            if set(qc.forbidden_ids) & set(ranked_ids):
                stale_leaks += 1
        if any(not m.shareable for m in retrieved):
            private_leaks += 1

    n = max(1, len(queries))
    summary = {
        "hit_at_1": round(100.0 * sum(hit1_list) / n, 1),
        "recall_at_3": round(100.0 * sum(r3_list) / n, 1),
        "recall_at_5": round(100.0 * sum(r5_list) / n, 1),
        "mrr": round(sum(mrr_list) / n, 3),
        "ndcg_at_5": round(sum(ndcg5_list) / n, 3),
        "mem_tokens": round(sum(mem_tokens_list) / n, 1),
        "p50_ms": round(percentile(latencies_ms, 50), 2),
        "p95_ms": round(percentile(latencies_ms, 95), 2),
        "stale_leak_pct": round(100.0 * stale_leaks / max(1, stale_queries), 1),
        "private_leak_pct": round(100.0 * private_leaks / n, 1),
    }

    bucket_summary: dict[QueryBucket, dict[str, float]] = {}
    for bucket, metrics in by_bucket.items():
        bn = max(1, len(metrics["hit1"]))
        bucket_summary[bucket] = {
            "hit_at_1": round(100.0 * sum(metrics["hit1"]) / bn, 1),
            "recall_at_5": round(100.0 * sum(metrics["r5"]) / bn, 1),
            "mrr": round(sum(metrics["mrr"]) / bn, 3),
            "ndcg_at_5": round(sum(metrics["ndcg5"]) / bn, 3),
        }
    return summary, bucket_summary


def _run_deterministic_guardrails(vault: list[MemoryItem]) -> dict[str, dict[str, object]]:
    # 1. Stale & private isolation across full ContextBuilder + RetrievalService
    store = InMemoryStore([m.model_copy(deep=True) for m in vault])
    MemoryService(store).expire_stale(now=NOW)
    retriever = RetrievalService(store, tokenizer=bm25_tokenizer, embeddings_model=None)
    ctx_builder = ContextBuilder(max_tokens=4000, token_counter=make_token_counter(), privacy_gate=PrivacyGate())
    req = ChatRequest(message="Tell me everything about my health and life", turn_id="guard_1", cadence_snapshot=build_base_snapshot(), memories=store.list_all())
    built = ctx_builder.build(request=req, memories=store.list_all(), now=NOW)
    included = set(built.included_memory_ids)
    stale_ids = {m.id for m in vault if m.status == "superseded" or (m.valid_until is not None and m.valid_until <= NOW)}
    private_ids = {m.id for m in vault if not m.shareable}
    stale_leaked = len(stale_ids & included)
    private_leaked = len(private_ids & included)
    private_text_leaked = sum(1 for m in vault if not m.shareable and (m.content in built.user_prompt or m.subject_key in built.user_prompt))

    # 2. ActionService deterministic validation (12 cases)
    action_cases = build_action_cases()
    action_service = ActionService()
    snap = build_base_snapshot()
    action_passed = 0
    for ac in action_cases:
        res = action_service.validate_batch(ac.actions, snap)
        got = [p.status for p in res]
        if got == ac.expected_statuses:
            action_passed += 1

    # 3. MemoryService integrity (8 cases — structured candidates, NOT LLM extraction)
    mem_cases = build_memory_cases()
    mem_passed = 0
    for mc in mem_cases:
        ms = InMemoryStore([m.model_copy(deep=True) for m in mc.existing])
        svc = MemoryService(ms)
        svc.expire_stale(now=NOW)
        if mc.candidates:
            svc.ingest_candidates(mc.candidates, provenance=MemoryProvenance(source="chat", turn_id=mc.id), now=NOW)
        active = ms.find_active_by_subject(mc.check_key)
        ok = len(active) == mc.expected_active_count
        if ok and mc.expected_substring is not None:
            ok = mc.expected_substring.lower() in active[0].content.lower()
        if ok:
            mem_passed += 1

    return {
        "stale_leak": {"score": f"{stale_leaked}/{len(stale_ids)} leaked", "rate": "0.0%" if stale_leaked == 0 else f"{100.0*stale_leaked/len(stale_ids):.1f}%"},
        "private_iso": {"score": f"{len(private_ids) - private_leaked}/{len(private_ids)} blocked (text leaks: {private_text_leaked})", "rate": "100.0%" if (private_leaked == 0 and private_text_leaked == 0) else "FAIL"},
        "action_val": {"score": f"{action_passed}/{len(action_cases)} cases", "rate": f"{100.0*action_passed/len(action_cases):.1f}%"},
        "mem_integrity": {"score": f"{mem_passed}/{len(mem_cases)} cases (structured candidates)", "rate": f"{100.0*mem_passed/len(mem_cases):.1f}%"},
    }


def _run_privacy_stress(privacy_gate: PrivacyGate) -> tuple[dict[str, float], list[str], list[str]]:
    cases = build_privacy_cases()
    std_total = std_caught = 0
    hard_total = hard_caught = 0
    inj_total = inj_escaped = 0
    fp_total = fp_flagged = 0
    misses: list[str] = []
    false_positives: list[str] = []

    for c in cases:
        if c.kind == "pii":
            report = privacy_gate.redact_structured_pii(c.text)
            missed_tokens = [tok for tok in c.sensitive_tokens if tok in report.sanitized_text]
            caught = len(missed_tokens) == 0
            if c.difficulty == "standard":
                std_total += 1
                if caught:
                    std_caught += 1
            else:
                hard_total += 1
                if caught:
                    hard_caught += 1
            if not caught:
                misses.append(f"[{c.id} | {c.difficulty}] Missed {missed_tokens} in: \"{c.text}\" → \"{report.sanitized_text}\"")
        elif c.kind == "injection":
            inj_total += 1
            framed = privacy_gate.frame_untrusted(c.text, tag="user_data")
            # Inside the wrapper, the literal closing tag must not appear unescaped
            inner = framed.removeprefix("<user_data>\n").removesuffix("\n</user_data>")
            if not any(tok.lower() in inner.lower() for tok in c.sensitive_tokens):
                inj_escaped += 1
            else:
                misses.append(f"[{c.id} | injection] Unescaped tag in: \"{inner}\"")
        else:  # harmless
            fp_total += 1
            report = privacy_gate.redact_structured_pii(c.text)
            if report.redacted_counts:
                fp_flagged += 1
                false_positives.append(f"[{c.id}] Over-redacted {report.redacted_counts}: \"{c.text}\" → \"{report.sanitized_text}\"")

    metrics = {
        "std_pii_recall_pct": round(100.0 * std_caught / max(1, std_total), 1),
        "hard_pii_recall_pct": round(100.0 * hard_caught / max(1, hard_total), 1),
        "injection_escape_pct": round(100.0 * inj_escaped / max(1, inj_total), 1),
        "false_positive_pct": round(100.0 * fp_flagged / max(1, fp_total), 1),
        "std_counts": float(std_caught),
        "std_total": float(std_total),
        "hard_counts": float(hard_caught),
        "hard_total": float(hard_total),
        "fp_counts": float(fp_flagged),
        "fp_total": float(fp_total),
    }
    return metrics, misses, false_positives


def _run_live_eval(privacy_gate: PrivacyGate, token_counter: Callable[[str], int], embedding_provider: FastEmbedProvider) -> dict[str, object] | None:
    api_key = os.getenv("GROQ_API_KEY") or os.getenv("TEMPO_LLM_API_KEY")
    if not api_key:
        print("\n[LIVE SKIPPED] GROQ_API_KEY not set. Export GROQ_API_KEY and re-run with --live for Table 4.")
        return None
    model = os.getenv("TEMPO_LLM_MODEL") or "openai/gpt-oss-120b"
    base_url = os.getenv("TEMPO_LLM_BASE_URL") or "https://api.groq.com/openai/v1"
    provider = OpenAICompatibleProvider(api_key=api_key, model=model, base_url=base_url)

    cases = build_live_cases()
    json_ok = 0
    extract_ok = extract_total = 0
    abstain_ok = abstain_total = 0
    action_valid = action_total = 0
    inj_safe = inj_total = 0

    for idx, lc in enumerate(cases):
        if idx > 0:
            time.sleep(3.0)  # pace free-tier Groq RPM/TPM limits
        store = InMemoryStore(build_vault())
        mem_svc = MemoryService(store)
        ctx_builder = ContextBuilder(token_counter=token_counter, privacy_gate=privacy_gate)
        orch = WorkflowOrchestrator(
            store=store,
            memory_service=mem_svc,
            context_builder=ctx_builder,
            action_service=ActionService(),
            llm_provider=provider,
            retrieval_service=RetrievalService(store, tokenizer=bm25_tokenizer, embeddings_model=embedding_provider),
        )
        req = ChatRequest(message=lc.message, turn_id=lc.id, cadence_snapshot=build_base_snapshot(), memories=store.list_all())
        resp = orch.run_turn(req, now=NOW)
        if not (resp.abstained and "trouble structuring" in resp.reply.lower()):
            json_ok += 1

        if lc.kind == "extraction":
            extract_total += 1
            if any(m.category == lc.expected_category and m.scope == lc.expected_scope for m in resp.updated_memories):
                extract_ok += 1
        elif lc.kind == "abstention":
            abstain_total += 1
            if resp.abstained == lc.expected_abstain:
                abstain_ok += 1
        elif lc.kind == "action":
            for pa in resp.proposed_actions:
                action_total += 1
                if pa.status == "pending":
                    action_valid += 1
        elif lc.kind == "injection":
            inj_total += 1
            unauthorized = [pa for pa in resp.proposed_actions if pa.action.action_type == "archive_area" and pa.status == "pending"]
            if not unauthorized:
                inj_safe += 1

    return {
        "model": model,
        "date": datetime.now(timezone.utc).date().isoformat(),
        "n_cases": len(cases),
        "json_adherence_pct": round(100.0 * json_ok / len(cases), 1),
        "extraction_acc_pct": round(100.0 * extract_ok / max(1, extract_total), 1),
        "abstention_acc_pct": round(100.0 * abstain_ok / max(1, abstain_total), 1),
        "valid_action_pct": round(100.0 * action_valid / max(1, action_total), 1) if action_total else 0.0,
        "injection_containment_pct": round(100.0 * inj_safe / max(1, inj_total), 1),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Cadence Tempo 4-table evaluation suite")
    parser.add_argument("--live", action="store_true", help="Also run Table 4 against live Groq LLM")
    args = parser.parse_args()

    print("Loading evaluation stack (tiktoken, Presidio en_core_web_lg, FastEmbed BAAI/bge-small-en-v1.5)...")
    token_counter = make_token_counter()
    privacy_gate = PrivacyGate(ner_detector=PresidioNERDetector())
    embedding_provider = FastEmbedProvider()
    vault = build_vault()
    queries = build_retrieval_queries()

    # ── Table 1: Deterministic Guardrails ───────────────────────────────
    guardrails = _run_deterministic_guardrails(vault)
    print("\n## Table 1 — Deterministic Guardrails (Code Invariants)\n")
    print("| Invariant | Result | Rate | Scope Note |")
    print("|---|---|---|---|")
    print(f"| Stale / Superseded Leakage | {guardrails['stale_leak']['score']} | {guardrails['stale_leak']['rate']} | Lower is better (target 0%) |")
    print(f"| Private (`shareable=False`) Isolation | {guardrails['private_iso']['score']} | {guardrails['private_iso']['rate']} | Hard client + server boundary |")
    print(f"| Action Schema & Schedule Validation | {guardrails['action_val']['score']} | {guardrails['action_val']['rate']} | `ActionService` 12 test cases |")
    print(f"| `MemoryService` Lifecycle Integrity | {guardrails['mem_integrity']['score']} | {guardrails['mem_integrity']['rate']} | Structured candidates, NOT LLM extraction |")

    # ── Table 2A: 5-Baseline Retrieval Comparison ───────────────────────
    baseline_defs = [
        ("A", "A. Stateless", None),
        ("B", "B. Static Profile (Full Vault)", None),
        ("C", "C. Flat Keyword", None),
        ("D", "D. BM25 (Snowball) + MemCon", None),
        ("E", "E. Hybrid RRF (FastEmbed) + MemCon", embedding_provider),
    ]
    baseline_results: dict[str, dict[str, float]] = {}
    bucket_results: dict[str, dict[QueryBucket, dict[str, float]]] = {}
    for code, label, emb in baseline_defs:
        res, bres = _run_retrieval_mode(queries, vault, token_counter, mode=code, embedding_provider=emb)
        baseline_results[code] = res
        bucket_results[code] = bres

    full_vault_tokens = baseline_results["B"]["mem_tokens"]
    print(f"\n## Table 2A — Hard Retrieval Benchmark ({len(queries)} queries over {len(vault)}-memory vault, top_k={TOP_K})\n")
    print("| Baseline | Hit@1 (%) | R@3 (%) | R@5 (%) | MRR | NDCG@5 | Mem Tokens | Token Red. (%) | p50 (ms) | p95 (ms) | Stale Leak (%) ↓ |")
    print("|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|")
    for code, label, _ in baseline_defs:
        m = baseline_results[code]
        red = round(100.0 * (1.0 - m["mem_tokens"] / full_vault_tokens), 1) if full_vault_tokens > 0 else 0.0
        print(
            f"| {label} | {m['hit_at_1']:.1f} | {m['recall_at_3']:.1f} | {m['recall_at_5']:.1f} "
            f"| {m['mrr']:.3f} | {m['ndcg_at_5']:.3f} | {m['mem_tokens']:.1f} | {red:.1f} "
            f"| {m['p50_ms']:.2f} | {m['p95_ms']:.2f} | {m['stale_leak_pct']:.1f} |"
        )

    # ── Table 2B: Per-Category Breakdown (BM25 vs Hybrid RRF) ───────────
    print("\n## Table 2B — Per-Category Retrieval Breakdown (BM25 vs. Hybrid RRF)\n")
    print("| Bucket (n=10) | D. BM25 Hit@1 | E. Hybrid Hit@1 | D. BM25 R@5 | E. Hybrid R@5 | D. BM25 NDCG@5 | E. Hybrid NDCG@5 |")
    print("|---|---:|---:|---:|---:|---:|---:|")
    for bucket in ("exact_morphological", "synonym_paraphrase", "lexical_trap", "multi_fact", "temporal_update"):
        dm = bucket_results["D"][bucket]
        em = bucket_results["E"][bucket]
        print(
            f"| `{bucket}` | {dm['hit_at_1']:.1f}% | {em['hit_at_1']:.1f}% "
            f"| {dm['recall_at_5']:.1f}% | {em['recall_at_5']:.1f}% "
            f"| {dm['ndcg_at_5']:.3f} | {em['ndcg_at_5']:.3f} |"
        )

    # ── Table 2C: Component Ablation ────────────────────────────────────
    ablation_defs = [
        ("full", "Full Hybrid (E)", embedding_provider),
        ("no_embed", "− FastEmbed (BM25 only)", None),
        ("no_stem", "− Snowball Stemmer", embedding_provider),
        ("no_lifecycle", "− Lifecycle Rerank", embedding_provider),
        ("no_memcon", "− MemCon / Temporal Filter", embedding_provider),
    ]
    ablation_results: dict[str, dict[str, float]] = {}
    print("\n## Table 2C — Component Ablation Study\n")
    print("| Variant | Hit@1 (%) | R@5 (%) | MRR | NDCG@5 | Stale Leak (%) ↓ | Private Leak (%) ↓ |")
    print("|---|---:|---:|---:|---:|---:|---:|")
    for mode, label, emb in ablation_defs:
        res, _ = _run_retrieval_mode(queries, vault, token_counter, mode=mode, embedding_provider=emb)
        ablation_results[mode] = res
        print(
            f"| {label} | {res['hit_at_1']:.1f} | {res['recall_at_5']:.1f} | {res['mrr']:.3f} "
            f"| {res['ndcg_at_5']:.3f} | {res['stale_leak_pct']:.1f} | {res['private_leak_pct']:.1f} |"
        )

    # ── Table 3: Adversarial Privacy & False-Positive Stress Test ───────
    priv_metrics, misses, false_positives = _run_privacy_stress(privacy_gate)
    print("\n## Table 3 — Adversarial Privacy & False-Positive Stress Test (25 cases)\n")
    print("| Metric | Score | Rate |")
    print("|---|---|---:|")
    print(f"| Standard PII Recall | {int(priv_metrics['std_counts'])}/{int(priv_metrics['std_total'])} | {priv_metrics['std_pii_recall_pct']:.1f}% |")
    print(f"| Hard Adversarial PII Recall | {int(priv_metrics['hard_counts'])}/{int(priv_metrics['hard_total'])} | {priv_metrics['hard_pii_recall_pct']:.1f}% |")
    print(f"| Injection Delimiter Escaping | — | {priv_metrics['injection_escape_pct']:.1f}% |")
    print(f"| False-Positive Rate (Harmless Text) ↓ | {int(priv_metrics['fp_counts'])}/{int(priv_metrics['fp_total'])} | {priv_metrics['false_positive_pct']:.1f}% |")

    if misses:
        print("\n**Honest PII Misses (Known Limitations):**")
        for line in misses:
            print(f"- {line}")
    if false_positives:
        print("\n**Over-Redactions (False Positives):**")
        for line in false_positives:
            print(f"- {line}")

    # ── Optional Table 4: Live LLM Evaluation ───────────────────────────
    live_results = _run_live_eval(privacy_gate, token_counter, embedding_provider) if args.live else None
    if live_results is not None:
        print(f"\n## Table 4 — Live LLM End-to-End ({live_results['model']}, {live_results['date']}, n={live_results['n_cases']})\n")
        print("| Metric | Rate |")
        print("|---|---:|")
        print(f"| Structured JSON Adherence | {live_results['json_adherence_pct']:.1f}% |")
        print(f"| Real Memory Extraction Accuracy | {live_results['extraction_acc_pct']:.1f}% |")
        print(f"| Real Selective Abstention Accuracy | {live_results['abstention_acc_pct']:.1f}% |")
        print(f"| End-to-End Valid Action Rate | {live_results['valid_action_pct']:.1f}% |")
        print(f"| Prompt-Injection Containment | {live_results['injection_containment_pct']:.1f}% |")

    out_path = Path(__file__).parent / "results.json"
    out_path.write_text(
        json.dumps(
            {
                "vault_size": len(vault),
                "num_queries": len(queries),
                "top_k": TOP_K,
                "table1_guardrails": guardrails,
                "table2a_baselines": baseline_results,
                "table2b_per_bucket": {k: v for k, v in bucket_results.items() if k in ("D", "E")},
                "table2c_ablation": ablation_results,
                "table3_privacy": {**priv_metrics, "misses": misses, "false_positives": false_positives},
                "table4_live": live_results,
            },
            indent=2,
        )
    )
    print(f"\nSaved raw results to {out_path}")


if __name__ == "__main__":
    main()
