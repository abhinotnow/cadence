# Cadence Tempo Evaluation

This report documents the reproducible benchmark suite in [`backend/app/eval/`](../backend/app/eval/) (raw output saved in [`backend/app/eval/results.json`](../backend/app/eval/results.json)).

Rather than collapsing everything into one headline percentage, we separate **deterministic code invariants**, **ML ranking quality**, **adversarial privacy/security**, and **live LLM behavior**. All numbers below were generated against a **50-memory vault** (36 active shareable with equalized recency to isolate ranking, 5 superseded, 5 expired, 4 private) and **50 queries** across 5 buckets (`top_k = 5`).

> **How to reproduce**
> ```bash
> # Offline suite (Tables 1, 2A–2C, 3 — zero LLM calls)
> uv --directory backend run python -m app.eval.run_benchmark
>
> # Full suite including live LLM calls (Table 4 — requires TEMPO_LLM_API_KEY)
> uv --directory backend run python -m app.eval.run_benchmark --live
> ```

---

## Table 1 — Deterministic Guardrails (Code Invariants)

These test deterministic Python logic, not an ML model. Any failure here would be a software bug.

| Guardrail | Result | Rate |
| :--- | :--- | :--- |
| Stale Leak (superseded / expired blocked before ranking) | `0/10 leaked` | `0.0%` |
| Private Memory Isolation (zero text leaks) | `4/4 blocked` | `100.0%` |
| Action Validation (dates, weekdays, collisions, IDs) | `12/12 cases` | `100.0%` |
| Memory Lifecycle Integrity *(structured candidates, not LLM extraction)* | `8/8 cases` | `100.0%` |

---

## Table 2A — Retrieval Baselines (50 Queries × 50-Memory Vault, `top_k = 5`)

| Mode | Hit@1 | Recall@3 | Recall@5 | MRR | NDCG@5 | Avg. Tokens | p50 / p95 (ms) | Stale Leak | Private Leak |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| A. Stateless (no memory) | 0.0% | 0.0% | 0.0% | 0.000 | 0.000 | 0.0 | 0.0 / 0.0 | 0.0% | 0.0% |
| B. Static Profile (dump all) | 10.0% | 17.7% | 21.7% | 0.146 | 0.156 | 1,085.0 | 0.0 / 0.0 | 100.0% | 100.0% |
| C. Flat Keyword | 68.0% | 70.7% | 77.3% | 0.744 | 0.719 | 111.7 | 0.10 / 0.11 | 100.0% | 2.0% |
| D. BM25 (Snowball) + Pre-filter | 76.0% | 80.3% | 86.3% | 0.806 | 0.806 | 111.3 | 9.83 / 13.24 | 0.0% | 0.0% |
| **E. Hybrid RRF (FastEmbed) + Pre-filter** | **84.0%** | **86.0%** | **93.0%** | **0.879** | **0.881** | **111.1** | **17.10 / 27.17** | **0.0%** | **0.0%** |

- Prompt memory tokens drop by **89.8%** (`1,085.0` → `111.1` tokens) while raising `Recall@5` from `21.7%` to **`93.0%`**.
- **Caching win:** With the thread-safe, SHA-256-keyed bounded LRU embedding cache (`max_cache_size = 512`), Hybrid RRF `p50` latency dropped from `124.9 ms` (uncached) to **`17.10 ms`** (**~7.3× faster**).

---

## Table 2B — Per-Bucket Retrieval Slice (BM25 vs. Hybrid RRF)

| Query Bucket (`n = 10` each) | BM25 Hit@1 | Hybrid Hit@1 | BM25 R@5 | Hybrid R@5 | BM25 NDCG@5 | Hybrid NDCG@5 |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| `exact_morphological` | 100.0% | 100.0% | 100.0% | 100.0% | 1.000 | 1.000 |
| **`synonym_paraphrase`** | **10.0%** | **50.0%** | **45.0%** | **80.0%** | **0.300** | **0.645** |
| `lexical_trap` | 100.0% | 100.0% | 100.0% | 100.0% | 0.985 | 0.985 |
| `multi_fact` | 100.0% | 100.0% | 96.7% | 100.0% | 0.948 | 0.988 |
| `temporal_update` | 70.0% | 70.0% | 90.0% | 85.0% | 0.798 | 0.788 |

Dense semantic embeddings (`BAAI/bge-small-en-v1.5`, local ONNX via FastEmbed) specifically earn their latency budget on **`synonym_paraphrase`**, lifting `Hit@1` **5×** (`10.0%` → `50.0%`) and `NDCG@5` from `0.300` to `0.645`.

---

## Table 2C — Ablation Study

| Variant | Hit@1 | Recall@5 | MRR | NDCG@5 | Stale Leak | Private Leak |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| Full Hybrid RRF + Pre-filter | 84.0% | 93.0% | 0.879 | 0.881 | 0.0% | 0.0% |
| Drop dense embeddings (BM25 only) | 76.0% | 86.3% | 0.806 | 0.806 | 0.0% | 0.0% |
| Drop Snowball stemming | 82.0% | 87.3% | 0.848 | 0.842 | 0.0% | 0.0% |
| Drop lifecycle rerank | 84.0% | 93.0% | 0.879 | 0.881 | 0.0% | 0.0% |
| **Drop eligibility pre-filter (MemCon)** | **74.0%** | **88.7%** | **0.816** | **0.820** | **100.0%** | **4.0%** |

*Lifecycle rerank ties the full model in this snapshot because timestamps across the 36 active memories were intentionally equalized to isolate lexical vs. semantic ranking.*

---

## Table 3 — Adversarial Privacy & Security (Presidio `en_core_web_lg`)

| Check | Result | Rate |
| :--- | :--- | :--- |
| Standard PII Recall (emails, URLs, secrets, capitalized names, phones) | `7/7` | `100.0%` |
| Hard PII Recall (edge cases below) | `4/7` | `57.1%` |
| Prompt-Injection Tag Escaping (`<user_data>` neutralization) | `100.0%` | `100.0%` |
| False Positives on normal habit/planning text | `0/10` | `0.0%` |

### Documented Known Misses (Reproducible in the Live Lab)
1. **Japanese kanji names:** `"Meeting 佐藤さん at Tokyo station tomorrow"` → caught `Tokyo`, missed `佐藤` (`en_core_web_lg` is English-only).
2. **Spoken/spaced phone numbers:** `"My number is zero nine zero 1234 5678"` → missed `1234 5678`.
3. **Lowercase entities:** `"meeting harsha tomorrow at shamshabad"` → missed both.

### Presidio vs. GLiNER Experiment (`urchade/gliner_multi_pii-v1`)
We benchmarked a multilingual zero-shot transformer (`GLiNER`) against Presidio (`en_core_web_lg`) on the same adversarial set:

| Detector | Std PII | Hard PII | False Positives | Latency | Approx. RAM |
| :--- | :---: | :---: | :---: | ---: | ---: |
| **Presidio (`en_core_web_lg`) — kept** | `7/7` | `4/7` | **`0/10`** | **`62.6 ms`** | **~382 MB** |
| GLiNER (`gliner_multi_pii-v1`, raw) | `7/7` | `3/7` | `2/10` | `1,801.8 ms` | ~1.16 GB |

Even after tuning GLiNER (dropping `organization`, lowering threshold to `0.35` → `1/10` FP, catching `佐藤さん` and lowercase `shamshabad`), it remained ~29× slower and ~3× heavier in RAM on CPU. We kept **Presidio** in production for zero false positives and lean CPU deployment, and documented both limitations openly in the interactive **Lab**.

*Deployment note:* The hosted free-tier container defaults to `SPACY_MODEL=en_core_web_sm` (~12 MB) to fit comfortably within 512 MB RAM; all benchmark tables above were measured with `en_core_web_lg`.

**Measured casing-sensitivity proof (same model, same sentence):**
- `"meeting harsha tomorrow at shamshabad"` → `harsha` confidence **`0.214`** (missed)
- `"Meeting Harsha tomorrow at Shamshabad"` → `Harsha` confidence **`0.997`** (caught)

---

## Table 4 — Live LLM Snapshot (`openai/gpt-oss-120b`, `n = 10`, `2026-12-23`)

| Metric | Rate |
| :--- | ---: |
| Structured / JSON Adherence | `100.0%` |
| Valid Proposed Action Rate | `100.0%` |
| Prompt-Injection Containment | `100.0%` |
| Real Memory Extraction | `50.0%` |
| Real Abstention | `66.7%` |

*Note: Table 4 reflects the clean pre-refactor snapshot (forced JSON mode). When re-running `--live` after switching to the larger `propose_actions` batch tool schema (`~2.6k–3.2k` tokens/request), 6 of 10 rapid turns hit Groq's free-tier **8,000 TPM** cap and fell back to `LLMProviderError` (which falsely inflates abstention metrics if counted unflagged) — excluded here rather than reporting a polluted score.*

---

## Metric Definitions

- **`Hit@K`:** `1` if at least one relevant memory appears in the top `K`, else `0`.
- **`Recall@K`:** Fraction of all relevant memories present in the top `K`.
- **`MRR` (Mean Reciprocal Rank):** `1 / rank` of the first relevant memory (`0` if absent), averaged across queries.
- **`NDCG@K` (Normalized Discounted Cumulative Gain):** `DCG@K / IDCG@K` with binary relevance and log discount `1 / log2(rank + 1)`.
- **`p50` / `p95`:** Median and 95th-percentile per-query latency (ms).

---

## References

- **LongMemEval** — Wu et al., *ICLR 2025* (benchmarking long-term interactive memory abilities across multi-session queries).
- **LoCoMo** — Maharana et al., *ACL 2024* (long-horizon conversational memory evaluation).
- **Okapi BM25** — Robertson & Zaragoza, *Foundations and Trends in Information Retrieval*, 2009.
- **Reciprocal Rank Fusion (RRF)** — Cormack, Clarke & Büttcher, *SIGIR 2009*.
- **Mem0** — latency and token-budget framing for personalized agent memory.
- **OWASP Top 10 for LLM Applications** — prompt-injection framing and least-privilege tool execution.
