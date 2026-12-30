# SAKU: Smart Adaptive Knowledge Unit
![Tauri](https://img.shields.io/badge/Tauri-%2324C8DB.svg?style=for-the-badge&logo=tauri&logoColor=white)
![Rust](https://img.shields.io/badge/Rust-%23000000.svg?style=for-the-badge&logo=rust&logoColor=white)
![React](https://img.shields.io/badge/React-%2320232a.svg?style=for-the-badge&logo=react&logoColor=%2361DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-%23007ACC.svg?style=for-the-badge&logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-%23646CFF.svg?style=for-the-badge&logo=vite&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-%2307405E.svg?style=for-the-badge&logo=sqlite&logoColor=white)
![Ollama](https://img.shields.io/badge/Ollama-%23000000.svg?style=for-the-badge&logo=ollama&logoColor=white)

**Desktop AI companions that run locally, remember your context, and plug into your daily tools.**

SAKU pairs five animated pixel-art companions with a local Markdown vault, hybrid keyword + semantic search (`SQLite FTS5` + pure-Rust `potion-base-8M` embeddings), read-only personal connectors, MCP tool support, and optional live web search inside a responsive Tauri v2 app (`640×540` split-screen up to fullscreen) with an `Option+Space` quick launcher.

Run completely offline with 1-click Built-in Local AI (`Qwen3` via managed `llama-server`) or Ollama, or connect your existing consumer AI subscriptions via locally installed official CLIs (`agy`, `codex`, `claude`) with zero API keys.

---

## Why SAKU?

- **Zero-key Local AI + Consumer Subscription CLIs:** Install on-device `Qwen3` (`4B`, `8B`, or `14B` GGUF, matched to your system RAM) with one click, connect local Ollama models, or bridge to your signed-in local `agy` (Google Free/AI Pro/Ultra), `codex` (ChatGPT Plus/Pro), or `claude` (Claude Pro/Max) CLI inside a sandboxed temp directory with API-key env vars stripped.
- **Adaptive task-effort routing & tool recovery:** A deterministic 7-category router (`classify_task_plan`) classifies every turn (`Casual` through `Deliverable`, `Research`, and `ToolWorkflow`) to scale thinking effort, token ceiling, and `0`–`5` tool hops. Browser snapshots skip nav/sidebar chrome straight to main content, while `<tool_recovery>` hints, duplicate-call loop breaking, and a 1-shot surrender guardrail prevent agents from giving up on blank scrapes.
- **Five companions + capability-bundle Voice Constitutions:** Switch between **Saku** (Everyday All-Rounder), **Mika** (Action Planner & Coordinator), **Ren** (Creative Spark & Reframer), **Nori** (Research Nerd & Evidence Auditor), and **Kumo** (Calm Minimalist Distiller). Each companion follows an immutable Voice Constitution (`personas/*.md`) with explicit solo strengths, delegation triggers, and verbatim accuracy rules, animates its mouth only while streaming spoken output, and supports tabbed chat, up to 4 split panes, or Auto-Route.
- **Model Picker, 6 WCAG-AA themes & 7 custom Dock icons:** Formatted dash-free model picker with active-provider auto-filtering, floating Thinking effort submenu, and Refresh (`↻`) button; 6 WCAG-AA themes (including **Warm Paper**, **Retro Terminal**, and **Cobalt Studio**); and 7 transparent 512×512 custom app/Dock icons (**Default**, **Light**, **Chat**, **Lavender**, **Prism**, **Glossy**, **Terminal**) selectable in Onboarding and Settings.
- **Responsive Studio UI & session summaries:** Adapts smoothly from compact `640×540` windows to fullscreen with spring-animated controls (`FluidTabs`, `QuickSwitcher`, `CopyConfirmButton`), a dedicated Local Context Tray in Vault, automatic + 1-click conversation session summaries (filtering out casual greetings), and the `Option+Space` menu bar Quick SAKU window.
- **Organized vault with passcode lock:** Files live in structured folders (`00-inbox/`, `01-daily/`, `02-projects/`, `03-knowledge/`, `04-apps/`, `05-agents/`) with a 30-day `.trash/` recovery folder, PBKDF2 passcode lock, and per-folder AI exclusion.
- **Persistent MCP app connections & personal connectors:** Persistent stdio session pooling and Streamable HTTP MCP support (`Mcp-Session-Id` + SSE), auto-detected Obsidian, Chrome DevTools, Figma Dev Mode, and Git presets, inline 180s human-in-the-loop approval waiter, and unified built-in tools (`search_vault`, `web_search`, `fetch_url`, `save_vault`) exposed to subscription CLIs. Also syncs read-only IMAPS email, `.eml`/`.mbox`/`.emlx` archives, macOS Calendar & Reminders, `saku://clip` clips, RSS/Atom feeds, `.ics` calendars, and browser bookmarks.
- **Live web lookup without extra keys:** Toggle Web (Auto, On, or Off) per pane to pull live weather (Open-Meteo), web search (DuckDuckGo), and Wikipedia lookups. Web results use `[W1]` citations alongside `[S1]` local vault citations.
- **Local adaptation:** Updates per-companion ACE/RACE playbooks and automatic untainted execution lessons locally while preserving each companion's voice without modifying base model weights.

---

## Architecture

![SAKU Architecture](docs/diagrams/architecture.svg)

_(Editable Excalidraw source: [docs/diagrams/architecture.excalidraw](docs/diagrams/architecture.excalidraw))_

### How it works under the hood

| Layer                   | Modules                                                                                | Responsibility                                                                                                                                                                                                                       |
| :---------------------- | :------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Desktop UI**          | `src/` (React 18 + TypeScript + Vite + Motion)                                         | Responsive Studio views (Home, Tab/Split Workspace, Vault, Sources, Settings), `FluidTabs`, `QuickSwitcher`, `CopyConfirmButton`, talking 40×40 SVG companions, and the menu bar Quick SAKU window.                                 |
| **IPC & Orchestration** | `src-tauri/src/lib.rs`, `chat_orchestrator.rs`, `tools.rs`                               | Adaptive 7-category task-effort router, parallel RAG and web lookups (`tokio::join!`), multi-companion handoffs, `0`–`5` tool hops with dead-end loop guard, inline 180s approval waiter, and `Option+Space`.                   |
| **LLM, Local & CLI**    | `src-tauri/src/llm.rs`, `llm_models.rs`, `local_runtime.rs`, `subscription_cli.rs`, `learning.rs`, `personas/*.md` | Managed `127.0.0.1` `llama-server` for `Qwen3` GGUF, local Ollama streaming, sandboxed subscription CLI bridges (`agy`, `codex`, `claude`), capability-bundle Voice Constitutions, and untainted ACE/RACE execution lessons. |
| **Hybrid RAG Engine**   | `src-tauri/src/search.rs`, `embeddings.rs`                                             | Two-stage retrieval (FTS5 candidate pruning + zero-allocation cosine scan over `minishlab/potion-base-8M` or hash fallback), 64-entry query cache, per-doc diversity cap, lost-in-the-middle reordering, and snippet compression.      |
| **Vault & Storage**     | `src-tauri/src/vault.rs`, `vault_auth.rs`, `secrets.rs`, `ingest.rs`, `db.rs`          | Structured Markdown vault with live file watching (`notify`), PDF extraction (`lopdf`), PBKDF2 passcode lock, OS Keychain secret store (`app.saku.desktop`), 30-day `.trash/`, session summaries, and `0600` SQLite WAL storage.     |
| **Connectors, OS & MCP**| `src-tauri/src/connectors.rs`, `os_adapters.rs`, `web.rs`, `mcp.rs`                    | Persistent stdio and Streamable HTTP MCP session pool, external app auto-detection (Obsidian, Chrome DevTools, Figma, Git), read-only IMAPS (`tokio-rustls` + `EXAMINE`/`BODY.PEEK[]`), `.eml`/`.mbox`/`.emlx`, macOS Calendar & Reminders sync, `saku://clip`, RSS/Atom, `.ics`, Bookmarks, SSRF-checked web fetcher, and OTP/secret scrubbing. |

---

## Benchmarks (v1.1.0)

- **Live 6-task agent competency benchmark** (`agy` / `gemini-helium-low`, `src-tauri/tests/` integration suite): Baseline **`67/100`** → Iter 1 **`94/100`** → After **`100/100`** (empty-scrape recovery `3/25 → 25/25`, tool-backed research `14/20 → 20/20`, ACE learning `5/10 → 10/10`).
- **Live persistent MCP warm call latency (p50):** `0.1 ms` (Node baseline), `0.4 ms` (Obsidian, 14 tools), `2.5 ms` (Chrome DevTools, 38 tools).

---

## Install the standalone app (end users)

1. Go to the [**Releases**](../../releases) page and download the installer for your OS:
   - **macOS:** `SAKU_<version>_aarch64.dmg` (Apple Silicon) or `x64.dmg` (Intel)
   - **Windows:** `SAKU_<version>_x64-setup.exe` or `.msi`
   - **Linux:** `.AppImage` or `.deb`
2. Install and open SAKU like any other desktop app.
3. On first launch, the onboarding flow walks you through enabling 1-click Built-in Local AI (`Qwen3`), connecting Ollama locally, or linking a signed-in consumer subscription CLI (`agy`, `codex`, or `claude`), picking a companion, and optionally seeding your Context Vault.

> **macOS Gatekeeper note (unsigned builds):**
> Until releases are signed with an Apple Developer ID, macOS may warn that SAKU is from an unidentified developer. Right-click `SAKU.app` in `/Applications` → **Open** (or run `xattr -cr /Applications/SAKU.app` once in Terminal) to open it normally.

---

## Build the standalone app from source

Use this if you want to build a production installer locally instead of running in dev mode.

### Prerequisites

- **Node.js** `18+` and **npm**
- **Rust toolchain** (`rustup`, `cargo`, stable `1.77+`)
- **Tauri v2 OS dependencies:**
  - **macOS:** Xcode Command Line Tools (`xcode-select --install`)
  - **Windows:** Microsoft C++ Build Tools + WebView2
  - **Linux (Debian/Ubuntu):** `libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev`

### Build steps

```bash
git clone https://github.com/9yrn/SAKU.git
cd SAKU

# 1. Install frontend dependencies
npm install

# 2. Build frontend + compile the standalone native app & installer
npm run tauri build
```

Find your app and installer in:

- **macOS:** `src-tauri/target/release/bundle/macos/SAKU.app` and `src-tauri/target/release/bundle/dmg/`
- **Windows:** `src-tauri/target/release/bundle/msi/` and `nsis/`
- **Linux:** `src-tauri/target/release/bundle/appimage/` and `deb/`

---

## Local development & verification

```bash
# Run the desktop app in live-reload development mode (maintainers only)
npm run tauri dev

# Frontend unit & UI interaction tests (Vitest)
npm test

# Context & companion benchmarks
npm run bench

# Frontend typecheck + production bundle check
npm run build

# Rust backend unit & integration tests
cargo test --manifest-path src-tauri/Cargo.toml
```

---

## Privacy & security model

- **No telemetry:** SAKU does not send analytics or chat history to any developer-controlled server.
- **OS Keychain & local storage:** IMAP App Passwords and MCP bearer tokens are stored in the OS Keychain (`app.saku.desktop`, migrating legacy SQLite entries). SAKU stores zero LLM or search API keys. Vault metadata, embeddings, playbooks, and session summaries stay in a `0600` SQLite WAL database.
- **Direct local & CLI execution:** Prompts run on-device (`llama-server` on `127.0.0.1`, Ollama on `127.0.0.1:11434`) or through your own signed-in CLI (`agy`, `codex`, or `claude`) invoked inside an isolated `0700` temp directory with API-key env vars removed. External runtime/model downloads from GitHub (`ggml-org/llama.cpp`) or Hugging Face (`Qwen/*-GGUF`, `minishlab/potion-base-8M`) only occur when you explicitly install Built-in Local AI or Smart Semantic Search.
- **Read-only mail & import scrubbing:** Email sync uses `EXAMINE` and `BODY.PEEK[]` so messages stay unread, and scrubs verification codes, OTPs, API keys, and auth tokens before indexing (`ingest.rs` and clipboard sanitization).
- **SSRF & tool approval gates:** Live web fetches and `saku://clip` URLs block private, loopback, and link-local IP ranges, and non-read-only MCP tool invocations pause for explicit user approval.
