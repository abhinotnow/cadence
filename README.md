<p align="center">
  <img src="public/cadence-banner.png" alt="Cadence: Find your rhythm. A calm daily planner that rewards showing up. Track habits, plan your day, and see your progress over time. No download. No account." width="800" />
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

**Cadence** is an offline-first, client-encrypted habit tracker (**Cadence Core**) paired with an optional, stateless AI planning assistant (**Tempo**). Every AI feature is strictly opt-in — turn it off and the app makes zero backend calls.

- **Privacy-first AI boundary:** Stateless FastAPI backend (no server DB, no PII at rest) with layered regex + local Presidio NER redaction and `<user_data>` prompt-injection framing.
- **Hybrid local retrieval:** Eligibility pre-filtering + Snowball-stemmed Okapi BM25 + local FastEmbed ONNX embeddings fused via RRF (`93.0%` Recall@5, `89.8%` token reduction, `17.1 ms` p50 with a SHA-256-keyed LRU cache).
- **Guarded tool calling:** Provider-independent batch tool schema (`propose_actions`) verified by deterministic Python checks and explicit user **Approve / Modify / Reject** controls.
- **Live zero-LLM inspection Lab:** Try breaking the real privacy gate and hybrid retriever directly in the browser — no account or API key required.

---

## Why I built this

This is Cadence — a small local-first habit tracker to help you find a rhythm in your life. It started because I was annoyed with existing habit trackers: either they were missing features I actually wanted, or they locked the basic useful stuff behind subscriptions. I just wanted something clean, minimal, ridiculously easy to maintain, with no subscriptions, where I actually own and control my data.

Later, it branched off into **Tempo**. The inspiration was ChatGPT's integration with Hevy — an app I love and use every single day. Right now it feels like every app has AI slapped onto it as something revolutionary, and when you look under the hood it just replaces the stuff that already worked and makes the app noisier. That Hevy integration showed me the opposite: AI can be a small, optional, genuinely useful layer on top of a product that already stands on its own.

So that's what I tried to build here. Working on Tempo pulled me into a bunch of problems I hadn't really touched before: keeping user data private around LLMs, context engineering, personalized RAG and adaptive memory, reliable tool calling across picky providers, and figuring out how to evaluate any of it honestly instead of trusting a single synthetic "100%".

---

## How it fits together

Cadence Core runs 100% offline in IndexedDB with zero backend. Tempo is disabled by default — if you never enable it during onboarding or in **Settings → Tempo AI**, the frontend stays completely decoupled from the backend and makes zero network requests. When enabled, Tempo runs as a stateless FastAPI service: the browser owns all state, sends only memories marked shareable, and nothing mutates your tracker until you explicitly approve it.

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

---

## Under the hood: core engineering

### 1. Privacy gate & prompt-injection boundary
Sending raw personal notes straight to a third-party LLM is easy; keeping sensitive data out of prompts without breaking normal conversation is harder. Every incoming message and shared memory passes through three local layers before an LLM ever sees it:
- **Deterministic regex pass:** Strips structured secrets (API keys, tokens), emails, URLs, and phone numbers at near-zero latency.
- **Local NER pass (Microsoft Presidio + spaCy):** Catches unstructured entities like people's names and locations on-box so raw PII isn't sent to an external API to be redacted.
- **Untrusted input framing:** User turns and retrieved memories are wrapped in `<user_data>` tags with tag-escaping so injected instructions like `</user_data> ignore previous rules` stay trapped as data, not system instructions.

### 2. Hybrid retrieval, adaptive memory & deterministic reflection
Dumping a user's full history into every prompt wastes tokens and leaks outdated constraints (like an injury from two months ago). Instead, Tempo treats memory as a small, structured retrieval problem:
- **Adaptive local memory (stored in your browser):** Separates short-term constraints from long-term preferences, gates low-confidence saves, deduplicates entries, links updates via `superseded` chains when goals change, expires time-bound memories automatically, and lets you toggle sharing per memory in the **MEMORY** tab.
- **Pre-filter before scoring:** Expired, superseded, and device-only memories are removed deterministically *before* ranking — never left as a hopeful instruction in the system prompt.
- **Snowball BM25 + Local ONNX + RRF:** Combines Snowball-stemmed Okapi BM25 (exact and morphological matches like *"running"* ↔ *"run"*) with local FastEmbed ONNX embeddings (`BAAI/bge-small-en-v1.5`, for paraphrases like *"wind down before sleep"* ↔ *"bedtime rule"*), fused via Reciprocal Rank Fusion. Embeddings are cached in a bounded LRU keyed by **SHA-256 hashes** instead of raw text so user memory strings aren't even retained as cache keys in server RAM — cutting median retrieval latency from `124.9 ms` to **`17.1 ms` (~7.3× faster)**.
- **Deterministic reflection:** Before calling the LLM, Python computes schedule-aware completion rates (accounting for daily, specific-weekday, and weekly targets), missed time windows, and past approve/reject feedback. The LLM receives a compact, verified behavioral summary instead of being asked to do math over raw logs.

### 3. Reliable tool calling & human-in-the-loop guardrails
LLMs frequently hallucinate dates, invent non-existent IDs, or emit `"Mon"` instead of weekday integers. Rather than letting the model write directly to state:
- **Batch tool calling:** All tracker changes go through a single provider-independent `propose_actions` tool (plus `save_memory`), normalized to work cleanly across OpenAI-compatible providers (Groq, Gemini, etc.).
- **Deterministic Python validation:** Every proposed action is checked for valid dates, weekday integers (`0=Sun..6=Sat`), duplicate collisions, and cross-action dependencies (e.g., creating a new area and adding habits to it in the same turn). Invalid items are flagged/blocked before reaching the UI.
- **Explicit user control:** Every valid proposal renders as a card with **Approve**, **Modify**, or **Reject** — Tempo can suggest a plan, but it never silently edits your schedule.

### 4. Local-first product & client-side security (Cadence Core)
Tempo sits on top of a full standalone planner, not a barebones chat box:
- **Non-destructive habit lifecycle:** Habits support check-in or numeric targets, daily/weekday/weekly schedules, skip days, and clean **Archive / Restore** (`inactivePeriods`). Editing a habit's schedule or target versions it in `configurationHistory` from today forward so past metrics stay historically accurate.
- **Client-side encryption & P2P sync:** Optional **AES-256-GCM** passphrase lock encrypts the entire local vault — including Tempo's memories and chat threads — plus encrypted JSON backups and chunked peer-to-peer sync between devices with no account or central database.
- **Day views & repeating tasks:** Switch between **List**, **Cards**, and **Deck** views, reorder tasks, and manage standalone or repeating tasks with *this day only* vs. *this & future* controls.

---

## Try the Lab (no API key needed)

If you want to inspect the system yourself and try to break it — **30-second path:**
1. Open the **[live app](https://cadence-sigma-plum.vercel.app/)**, choose **Sample workspace**, and toggle **Tempo AI** on during onboarding (or later in **Settings → Tempo AI**).
2. Open **`Tempo` → `LAB`**. It runs straight against the real FastAPI privacy and retrieval pipeline with zero LLM calls:
   - **Privacy Gate (`PRIVACY`):** Type any sentence with names, places, emails, phone numbers, or prompt-injection tags like `</user_data>` to see what gets caught by regex vs. Presidio NER and how untrusted input gets escaped. Includes preset edge cases — **all-lowercase names/cities** and **Japanese kanji** — so you can see firsthand where an English NER model slips instead of taking my claims at face value.
   - **Hybrid Retrieval (`RETRIEVAL`):** Query the 50-memory benchmark vault (or switch to **`MINE`** to test your own saved memories) and compare **BM25**, **dense semantic**, and **fused RRF** rankings side by side.
3. *(Optional)* Switch to **`CHAT`** to test live multi-action proposals and Approve / Modify / Reject cards.

> **Heads up on free-tier hosting:** The backend runs on a Render free container, so the first request after idle takes ~30–50s to wake up. Some strict browser ad-blockers also flag cross-origin `*.vercel.app` → `*.onrender.com` requests (`ERR_BLOCKED_BY_CLIENT`); pausing the blocker on the app tab fixes it immediately.

## Screenshots

| Tempo Proposals (Approve / Modify / Reject) | Memory Tab (Shareable vs. Device-Only) |
| :---: | :---: |
| ![Tempo proposing areas and habits for approval](docs/images/tempo-proposals.jpg) | ![Local memory lifecycle with shareable and device-only toggles](docs/images/tempo-memory.jpg) |

| Privacy Gate Lab | Hybrid Retrieval Lab |
| :---: | :---: |
| ![Privacy Gate redacting email, phone, and API key with prompt framing](docs/images/lab-privacy.jpg) | ![BM25 vs Dense vs RRF ranking side by side](docs/images/lab-retrieval.png) |

---

## A few tradeoffs (and bugs I hit)

- **Local embeddings instead of an API:** I didn't want to send private user memories to a third-party embedding service just to rank them, or pay a network round-trip on every turn. Running a small local ONNX model with a SHA-256-keyed LRU cache keeps embeddings on-box and cut median retrieval latency from `124.9 ms` down to **`17.1 ms` (~7.3× faster)** on repeated memories.
- **Presidio over a heavier multilingual PII model:** An English-only NER model misses non-English names and struggles with lowercase text. I benchmarked a multilingual zero-shot model (`GLiNER`) to close that gap — it caught more edge cases, but ran ~29× slower on CPU (`1,801.8 ms` vs. `62.6 ms`), used ~3× the memory, and introduced false positives on normal habit text. I kept Presidio (`0/10` false positives) and documented the gaps honestly in the Lab.
- **Unrelated memories tying in ranking:** When combining keyword search and semantic search by rank, an early bug let zero-score keyword non-matches enter the ranking pool, causing unrelated memories to tie with real semantic matches. Filtering out non-matches before fusing ranks fixed it immediately.
- **Cross-provider tool calling quirks:** Early on, forcing the LLM to return one giant JSON blob made casual conversation stiff and brittle. Switching to native tool calling fixed the flow, but live testing surfaced real provider quirks: Groq ignored `parallel_tool_calls: true` (emitting at most 1 action per turn) and hit free-tier 8K TPM limits with large schemas; Gemini rejected Pydantic's metadata `"title"` strings and JSON Schema `const` keywords. Consolidating into a single normalized batch tool (`propose_actions`) solved both across OpenAI-compatible providers.
- **Pre-filtering before ranking:** Dropping the eligibility filter in testing (expired, superseded, and private memories) pushed stale leaks straight to `100.0%`. Safety checks have to run *before* scoring, not as a prompt instruction.
- **Fitting ML inference into 512 MB Docker:** Pre-baking FastEmbed ONNX, `tiktoken`, and spaCy into a non-root Docker image exceeded free-tier RAM with `en_core_web_lg`, so the production image defaults to `en_core_web_sm` while local dev and CI run `en_core_web_lg` (configurable via `SPACY_MODEL`).

---

## Evaluation numbers

I split the evaluation into separate tables instead of rolling everything into one inflated score: deterministic code invariants, ML ranking quality, adversarial privacy, and live LLM behavior. Full methodology, ablations, Presidio vs. GLiNER numbers, and raw JSON output are in **[docs/EVALUATION.md](docs/EVALUATION.md)**.

### Retrieval baselines (50 queries × 50-memory vault, `top_k = 5`)

| Mode | Hit@1 | Recall@5 | MRR | NDCG@5 | Avg. Tokens | Stale Leak |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| Stateless (no memory) | 0.0% | 0.0% | 0.000 | 0.000 | 0.0 | 0.0% |
| Static profile (dump all) | 10.0% | 21.7% | 0.146 | 0.156 | 1,085.0 | 100.0% |
| Flat keyword | 68.0% | 77.3% | 0.744 | 0.719 | 111.7 | 100.0% |
| BM25 (Snowball) + pre-filter | 76.0% | 86.3% | 0.806 | 0.806 | 111.3 | 0.0% |
| **Hybrid RRF (FastEmbed) + pre-filter** | **84.0%** | **93.0%** | **0.879** | **0.881** | **111.1** | **0.0%** |

On paraphrased/synonym queries (`n = 10`), adding local ONNX embeddings jumped `Hit@1` from **`10.0%` → `50.0%`** and `NDCG@5` from `0.300` → `0.645` while still cutting prompt memory tokens by **89.8%** compared to dumping the vault.

### Guardrails & adversarial privacy

| Check | Result | Note |
| :--- | :--- | :--- |
| Stale / private memory isolation | `0/10` stale leaks, `4/4` private blocked | Deterministic pre-filter before ranking |
| Action & memory integrity | `12/12` actions, `8/8` memory cases | Structured inputs, not LLM extraction |
| Standard PII recall (`en_core_web_lg`) | `7/7` (`100.0%`) | Emails, URLs, secrets, phones, capitalized NER |
| Hard PII recall (`en_core_web_lg`) | `4/7` (`57.1%`) | Known gaps: kanji, lowercase entities, spaced spoken phones |
| False positives on normal text | `0/10` (`0.0%`) | Tested so recall isn't gamed by over-redacting |

### Ablation & live LLM snapshot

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

## Stack

- **Frontend:** React 19, TypeScript, Vite, IndexedDB, Web Crypto (`AES-256-GCM`), Tailwind CSS, daisyUI, `react-markdown`.
- **Backend:** Python 3.13, FastAPI, Pydantic, `uv`, `snowballstemmer`, `tiktoken`, FastEmbed (ONNX), Microsoft Presidio + spaCy (`en_core_web_lg` local/CI; `en_core_web_sm` in 512 MB Docker), OpenAI-compatible tool calling (Gemini / Groq), IP-aware rate limiting, Docker, GitHub Actions CI.

## Notes & references

- **[docs/EVALUATION.md](docs/EVALUATION.md)** — full benchmark tables, ablations, Presidio vs. GLiNER experiment, and known misses.
- **[docs/DECISIONS.md](docs/DECISIONS.md)** — my rough running notes and architecture decisions as I built this.
- Ideas borrowed from *LongMemEval* (Wu et al., ICLR 2025), *LoCoMo* (Maharana et al., ACL 2024), *Okapi BM25* (Robertson & Zaragoza, 2009), *Reciprocal Rank Fusion* (Cormack et al., SIGIR 2009), *Mem0*, and the *OWASP Top 10 for LLM Applications*.
