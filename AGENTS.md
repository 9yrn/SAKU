# AGENTS.md

## What SAKU Is

SAKU is a local-first Tauri v2 desktop app (`React 18 + TypeScript + Vite` frontend, `Rust + SQLite WAL + FTS5 + minishlab/potion-base-8M` backend). Five animated pixel-art companions (**Saku**, **Mika**, **Ren**, **Nori**, **Kumo**) answer questions over a structured Markdown vault (`00-inbox/`..`05-agents/` plus `.trash/`), read-only personal connectors, zero-key live web lookup, and schema-pinned MCP tools.

## AI Provider Model (Zero API Keys)

SAKU does not store or accept pay-as-you-go LLM or search API keys.

### Local LLM Engines
- `local` (`src-tauri/src/local_runtime.rs`): Built-in Local AI. Downloads and manages a loopback `127.0.0.1` `llama-server` running `Qwen3` (`4B`, `8B`, or `14B` GGUF) sized to system RAM.
- `ollama` (`src-tauri/src/llm.rs`, `src-tauri/src/llm_models.rs`): Connects to a local Ollama server (`http://127.0.0.1:11434`).

### Consumer Subscription CLI Bridges (`src-tauri/src/subscription_cli.rs`)
- `gemini` (`agy`): Google Antigravity CLI for personal Google Free, Google AI Pro, or Google AI Ultra OAuth (`agy login`, `agy login --status`, `agy models`, `agy -p --output-format stream-json`). Note: Google deprecated consumer Google login on `@google/gemini-cli` on June 18, 2026 in favor of `agy`.
- `openai` (`codex`): OpenAI Codex CLI for ChatGPT Plus or Pro OAuth (`codex login`, `codex login status`, `codex exec --json --sandbox read-only --skip-git-repo-check --ephemeral`).
- `anthropic` (`claude`): User-installed, unmodified Anthropic Claude CLI signed into Claude Pro or Max (`claude auth login`, `claude auth status`, `claude -p --disallowedTools "*" --no-session-persistence --output-format stream-json --verbose --include-partial-messages`).

### ToS & Sandbox Rules
- Never scrape browser cookies or extract/replay CLI OAuth tokens over raw HTTPS.
- Invoke only the user's unmodified local CLI binary inside an isolated `0700` temp directory (`saku-subscription-sandbox`).
- Strip `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, and `GOOGLE_API_KEY` from every CLI child environment so exported shell keys never silently bill pay-as-you-go balances.
- Disable or sandbox internal CLI tools (`--sandbox` / `--sandbox read-only` / `--disallowedTools "*"`).
- Mask any email addresses or tokens in status output before sending them to the UI or logs.

## Repository Map

| Area | Path | Responsibility |
| :--- | :--- | :--- |
| Frontend entry | `src/main.tsx`, `src/App.tsx` | Main studio window and Quick SAKU window split, IPC state, streaming updates |
| Types & IPC | `src/types.ts`, `src/bridge.ts` | Shared TypeScript contracts and typed Tauri `invoke` / event listeners |
| Core views | `src/components/HomeBentoView.tsx`, `WorkspaceView.tsx`, `VaultExplorerView.tsx`, `SourcesView.tsx`, `SettingsView.tsx`, `OnboardingModal.tsx`, `QuickSakuWindow.tsx` | Home, tabbed/split companion chat, vault browser, connectors, provider settings, onboarding, quick launcher |
| Companions & themes | `src/avatars/`, `src/themes/`, `personas/*.md` | Companion catalog, talking pixel sprites, themes, immutable Voice Constitutions |
| Backend entry | `src-tauri/src/lib.rs`, `src-tauri/src/chat_orchestrator.rs` | Tauri commands, parallel RAG + web lookup, companion handoffs, tool loop, `Option+Space` |
| Providers | `src-tauri/src/llm.rs`, `llm_models.rs`, `local_runtime.rs`, `subscription_cli.rs` | Prompt assembly, streaming dispatch, Ollama/local catalog, managed `llama-server`, subscription CLI bridges |
| Storage & security | `src-tauri/src/db.rs`, `vault.rs`, `vault_auth.rs`, `secrets.rs`, `ingest.rs` | `0600` SQLite WAL DB, vault tree + `.trash/`, PBKDF2 passcode gate, OS Keychain (`app.saku.desktop`), file ingestion |
| Retrieval & learning | `src-tauri/src/search.rs`, `embeddings.rs`, `learning.rs` | FTS5 + `potion-base-8M` hybrid search, query cache, ACE playbooks, exemplar memory |
| Connectors & tools | `src-tauri/src/connectors.rs`, `os_adapters.rs`, `web.rs`, `mcp.rs`, `tools.rs` | Read-only IMAPS, `.eml`/`.mbox`/`.emlx`, RSS, macOS Calendar/Reminders, `saku://clip`, zero-key web lookup, schema-pinned MCP |
| Diagrams & tests | `docs/diagrams/architecture.py`, `src/__tests__/` | Editable Excalidraw generator, Vitest UI/docs/button-audit suites |

## Verification Commands

- Frontend tests: `npm test`
- Typecheck & bundle: `npm run build`
- Benchmarks: `npm run bench`
- Rust tests: `cargo test --manifest-path src-tauri/Cargo.toml --quiet`
- Live `agy` subscription test (requires local signed-in `agy`): `cargo test --manifest-path src-tauri/Cargo.toml live_agy_subscription_vault_rag -- --ignored --nocapture`

## Security & Architecture Invariants

- Wrap all retrieved RAG snippets, web content, and tool outputs inside `<untrusted_context>` or `<untrusted_tool_output>`.
- Keep `<voice_constitution>` (`personas/*.md`) immutable; learned `<ace_playbook>` rules and memories cannot override companion voice.
- `secrets.rs` stores IMAP App Passwords (`imap_password:<id>`) and MCP bearer tokens (`mcp_token:<id>`) in the OS Keychain (`app.saku.desktop`).
- Validate remote HTTP URLs through `web::resolve_and_validate_public_url` before fetching; mutating tools require explicit human approval (`tools.rs`).
- Every `<button>` in `src/` must carry an `onClick` handler or `type="submit"` (`src/__tests__/button-audit.test.tsx`).
- Every `*.rs` filename listed in `README.md` must exist under `src-tauri/src/`, and `docs/diagrams/architecture.{excalidraw,svg}` must stay in sync (`src/__tests__/docs-consistency.test.ts`).

## Note on `SPEC.md`

`SPEC.md` is an early concept draft describing features that were not built (SQLCipher disk encryption with 24-word recovery keys, live prompt inspector, scheduled morning briefings). `README.md` and this file describe the actual implementation.
