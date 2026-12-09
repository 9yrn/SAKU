# SAKU (Smart Adaptive Knowledge Unit) — Refined Specification (v2)

## 1. Product Overview & Runtime Architecture
- **Name:** SAKU (Smart Adaptive Knowledge Unit)
- **Form Factor:** Local-first macOS desktop application built with **Tauri v2** (Pure Rust core + React/TypeScript UI).
- **Local Storage & Retrieval Engine:** Embedded `SQLite` with `FTS5` (BM25 keyword) + `sqlite-vec` / vector cosine similarity using local embeddings (`Ollama` / deterministic local hashed embeddings fallback), keeping all indexing 100% offline.
- **Core Design Principles:** Transparent user-editable memory, verifiable privacy with hardware/RAM-safe PIN vaults, deterministic personalization, and a calm, modular multi-view interface.

## 2. Hybrid Context & Memory Architecture
- **Layer 1 — Editable Memory & Rules (Structured Profile):**
  - Human-readable Markdown/JSON store holding stable facts, preferences, contacts, and standing rules. Immediately editable/deletable.
  - **Approval-Based Auto-Capture:** When SAKU detects a durable preference or fact in chat, it surfaces a non-intrusive `"Save to Memory?"` pill (with editable preview). SAKU never writes silently to Layer 1.
- **Layer 2 — Synced Source Index (Hybrid RAG Archive) + Override Layer:**
  - Chunked personal sources indexed locally with hybrid BM25 + vector search and Reciprocal Rank Fusion (RRF) weighted by `Recency Bias`.
  - Raw synced records remain immutable/read-only to prevent sync drift. User curation (`exclude`, `redact`, `pin`, `delete`) is stored in a separate **Override Layer** applied at retrieval time.
- **Layer 3 — Live Tool Connectors:**
  - Real-time queries for active calendar, unread email, tasks, or MCP-connected tools (introduced in Phase 2 / Milestone 3).
- **Manual Context Drop Box:**
  - Quick intake zone (drag-and-drop onto UI, Avatar, or Floating Assistant) for text snippets, Markdown, PDFs, receipts, and images, indexed locally without connector setup.
- **Data Sources (Phased):**
  - **Phase 1 (Core):** Local Markdown / Obsidian vault (live Rust file watcher) + Manual Context Drop Box.
  - **Phase 2 (Extended):** Email (IMAP / Gmail BYO OAuth), Calendar (macOS EventKit / CalDAV / Google), Notes/Reminders, and optional MCP connectors.

## 3. Core Functional Requirements
- **Cross-Source Synthesis & Verifiable Inline Citations:** Every factual claim links directly to its exact source chunk (file path + heading/line, dropped item, email thread, or calendar event) with a hover/click preview.
- **Live Prompt Inspector & Override Loop:**
  - Toggleable right-hand inspector panel + per-reply drawer showing exact Layer 1 rules, Layer 2 chunks, and Layer 3 tool outputs passed to the model.
  - Each snippet supports **Prune & Re-run** (regenerates immediately without that chunk) and **Exclude Permanently** (writes an exclusion rule directly into Layer 2's Override Layer).
- **Proactive Briefings:** Local Tauri menu-bar scheduler running morning agenda/priority summaries and evening open-task wrap-ups, delivered via native macOS notifications (with wake-from-sleep catch-up).
- **Backend-Enforced Approval-Gated Write Actions:**
  - Read-only by default. Any external/destructive write action renders an interactive preview card (`Approve`, `Edit`, `Reject`).
  - **Enforcement:** The Rust core blocks execution of any mutating tool unless accompanied by a single-use approval token minted by explicit user UI confirmation (never bypassable by prompt text).

## 4. Privacy, Security & PIN-Locked Context Vault
- **Envelope-Encrypted Isolated Vaults:**
  - Sensitive categories (e.g., *Finance*, *Health*, *Private Notes*) live in **separate encrypted SQLCipher databases** (including their own vectors and FTS indexes)—zero plaintext or embeddings exist outside the encrypted DB while locked.
  - **Key Hierarchy (DEK/KEK):** Each Vault DB is encrypted with a random 256-bit Data Encryption Key (DEK). The DEK is wrapped independently with: (1) an **Argon2id** key derived from the user's PIN, (2) a **24-word Master Recovery Key**, and (3) optionally **macOS Touch ID / Keychain Secure Enclave**. Changing PINs or recovering requires re-wrapping only the DEK.
  - **Memory Hygiene:** Decrypted DEKs are held strictly in Rust session memory wrapped in `zeroize` buffers and wiped automatically on inactivity timeout (configurable 5–15 min), macOS sleep, or app quit.
  - **Brute-Force Protection:** Exponential backoff on failed PIN attempts + recovery via Master Recovery Key.
- **Vault-Local Model Guardrail:**
  - Normal context can use BYOK cloud APIs (Gemini, Claude, OpenAI) or local models.
  - **Vault-scoped queries route strictly to a local model (Ollama / MLX) by default.** Sending unlocked Vault data to a cloud provider requires an explicit per-vault opt-in with a clear warning badge.
- **Two-Tier Vault Triggering (Zero Leakage):**
  - **Explicit (`@vault` / `@finance`):** Pauses immediately and prompts inline for PIN / Touch ID before retrieval.
  - **Soft Domain Match:** A lightweight local keyword/tag check runs normal search first and attaches a non-blocking `"Unlock Finance Vault & re-check?"` inline chip—preventing false-positive PIN popups while keeping Vault contents completely opaque.
- **Ingestion Blocklists & Prompt-Injection Isolation:**
  - User-defined path, glob, sender, and regex blocklists (e.g., `.env`, banking OTPs, private folders) excluded before indexing.
  - All retrieved external/dropped content is wrapped in strict untrusted delimiters (`<untrusted_source id="...">`) separated from system instructions; combined with Rust-enforced write approvals, injected content cannot execute side effects.

## 5. Personalization & Behavior Engine
- **Unified Two-Tier Control Hierarchy:**
  - **Primary Controls (Slash Modes + 4 Behavior Sliders):**
    - **Slash Modes** act as named presets that set the 4 Behavior Sliders + default Model Tier (fast vs. reasoning):
      - `/brief` *(Chief of Staff)* — High Directness, High Proactivity, High Recency, High Rigor · Fast/Mid model.
      - `/think` *(Thought Partner)* — Balanced Directness, Moderate Proactivity, Balanced Recency, Moderate Rigor · Reasoning model.
      - `/deep` *(Analyst)* — Low Directness (thorough), Moderate Proactivity, Full-Archive Recency, Max Rigor · Frontier/Heavy model.
      - `/ghost` *(Pure Utility)* — Max Directness, Zero Proactivity, Balanced Recency, High Rigor · Fast model.
    - **4 Behavior Sliders (0–100):** `Directness`, `Proactivity`, `Recency Bias`, `Rigor / Skepticism`. Adjusting any slider overrides the active preset (marking it `*custom` with 1-click Reset/Save) and deterministically compiles into prompt directives, hybrid-search recency decay, citation strictness, and base temperature.
  - **Collapsed "Advanced" Drawer:** Per-mode model routing override, reasoning effort / thinking budget, and optional raw `temperature` / `max_tokens` overrides.

## 6. UI/UX, Multi-View Architecture & Design System
- **Unified Multi-View Desktop Shell:**
  - **Floating Left Navigation Rail:** Pill-rounded detached rail toggling between **Expanded Dark Rail** (icon badges + status card) and **Compact Icon-Only Rail** (high-contrast active indicator + profile badge).
  - **Views:**
    1. **Home (Bento Companion Dashboard):** Personalized greeting, quick actions, upcoming reminders/schedule, recent chats, calendar & progress widgets, and dashed `+ Add` card.
    2. **Chat (Minimalist Workspace) + Toggleable Inspector:** Clean rounded message stream, inline citation pills, embedded rich mini-cards, floating pill composer, and a toggleable right-side Live Prompt Inspector / Context & Tools drawer.
    3. **Sources & Drop Box (M1) -> Memory & Vault (M2):** Layer 1 Markdown/Rules editor, Layer 2 Index & Override manager, Drop Box queue, and Vault lock/key settings.
    4. **Settings & Themes:** Model routing, ingestion blocklists, JSON theme manager, density toggle, and font pickers.
  - **Compact Floating Assistant (M2):** Global macOS hotkey (`Cmd+Shift+Space`) frameless Tauri overlay for instant quick questions and drag-and-drop Context Drop Box capture from any app.
- **Token-Driven JSON Theme System (Import/Export):**
  - **Preset 1 — SAKU Obsidian / Lavender *(Default)*:** Deep obsidian-slate surfaces with luminous lavender-violet accents.
  - **Preset 2 — Soft Light (Warm Bento):** Warm off-white canvas, crisp white floating cards, dark charcoal rail, warm coral-orange accents.
  - **Preset 3 — Matte Dark (Vibrant Bento):** Deep matte charcoal canvas, elevated dark-gray cards, bright lime-green indicators, electric-blue feature cards.
  - **Customization:** Layout density toggle (`compact` / `spacious`), optional mode-reactive accent tint, and independent UI/prose/mono font pickers (M2/M3).

## 7. Minimalist Interactive Avatar
- **Brand-Unified SVG Component (`32px–44px`):** Bound to active theme tokens in the chat header and floating launcher, respecting `prefers-reduced-motion` (opacity/color transitions only).
- **Skins:**
  - **Sigil *(Default — M1)*:** The **4-point SAKU star** as the living inner core surrounded by 3 segmented orbit arcs representing *Memory (L1)*, *Synced Sources (L2)*, and *Live Tools (L3)*.
  - **Matrix *(M2/M3)*:** Minimal 3×3 micro-dot grid lighting up in state patterns.
  - **Ink Drop *(M2/M3)*:** Fluid monochrome contour-morphing shape.
- **Visual State Machine:** `Idle`, `Listening/Typing`, `Context Retrieval`, `Generating`, `Vault Locked / PIN Required`, `Drop Zone Active`, `Error/Blocked`.
- **Direct Interactions:** Hover (compact status pill: mode, model, vault/index state), Click (quick Slash Mode + 4-slider popover), Right-Click / Long-Press (instant Vault lock/unlock or pinned shortcut), Drag-and-Drop (ingests directly into Context Drop Box).

## 8. Implementation Milestones (Lean Vertical-Slice Rollout)
- **Milestone 1 — Core Local Engine & Vertical Slice:**
  - Tauri v2 + Rust core (`SQLite` + `FTS5` + local embeddings + cosine similarity) + React/TS shell.
  - Phase 1 ingestion: Local Markdown / Obsidian folder watcher + Manual Context Drop Box (text, MD, PDF) + ingestion blocklist.
  - Streaming BYOK LLM client (OpenAI/Anthropic/Gemini + Ollama local) with Unified Slash Modes + 4 Behavior Sliders + collapsed Advanced overrides.
  - Multi-view shell (Home Bento skeleton + Focused Chat + Floating Left Rail) with 3 JSON theme presets (`Obsidian/Lavender`, `Warm Bento`, `Matte Dark`) and **Sigil** SVG avatar (4-point star core + state machine).
  - Clickable inline source citations.
- **Milestone 2 — Editable Memory, Vault Security & Power Workflows:**
  - Layer 1 Editable Memory & Rules UI + `"Save to Memory?"` approval pills.
  - Toggleable right-side **Live Prompt Inspector** with `Prune & Re-run` and `Exclude Permanently` → Layer 2 Override Layer.
  - Isolated **PIN Vault** (`SQLCipher` + `Argon2id` DEK/KEK + 24-word Recovery Key + Touch ID + `zeroize` auto-lock), Vault-Local Model Guardrail, and two-tier `@vault` / soft-chip unlock UX.
  - **Global Hotkey Floating Assistant** + `Matrix` & `Ink Drop` avatar skins + density/font customization.
- **Milestone 3 — Multi-Source Daily Driver:**
  - Phase 2 connectors: Email (IMAP/Gmail), Calendar (EventKit/CalDAV/Google), Tasks/Notes, and optional MCP bridge.
  - Embedded rich mini-cards inside chat replies + full Home Bento dashboard widgets.
  - Rust-enforced **Approval-Gated Write Actions** (interactive preview cards with single-use UI approval tokens).
  - Proactive morning/evening briefings via menu-bar scheduler + macOS notifications, plus optional voice input.
