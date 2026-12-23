<p align="center">
  <img src="public/cadence-banner.png" alt="Cadence: Find your rhythm. A calm daily planner that rewards showing up. Track habits, plan your day, and see your progress over time. No download. No account." width="800" />
</p>

<p align="center">
  <a href="https://cadence-sigma-plum.vercel.app/Cadence_Demo.html"><strong>Open App</strong></a> ·
  <a href="https://cadence-sigma-plum.vercel.app/">Demo</a> ·
  <a href="docs/EVALUATION.md">Evaluation Report</a> ·
  <a href="docs/DECISIONS.md">Notes & Decisions</a>
</p>

<p align="center">
  <img src="https://github.com/abhinotnow/cadence/actions/workflows/ci.yml/badge.svg" alt="CI" />
</p>

---

## Why I built this

This is Cadence — a small local-first habit tracker to help you find a rhythm in your life. It started because I was annoyed with existing habit trackers: either they were missing features I actually wanted, or they locked the basic useful stuff behind subscriptions. I just wanted something clean, minimal, ridiculously easy to maintain, with no subscriptions, where I actually own and control my data.

Later, it branched off into **Tempo**. The inspiration was ChatGPT's integration with Hevy — an app I love and use every single day. Right now it feels like every app has AI slapped onto it as something revolutionary, and when you look under the hood it just replaces the stuff that already worked and makes the app noisier. That Hevy integration showed me the opposite: AI can be a small, optional, genuinely useful layer on top of a product that already stands on its own.

So that's what I tried to build here. Working on Tempo pulled me into a bunch of problems I hadn't really touched before: keeping user data private around LLMs, context engineering, personalized RAG and adaptive memory, tool calling, and figuring out how to evaluate any of it honestly instead of trusting a single synthetic "100%".

---

## How it fits together

Cadence Core works 100% offline with zero backend. Tempo lives completely outside it as a stateless FastAPI service (no server-side DB, no PII stored at rest). The browser owns everything and only sends what you opt to share. Nothing edits your tracker until you explicitly approve it.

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

### How Tempo remembers and adapts

- **Adaptive personal memory (in your browser):** Memories aren't just dumped into a forever-list. They separate short-term constraints (e.g., an injury this week) from long-term preferences, gate low-confidence saves, avoid duplicates, link updates (`superseded`) when goals change, expire automatically, and let you toggle sharing per memory in the **MEMORY** tab.
- **Deterministic reflection:** Before calling the LLM, the backend computes your completion rates, missed time windows, and past approve/reject feedback strictly in Python code. That compact summary gets fed into context so Tempo can plan around how your week has *actually* been going instead of asking an LLM to do math.

---

## Try the Lab (no API key needed)

If you want to poke at the system yourself and try to break it, enable **Tempo AI** during onboarding (or in **Settings → Tempo AI**) and go to **`Tempo` → `LAB`**. It runs straight against the real backend privacy and retrieval pipeline with zero LLM calls:

- **Privacy Gate (`PRIVACY`):** Type any sentence with names, places, emails, phone numbers, or prompt-injection tags like `</user_data>` to see what gets caught by regex, what gets caught by NER, and how untrusted input gets escaped. It also includes preset edge cases — like all-lowercase names/cities and Japanese kanji — so you can see firsthand where an English NER model slips instead of taking my claims at face value.
- **Hybrid Retrieval (`RETRIEVAL`):** Search the 50-memory benchmark vault (or switch to **`MINE`** to test your own saved memories) and inspect **BM25**, **dense semantic**, and **fused RRF** rankings side by side.

## Screenshots

| Tempo Proposals (Approve / Modify / Reject) | Memory Tab (Shareable vs. Device-Only) |
| :---: | :---: |
| ![Tempo proposing areas and habits for approval](docs/images/tempo-proposals.jpg) | ![Local memory lifecycle with shareable and device-only toggles](docs/images/tempo-memory.jpg) |

| Privacy Gate Lab | Hybrid Retrieval Lab |
| :---: | :---: |
| ![Privacy Gate redacting email, phone, and API key with prompt framing](docs/images/lab-privacy.jpg) | ![BM25 vs Dense vs RRF ranking side by side](docs/images/lab-retrieval.png) |

---

## A few tradeoffs (and bugs I hit)

- **Local embeddings instead of an API:** I didn't want to send private user memories to a third-party embedding service just to rank them, or pay a network round-trip on every turn. Running a small local ONNX model with a bounded cache (keyed by SHA-256 hashes instead of raw text) keeps embeddings on-box and cut median retrieval latency from `124.9 ms` down to **`17.1 ms` (~7.3× faster)** on repeated memories.
- **Presidio over a heavier multilingual PII model:** An English-only NER model misses non-English names and struggles with lowercase text. I tried a multilingual zero-shot model (`GLiNER`) to close that gap — it caught more edge cases, but ran ~29× slower on CPU, used ~3× the memory, and introduced false positives on normal habit text. I kept Presidio (`0/10` false positives) and documented the gaps honestly in the Lab.
- **Unrelated memories tying in ranking:** When combining keyword search and semantic search by rank, an early bug let zero-score keyword non-matches enter the ranking pool. That caused completely unrelated memories to tie with real semantic matches. Filtering out non-matches before fusing ranks fixed it immediately.
- **Moving off forced JSON mode (and single-tool-call limits):** Early on, forcing the LLM to return one giant strict JSON blob made casual conversation stiff and brittle. Switching to native tool calling fixed the flow, but testing revealed our default model only returned one action per turn even when asked for four. Wrapping actions into a single batch tool (`propose_actions`) solved it across any OpenAI-compatible model, while deterministic checks and user approval still guard every change.
- **Pre-filtering before ranking:** When I dropped the eligibility filter in testing (expired, superseded, and private memories), stale leaks jumped straight to `100.0%`. Safety checks have to run *before* scoring, not as a hopeful instruction in the prompt.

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

## What Cadence Core does

- Check-in or numeric habits with optional targets, schedules, and skip days.
- Standalone or habit-linked tasks in **List**, **Cards**, or **Deck** view.
- History and consistency breakdowns in **Metrics**.
- Optional **AES-256-GCM** passphrase lock (encrypts Tempo's local memories and chats too).
- Encrypted backups and peer-to-peer sync between devices. No account needed.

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

Tests, build & evals:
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

- **Frontend:** React 19, TypeScript, Vite, IndexedDB, Tailwind CSS, daisyUI, `react-markdown`.
- **Backend:** Python 3.13, FastAPI, Pydantic, `uv`, `snowballstemmer`, `tiktoken`, FastEmbed (ONNX), Microsoft Presidio + spaCy (`en_core_web_lg`), OpenAI-compatible tool calling (Groq default), Docker, GitHub Actions CI.

## Notes & references

- **[docs/EVALUATION.md](docs/EVALUATION.md)** — full benchmark tables, ablations, Presidio vs. GLiNER experiment, and known misses.
- **[docs/DECISIONS.md](docs/DECISIONS.md)** — my rough running notes and architecture decisions as I built this.
- Ideas borrowed from *LongMemEval* (Wu et al., ICLR 2025), *LoCoMo* (Maharana et al., ACL 2024), *Okapi BM25* (Robertson & Zaragoza, 2009), *Reciprocal Rank Fusion* (Cormack et al., SIGIR 2009), *Mem0*, and the *OWASP Top 10 for LLM Applications*.
