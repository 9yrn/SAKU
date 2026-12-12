# SAKU: Smart Adaptive Knowledge Unit
![Tauri](https://img.shields.io/badge/Tauri-%2324C8DB.svg?style=for-the-badge&logo=tauri&logoColor=white)
![Rust](https://img.shields.io/badge/Rust-%23000000.svg?style=for-the-badge&logo=rust&logoColor=white)
![React](https://img.shields.io/badge/React-%2320232a.svg?style=for-the-badge&logo=react&logoColor=%2361DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-%23007ACC.svg?style=for-the-badge&logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-%23646CFF.svg?style=for-the-badge&logo=vite&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-%2307405E.svg?style=for-the-badge&logo=sqlite&logoColor=white)
![Ollama](https://img.shields.io/badge/Ollama-%23000000.svg?style=for-the-badge&logo=ollama&logoColor=white)

![Tauri](https://img.shields.io/badge/Tauri-%2324C8DB.svg?style=for-the-badge&logo=tauri&logoColor=white)

**Desktop AI companions that run locally, remember your context, and plug into your daily tools.**

SAKU pairs five pixel-art companions with a local Markdown vault, hybrid search (`SQLite FTS5` + vector similarity), read-only personal connectors, and optional live web search inside a native Tauri v2 app with an `Option+Space` quick launcher.

Use your own API key (Google Gemini, OpenAI, Anthropic Claude) or run offline with local Ollama models.

---

## Why SAKU?

- **Local by default:** Your notes, imported emails, vector embeddings, and API keys stay on your machine in a `0600` SQLite WAL database and plain-text Markdown vault. There is no SAKU cloud backend.
- **Five companions + auto-routing:** Switch between Saku (generalist), Mika (planner), Ren (writer), Nori (research), and Kumo (short answers). You can split up to 4 panes side by side, or let Auto-Route pick a companion for each prompt.
- **Organized vault with passcode lock:** Files live in structured folders (`00-inbox/`, `01-daily/`, `02-projects/`, `03-knowledge/`, `04-apps/`, `05-agents/`) with a 30-day `.trash/` recovery folder, PBKDF2 passcode lock, and per-folder AI exclusion.
- **Personal connectors:** Sync read-only IMAPS email, import `.eml`, `.mbox`, or Apple Mail `.emlx` archives, follow RSS/Atom feeds, import browser bookmarks, `.ics` calendars, and web clips, or point SAKU at an existing Obsidian or Logseq vault.
- **Live web lookup without extra keys:** Toggle Web (Auto, On, or Off) per pane to pull live weather (Open-Meteo), web search (DuckDuckGo), and Wikipedia lookups. Web results use `[W1]` citations alongside `[S1]` local vault citations.
- **Local adaptation:** Tracks how interactions go and refines per-companion heuristics and retrieved examples over time without changing your underlying model weights.

---

## Architecture

![SAKU Architecture](docs/diagrams/architecture.svg)

_(Editable Excalidraw source: [docs/diagrams/architecture.excalidraw](docs/diagrams/architecture.excalidraw)_

### How it works under the hood

| Layer                   | Modules                                                | Responsibility                                                                                                                                                                                        |
| :---------------------- | :----------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Desktop UI**          | `src/` (React 18 + TypeScript + Vite)                  | Tabbed and multi-pane chat, 5 customizable 40×40 SVG companions, Vault Explorer, Sources Manager, Settings, and the menu bar Quick SAKU window.                                                       |
| **IPC & Orchestration** | `src-tauri/src/lib.rs`                                 | Routes Tauri commands, runs local RAG and web lookups in parallel (`tokio::join!`), handles multi-companion handoffs, and manages global shortcuts (`Option+Space`).                                  |
| **Hybrid RAG Engine**   | `src-tauri/src/search.rs`                              | Two-stage retrieval (FTS5 candidate pruning + zero-allocation cosine scan), 64-entry query embedding cache, per-doc diversity cap, lost-in-the-middle reordering, and snippet compression.            |
| **Vault & Security**    | `src-tauri/src/vault.rs`, `vault_auth.rs`, `ingest.rs` | Markdown folder tree with filesystem watching (`notify`), PDF extraction (`lopdf`), PBKDF2 passcode lock, AI-excluded folders, and 30-day soft-delete `.trash/`.                                      |
| **Connectors & Web**    | `src-tauri/src/connectors.rs`, `web.rs`                | Read-only IMAPS (`tokio-rustls` + `EXAMINE`/`BODY.PEEK[]`), `.eml`/`.mbox`/`.emlx`, RSS/Atom, `.ics`, Bookmarks, SSRF-checked web fetcher, and automatic OTP/secret scrubbing on import.              |
| **LLM & Learning**      | `src-tauri/src/llm.rs`, `learning.rs`, `db.rs`         | Pooled HTTPS clients (`reqwest`), Anthropic ephemeral prompt caching, Ollama `keep_alive` context sizing, Gemini thinking-budget control, and local ACE playbook updates stored in `0600` SQLite WAL. |

---

## Install the standalone app (end users)

1. Go to the [**Releases**](../../releases) page and download the installer for your OS:
   - **macOS:** `SAKU_<version>_aarch64.dmg` (Apple Silicon) or `x64.dmg` (Intel)
   - **Windows:** `SAKU_<version>_x64-setup.exe` or `.msi`
   - **Linux:** `.AppImage` or `.deb`
2. Install and open SAKU like any other desktop app.
3. On first launch, the setup flow walks you through connecting Ollama locally or adding a Gemini, OpenAI, or Claude API key, picking a companion, and optionally seeding your Context Vault.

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
git clone https://github.com/<your-username>/<your-repo>.git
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
- **Direct API calls:** Prompts go straight from your machine to the provider you choose (`api.openai.com`, `generativelanguage.googleapis.com`, `api.anthropic.com`, or local `127.0.0.1:11434`).
- **Read-only mail import with secret scrubbing:** Email sync uses `EXAMINE` and `BODY.PEEK[]` so messages stay unread, and strips verification codes, OTPs, and auth secrets before indexing.
- **SSRF protection:** Live web fetches block private, loopback, and link-local IP ranges.
