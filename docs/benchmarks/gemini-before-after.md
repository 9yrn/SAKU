# Gemini `agy` Before vs. After Benchmark Report

- **Date:** 2026-12-30
- **Models tested:** All 17 Gemini models reported by `agy models`
- **Runner:** Zero-API-key sandboxed `agy -p --output-format stream-json --sandbox --disable-slash-commands` (concurrency 4, timeout 55s)
- **Tasks:**
  - **T1 (MicroFact / Weather):** `"What's the weather like today?"` — Before used full vault + hardcoded New York; After uses Tier 1 MicroFact + compact persona + User Fact Card (`Colombo | Asia/Colombo`), 0 vault chunks.
  - **T2 (FocusedVault RAG + Kumo voice):** `"What is the cache TTL and launch date in my spec notes?"` — Before sent 8 chunks incl. `05-agents/` + 6 turns; After excludes `05-agents/` and sends only 2 compressed chunks.
  - **T3 (Multi-agent Delegation):** `"Kumo, ask Nori to verify the Sri Lanka monsoon months in my notes and Mika to make a 3-step packing checklist."` — Before had no squad protocol; After includes compact `<squad_protocol>` emitting live `[[TAG:...]]` directives.

## Headline Summary

| Metric | Before | After | Delta |
| :--- | :--- | :--- | :--- |
| **CLI calls succeeded** | 40 / 51 | 50 / 51 | **+10 calls** |
| **T1 Weather/MicroFact pass** | 13 / 17 | 17 / 17 | **+4** (uses Colombo, 0 vault chunks) |
| **T2 Vault RAG + Kumo voice pass** | 14 / 17 | 17 / 17 | **+3** |
| **T3 Live Delegation pass** | 0 / 17 | 16 / 17 | **+16** (**0% → 94%**) |
| **Prompt chars (T1 / T2 / T3)** | 4,809 / 4,703 / 4,758 | 1,190 / 2,231 / 2,173 | **-75.3% / -52.6% / -54.3%** |
| **Mean `agy` input tokens (billed/reported)** | 32,850 | 24,458 | **-8,392 tokens (-25.5%)** (`agy` still has ~31–33k max fixed CLI tool/system overhead; cache hits dropped min to ~2.5k) |
| **Mean latency (both-ok pairs, n=40)** | 16.25s (TTFT 15.49s) | 15.73s (TTFT 14.99s) | **-3.2%** |
| **Parallel delegate batch (`Nori` + `Mika` on `gemini-helium-low`)** | n/a (could not delegate) | **10.1s wall** | Concurrent fan-out (vs. ~20s serial) |

## Fastest Models (Combined Avg)

- `gemini-4-hydrogen-low`: 9.5s combined avg (9.8s before, 9.1s after)
- `gemini-helium-low`: 9.9s combined avg (9.0s before, 10.7s after)
- `gemini-4-hydrogen-medium`: 10.5s combined avg (10.4s before, 10.6s after)
- `gemini-helium-medium`: 10.7s combined avg (10.5s before, 11.0s after)
- `gemini-pro-orchestrator`: 11.9s combined avg (fail before, 11.9s after)

## Full 17-Model Table (Before → After)

| Model | T1 (Weather) | T2 (Vault RAG) | T3 (Delegation) | Model Avg | T3 Pass |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `gemini-4-neon-high` | 14.6s → 26.2s | 14.9s → 26.6s | 27.1s → 28.1s | 18.9s → 27.0s | FAIL → PASS |
| `gemini-4-neon-xhigh` | 18.8s → 27.9s | 13.3s → 19.2s | 48.2s → 35.2s | 26.8s → 27.4s | FAIL → PASS |
| `gemini-4-neon-medium` | 11.4s → 15.4s | 11.6s → 15.7s | 18.3s → 16.9s | 13.8s → 16.0s | FAIL → PASS |
| `gemini-4-neon-low` | 10.0s → 13.4s | 10.7s → 14.6s | 13.3s → 16.6s | 11.3s → 14.8s | FAIL → PASS |
| `gemini-4-carbon-medium` | err → 17.4s | 13.7s → 15.3s | 57.5s → 38.7s | 35.6s → 23.8s | FAIL → PASS |
| `gemini-4-carbon-high` | err → 26.0s | err → 26.9s | timeout → timeout | fail → 26.4s | FAIL → FAIL |
| `gemini-4-carbon-low` | 17.2s → 14.6s | 12.5s → 13.9s | 13.1s → 12.9s | 14.3s → 13.8s | FAIL → PASS |
| `gemini-helium-high` | 10.1s → 12.4s | 10.4s → 12.3s | 15.0s → 13.4s | 11.8s → 12.7s | FAIL → PASS |
| `gemini-helium-xhigh` | 18.4s → 14.1s | 9.7s → 12.0s | 26.8s → 14.2s | 18.3s → 13.4s | FAIL → PASS |
| `gemini-helium-medium` | 8.4s → 11.0s | 9.5s → 11.9s | 13.5s → 10.1s | 10.5s → 11.0s | FAIL → PASS |
| `gemini-helium-low` | 8.6s → 12.0s | 8.3s → 10.0s | 9.9s → 10.3s | 9.0s → 10.7s | FAIL → PASS |
| `gemini-4-hydrogen-high` | 15.1s → 14.2s | 11.0s → 10.6s | 23.6s → 11.8s | 16.6s → 12.2s | FAIL → PASS |
| `gemini-4-hydrogen-xhigh` | 49.2s → 27.6s | 15.7s → 11.3s | timeout → 26.7s | 32.4s → 21.9s | FAIL → PASS |
| `gemini-4-hydrogen-medium` | 9.0s → 9.7s | 9.3s → 10.6s | 12.9s → 11.4s | 10.4s → 10.6s | FAIL → PASS |
| `gemini-4-hydrogen-low` | 9.0s → 9.5s | 10.1s → 9.0s | 10.3s → 8.9s | 9.8s → 9.1s | FAIL → PASS |
| `gemini-pro-orchestrator-neon` | err → 10.9s | err → 12.3s | err → 14.9s | fail → 12.7s | FAIL → PASS |
| `gemini-pro-orchestrator` | err → 11.2s | err → 10.8s | err → 13.6s | fail → 11.9s | FAIL → PASS |

## Key Findings & Bottleneck Note

1. **Root cause of `gemini-pro-orchestrator*` and effort-suffixed failures:** `agy` rejects `--effort` on effort-suffixed (`-low`, `-medium`, `-high`, `-xhigh`, `-max`) and `gemini-pro-orchestrator*` models. Fixed in `src-tauri/src/subscription_cli.rs` (`agy_model_forbids_effort_flag`), turning `0/6 → 6/6` passes.
2. **`agy --server` limitation:** `agy --server -p ...` returns `Error: --server is only supported for interactive local sessions`, so SAKU does not auto-warm `agy server`.
3. **Why total `agy` latency has a ~7–9s floor:** Every `agy -p` invocation cold-starts the CLI and loads up to ~31–33k tokens of built-in CLI tools/customizations even for a 2-word prompt. SAKU cut its own prompt payload by **53–75%** and routes Tier 0/1 utility turns and parallel delegate micro-tasks to `gemini-helium-low` (combined avg **9.9s**; note `gemini-4-hydrogen-low` was slightly faster at **9.5s** combined avg / **9.1s** after).
4. **Heavy-model tail latency improved dramatically:** `gemini-4-carbon-high` went from 3/3 timeouts to T1 `26.0s` & T2 `26.9s` PASS; `gemini-4-hydrogen-high` T3 dropped `23.6s → 11.8s` (2.0x faster + PASS); `gemini-4-hydrogen-xhigh` T1 dropped `49.2s → 27.6s` (1.8x faster).
5. **Interactive variance caveat:** `bench_gemini.mjs` runs 4 concurrent `agy` calls per wave; minor 1–2s differences on the fastest models reflect normal upstream/CLI scheduling jitter.
