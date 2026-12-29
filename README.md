<p align="center">
  <img src="public/cadence-banner.png" alt="Cadence: Find your rhythm. A calm daily planner that rewards showing up. Track habits, plan your day, and see your progress over time. No download. No account." width="800" />
</p>

<p align="center">
  An offline-first, client-encrypted habit tracker (<strong>Cadence Core</strong>) paired with an optional, stateless AI planning assistant (<strong>Tempo</strong>) — strictly opt-in, zero backend calls when off.
</p>

<p align="center">
  <a href="https://cadence-sigma-plum.vercel.app/"><strong>Open App</strong></a> ·
  <a href="https://cadence-sigma-plum.vercel.app/Cadence_Demo.html">Demo</a> ·
  <a href="docs/EVALUATION.md">Evaluation Report</a> ·
  <a href="docs/DECISIONS.md">Notes & Decisions</a>
</p>

<p align="center">
  <img src="https://github.com/abhinotnow/cadence/actions/workflows/ci.yml/badge.svg" alt="CI" />
</p>

---

## Why I built this

This is Cadence — a small local-first habit tracker to help you find a rhythm in your life. It started because I was annoyed with existing habit trackers: either they were missing features I actually wanted, or they locked the basic useful stuff behind subscriptions. I just wanted something clean, minimal, ridiculously easy to maintain, with no subscriptions, where I actually own and control my data.

Later it branched into **Tempo**, inspired by ChatGPT's integration with Hevy — an app I love and use every single day. Right now it feels like every app has AI slapped onto it as something revolutionary, and when you look under the hood it just replaces the stuff that already worked and makes the app noisier. Hevy showed me the opposite: AI can be a small, optional, genuinely useful layer on top of a product that already stands on its own.

Building Tempo pulled me into four real engineering problems:

1. **Privacy around LLMs:** Keeping raw PII and prompt injections out of third-party prompts without storing user data on a server.
2. **Personalized memory & retrieval:** Selecting only fresh, relevant context on-box instead of dumping stale history into every turn.
3. **Safe tool calling:** Turning natural language into multi-step tracker edits without letting an LLM silently corrupt user data.
4. **Honest evaluation:** Measuring deterministic invariants, retrieval quality, adversarial privacy, and live LLM behavior separately — and letting anyone poke at the real pipeline live.

---

## What you can try live

Open the **[Live App](https://cadence-sigma-plum.vercel.app/)**, pick **Sample workspace**, turn on **Tempo AI** during onboarding (or in **Settings → Tempo AI**), and open **`Tempo` → `LAB`**:

> Free Render hosting can take ~30–50s to wake on the first request. If you run a strict ad-blocker, pause it on the app tab if cross-origin `onrender.com` calls get blocked.

- **Privacy Gate (`PRIVACY` — zero LLM calls):** Enter names, places, emails, phone numbers, API keys, or prompt-injection tags like `</user_data>` to inspect regex vs. Presidio NER redaction and prompt framing live — including preset **all-lowercase** and **Japanese kanji** edge cases that expose real English-NER misses.
- **Hybrid Retrieval (`RETRIEVAL` — zero LLM calls):** Query the 50-memory benchmark vault (or **`MINE`** for your own memories) and compare **Snowball BM25**, **local ONNX dense**, and **fused RRF** rankings side by side.
- **Live Planning (`CHAT`):** Ask Tempo to build a routine or lighten a busy day and inspect multi-action **Approve / Modify / Reject** proposal cards.

| Tempo Proposals (Approve / Modify / Reject) | Memory Tab (Shareable vs. Device-Only) |
| :---: | :---: |
| ![Tempo proposing areas and habits for approval](docs/images/tempo-proposals.jpg) | ![Local memory lifecycle with shareable and device-only toggles](docs/images/tempo-memory.jpg) |

| Privacy Gate Lab | Hybrid Retrieval Lab |
| :---: | :---: |
| ![Privacy Gate redacting email, phone, and API key with prompt framing](docs/images/lab-privacy.jpg) | ![BM25 vs Dense vs RRF ranking side by side](docs/images/lab-retrieval.png) |

---

## What the benchmarks showed

| Metric | Result | Context |
| :--- | :--- | :--- |
| **Hybrid retrieval (`Recall@5`)** | **`93.0%`** (`0.881` NDCG@5) | Snowball BM25 + local FastEmbed ONNX via RRF (50-memory vault, `top_k=5`) |
| **Prompt token reduction** | **`89.8%` fewer tokens** | `1,085.0 → 111.1` avg tokens vs. static dump, with **`0/10`** stale leaks |
| **Cached retrieval latency** | **`17.1 ms` p50 (`~7.3×` faster)** | Down from `124.9 ms` uncached via SHA-256-keyed LRU cache |
| **Privacy gate precision** | **`0/10` false positives** | `7/7` standard PII, `4/7` hard adversarial (`en_core_web_lg`), `62.6 ms` CPU |
| **Verification** | **`69/69` pytest** + TS/Vite build | Runs on every push in GitHub Actions CI |

### Expected vs. measured

| Hypothesis | What I expected | What actually happened |
| :--- | :--- | :--- |
| **Multilingual NER (`GLiNER`)** | Better edge-case recall for a reasonable latency bump | Caught more edge cases, but ran **`~29×` slower** (`1,801.8 ms` vs `62.6 ms`), used **`~3×` RAM**, and added false positives on normal habit text. Kept Presidio (`0/10` FP) and exposed the lowercase/kanji gaps in the Lab. |
| **Local ONNX on paraphrases** | Modest lift over stemmed BM25 | On synonym/paraphrase queries (`n=10`), **`Hit@1` jumped `10.0% → 50.0%`** (`NDCG@5` `0.300 → 0.645`) without sending private memories to a third-party embedding API. |
| **Prompt rules vs. pre-filtering** | System prompt could ignore expired/private memories | Dropping the deterministic pre-filter pushed stale leaks from **`0.0% → 100.0%`**. Eligibility filtering has to run *before* ranking. |

---

## How it fits together

Cadence Core runs 100% offline in IndexedDB with zero backend. When Tempo is off, the frontend makes **zero network calls**. When enabled, Tempo runs as a stateless FastAPI service (no server DB, no PII at rest): the browser owns all state, sends only memories marked shareable, and nothing mutates your tracker until you approve it.

```mermaid
flowchart LR
    subgraph Browser["Browser (Local-First)"]
        UI["Cadence Core\n(React + IndexedDB)"]
        Vault["AES-256-GCM\nPassphrase Vault"]
        OptIn["Opt-In Filter\n(shareable only)"]
        HITL["Approve / Modify / Reject"]
    end

    subgraph Backend["Stateless FastAPI (Docker)"]
        Gate["Privacy Gate\n(Regex + Presidio NER\n+ &lt;user_data&gt; framing)"]
        Pre["Pre-filter\n(active + valid window)"]
        Ret["Hybrid Retrieval (RRF)\nSnowball BM25 + Local ONNX\n(SHA-256 LRU cache)"]
        LLM["LLM Tool Calling\n(propose_actions + save_memory)"]
        Val["Deterministic Checks\n(dates, weekdays, collisions)"]
    end

    UI <--> Vault
    UI --> OptIn --> Gate --> Pre --> Ret --> LLM --> Val --> HITL --> UI
```

Four core design choices behind the pipeline:

- **Layered privacy gate:** Regex strips secrets, emails, URLs, and phones at ~0 ms; local Presidio NER catches names and places on-box; `<user_data>` framing with tag escaping traps prompt injections as data.
- **Adaptive memory & deterministic reflection:** Memories live in your browser with auto-expiry, `superseded` update chains, and per-memory share toggles. Before calling the LLM, Python computes schedule-aware completion rates and approve/reject history so the model reasons over verified numbers instead of doing math.
- **Guarded batch tool calling:** Edits flow through one `propose_actions` tool (plus `save_memory`), get checked deterministically in Python for valid dates, weekday ints (`0=Sun..6=Sat`), collisions, and same-turn area references, and wait for explicit **Approve / Modify / Reject**.
- **Cadence Core underneath:** A full offline planner — check-in and numeric habits with non-destructive **Archive / Restore** and versioned goal history, **List / Cards / Deck** views, optional **AES-256-GCM** passphrase encryption (covering both habits and Tempo's local data), and encrypted peer-to-peer sync with no account.

---

## Tradeoffs & bugs I hit

- **Zero-score BM25 ties in RRF:** An early bug let zero-score keyword non-matches enter the rank-fusion pool, letting unrelated memories tie with genuine semantic matches. Filtering out zero-score hits before RRF fixed it immediately.
- **Cross-provider tool calling quirks:** Moving off forced JSON mode fixed conversation flow, but live testing hit real provider limits — Groq ignored `parallel_tool_calls: true` (max 1 action/turn) and hit free-tier 8K TPM caps; Gemini rejected Pydantic metadata `"title"` strings and JSON Schema `const`. Consolidating into a normalized batch `propose_actions` schema solved both across OpenAI-compatible providers.
- **Privacy-preserving embedding cache:** Keying the bounded FastEmbed LRU cache by **SHA-256 hashes** instead of raw strings keeps embeddings local (`17.1 ms` p50) without retaining user memory text as cache keys in server RAM.
- **Fitting ML inference into 512 MB Docker:** Pre-baking FastEmbed ONNX (`BAAI/bge-small-en-v1.5`), `tiktoken`, and spaCy into a non-root container exceeded Render's 512 MB free tier with `en_core_web_lg`, so the production image defaults to `en_core_web_sm` while local dev and CI run `en_core_web_lg` (`SPACY_MODEL`).

---

## Full evaluation details

Full methodology, ablations, Presidio vs. GLiNER numbers, and raw JSON output are in **[docs/EVALUATION.md](docs/EVALUATION.md)**.

### Retrieval baselines (50 queries × 50-memory vault, `top_k = 5`)

| Mode | Hit@1 | Recall@5 | MRR | NDCG@5 | Avg. Tokens | Stale Leak |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| Stateless (no memory) | 0.0% | 0.0% | 0.000 | 0.000 | 0.0 | 0.0% |
| Static profile (dump all) | 10.0% | 21.7% | 0.146 | 0.156 | 1,085.0 | 100.0% |
| Flat keyword | 68.0% | 77.3% | 0.744 | 0.719 | 111.7 | 100.0% |
| BM25 (Snowball) + pre-filter | 76.0% | 86.3% | 0.806 | 0.806 | 111.3 | 0.0% |
| **Hybrid RRF (FastEmbed) + pre-filter** | **84.0%** | **93.0%** | **0.879** | **0.881** | **111.1** | **0.0%** |

### Guardrails & adversarial privacy

| Check | Result | Note |
| :--- | :--- | :--- |
| Stale / private memory isolation | `0/10` stale leaks, `4/4` private blocked | Deterministic pre-filter before ranking |
| Action & memory integrity | `12/12` actions, `8/8` memory cases | Structured inputs, not LLM extraction |
| Standard PII recall (`en_core_web_lg`) | `7/7` (`100.0%`) | Emails, URLs, secrets, phones, capitalized NER |
| Hard PII recall (`en_core_web_lg`) | `4/7` (`57.1%`) | Known gaps: kanji, lowercase entities, spaced spoken phones |
| False positives on normal text | `0/10` (`0.0%`) | Tested so recall isn't gamed by over-redacting |

- **Ablations:** Removing dense embeddings dropped `Recall@5` from `93.0%` → `86.3%`; removing Snowball stemming dropped it to `87.3%`; removing the eligibility pre-filter pushed stale leaks from `0.0%` → `100.0%`.
- **Live LLM (`openai/gpt-oss-120b`, `n = 10`):** `100.0%` structured adherence, `100.0%` valid proposed actions, `100.0%` prompt-injection containment, `50.0%` real memory extraction, `66.7%` real abstention. *(Captured prior to the native tool-calling refactor.)*

---

## Run locally

Frontend:
```sh
npm install
npm run dev
```
*(Use `npm run dev:lan` only on trusted home Wi-Fi for phone previews.)*

Backend:
```sh
cp backend/.env.example backend/.env   # add TEMPO_LLM_API_KEY
uv --directory backend run uvicorn app.main:app --reload --port 8000
```

Tests, build & evals (`69` passing `pytest` tests + TypeScript/Vite build):
```sh
uv --directory backend run --extra dev pytest
npm run build
uv --directory backend run python -m app.eval.run_benchmark
```

## Install (PWA)

- **iPhone:** Safari → **Share** → **Add to Home Screen**
- **Android:** Chrome → **⋮** → **Install app**
- **Desktop:** Chrome / Edge → install icon in the address bar

## Stack & notes

- **Frontend:** React 19, TypeScript, Vite, IndexedDB, Web Crypto (`AES-256-GCM`), Tailwind CSS, daisyUI, `react-markdown`.
- **Backend:** Python 3.13, FastAPI, Pydantic, `uv`, `snowballstemmer`, `tiktoken`, FastEmbed (ONNX), Microsoft Presidio + spaCy (`en_core_web_lg` local/CI; `en_core_web_sm` in 512 MB Docker), OpenAI-compatible tool calling (Gemini / Groq), IP-aware rate limiting, Docker, GitHub Actions CI.
- **[docs/EVALUATION.md](docs/EVALUATION.md)** — full benchmark tables, ablations, Presidio vs. GLiNER experiment, and known misses.
- **[docs/DECISIONS.md](docs/DECISIONS.md)** — running notes and architecture decisions as I built this.
- Ideas borrowed from *LongMemEval* (Wu et al., ICLR 2025), *LoCoMo* (Maharana et al., ACL 2024), *Okapi BM25* (Robertson & Zaragoza, 2009), *Reciprocal Rank Fusion* (Cormack et al., SIGIR 2009), *Mem0*, and the *OWASP Top 10 for LLM Applications*.
