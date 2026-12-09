# TDD Evidence Report: SAKU Overhaul (Phases 1 & 2)

## Source Plans
1. **Phase 1**: Apple HIG UI/typography overhaul, guided onboarding, unified provider key & live model discovery, 5 SVG character avatars + DiceBear-style studio, and 1–4 pane multi-agent workspace with Shared Local Context.
2. **Phase 2**: Tabbed workspace default (`✨ Auto` + open friend tabs) with split-grid toggle in Settings, adaptive `requestAnimationFrame` stream gliding (`useSmoothStream`), 5 Markdown persona profiles (`personas/*.md`, `leo` renamed to `ren`), persistent Agent Growth (`agent_growth` SQLite + `<vault>/growth/<id>.md`), friendless `✨ Auto` routing, structured `context-vault` + Everyday App Connectors, Cosmic Orbit app icon (`app-icon.svg`), playful UI polish, and executable Dev Benchmarks.

## User Journeys Covered
1. **First-Run Onboarding & Provider Model Discovery**: New users (`onboarding_completed: false`) are guided through 4 steps (Welcome & Name -> Starter Friend & Avatar Look -> Provider Key Verification & Live Model Fetch -> Optional Folder/Sample Note), saving `onboarding_completed: true`.
2. **Unified Settings (Providers, Models, Avatars, Fonts, Workspace Layout, Personas & Benchmarks)**: Users configure providers, switch between `tabs` (default) and `split` workspace layouts, inspect live Markdown persona specs + XP/levels, and run executable Dev Benchmarks directly from Settings.
3. **Tabbed + Split Multi-Pane Workspace & Streamlined Generation**: Users default to a clean tab bar (`✨ Auto` + open friend tabs) with `requestAnimationFrame` stream smoothing (`useSmoothStream`), per-pane/tab model switching, inline **Growth & Memory** teaching drawer, and optional 1–4 split panes + "Ask All".
4. **Friendless `✨ Auto` Routing**: Users prompt without picking a friend (in `✨ Auto` tab or Home Quick Auto-Ask bar); SAKU classifies task intent across Saku (everyday generalist), Ren (creative), Nori (research & reports), Mika (planning/checklists), and Kumo (minimalist utility), displaying an `"Auto-picked <Name>"` badge.
5. **Structured Local Context Vault & Everyday App Connectors**: Auto-scaffolded `context-vault/{inbox,daily,projects,apps/{web-clips,calendar,chat-exports},growth}` with category filter pills (`All`, `Inbox`, `Daily`, `Projects`, `Connected Apps`) plus Obsidian/Logseq auto-detect, Web URL clipper, `.ics` calendar parser, chat/Notion/bookmark importer, code repo docs connector, and inbox/daily capture.

## RED -> GREEN Summary
- **Rust Backend (`src-tauri/src/`)**:
  - **Phase 1 RED -> GREEN**: Added compile-time failing unit tests in `db.rs`, `search.rs`, and `llm.rs`, then implemented backward-compatible `RoutingConfig::resolve_active_model`, `ContextScope`, `hybrid_search_scoped`, viable-model filtering (`parse_provider_models`, `is_viable_chat_model`), PDF byte extraction, and provider verification/disable commands.
  - **Phase 2 RED -> GREEN**: Added unit tests in `src-tauri/src/vault.rs` for `classify_task_agent`, `load_persona_markdown` + `leo -> ren` migration, `record_agent_interaction` / `sync_growth_markdown` / `<agent_growth_memory>` XML escaping, `parse_ics_to_markdown` / `html_to_clean_markdown` / `scaffold_context_vault`, and `run_dev_benchmarks`. Implemented `vault.rs`, `agent_growth` SQLite persistence in `db.rs`, persona + growth prompt injection in `llm.rs`, and 10 new Tauri IPC commands in `lib.rs`.
- **Frontend Domain, Benchmarks, UI & Integration (`src/`)**:
  - **Phase 1 RED -> GREEN**: Implemented 3 WCAG AA-verified Apple HIG themes, 4 font presets, `CharacterAvatar.tsx`, `AvatarStudio.tsx`, `MarkdownMessage.tsx`, `OnboardingModal.tsx`, `LocalContextMenu.tsx`, and initial `WorkspaceView.tsx`.
  - **Phase 2 RED -> GREEN**: Added failing benchmark test (`src/__tests__/benchmarks.test.ts`), `ren` + `normalizeAvatarId("leo")` assertions (`src/__tests__/avatars-and-markdown.test.tsx`), and full Tabbed Workspace + `✨ Auto` + Growth Teach + Web Clipper + Dev Benchmarks integration assertions (`src/__tests__/workspace-and-onboarding.test.tsx`). Implemented `useSmoothStream.ts`, Tabbed `WorkspaceView.tsx`, Home Squad/Auto-Ask (`HomeBentoView.tsx`), Structured Vault & Connectors (`SourcesView.tsx`), Persona/Growth/Benchmarks Settings (`SettingsView.tsx`), Cosmic Orbit icon (`src-tauri/app-icon.svg` -> `src-tauri/icons/*`), and resolved 4 strict `tsc --noEmit` typing checks.

## Test & Verification Matrix

| # | Guarantee | Target | Type | Result | Command |
|---|-----------|--------|------|--------|---------|
| 1 | `RoutingConfig` deserializes, purges cached TTS models, & heals selected models | `src-tauri/src/db.rs` | unit | PASS | `cargo test --manifest-path src-tauri/Cargo.toml` |
| 2 | `hybrid_search_scoped` & recency bias work correctly | `src-tauri/src/search.rs` | unit | PASS | `cargo test --manifest-path src-tauri/Cargo.toml` |
| 3 | `is_viable_chat_model` / `parse_provider_models` / probe classifier filter non-chat variants | `src-tauri/src/llm.rs` | unit | PASS | `cargo test --manifest-path src-tauri/Cargo.toml` |
| 4 | `compile_system_prompt_full` injects Markdown personas & escapes `<agent_growth_memory>` / `<shared_project_context>` | `src-tauri/src/llm.rs` & `vault.rs` | unit | PASS | `cargo test --manifest-path src-tauri/Cargo.toml` |
| 5 | `classify_task_agent` routes intents across all 5 specialists & `leo -> ren` migrates cleanly | `src-tauri/src/vault.rs` | unit | PASS | `cargo test --manifest-path src-tauri/Cargo.toml` |
| 6 | `record_agent_interaction` deduplicates learned memories, increments XP, & writes `growth/<id>.md` | `src-tauri/src/vault.rs` & `db.rs` | unit | PASS | `cargo test --manifest-path src-tauri/Cargo.toml` |
| 7 | `.ics` calendar parser, HTML-to-Markdown stripper, & `context-vault` scaffolding/categories work | `src-tauri/src/vault.rs` & `db.rs` | unit | PASS | `cargo test --manifest-path src-tauri/Cargo.toml` |
| 8 | Rust `run_dev_benchmarks` meets `chunks_per_sec > 0`, `search_p95_ms < 250`, `router_accuracy_pct >= 90` | `src-tauri/src/vault.rs` | bench/unit | PASS | `cargo test --manifest-path src-tauri/Cargo.toml` |
| 9 | All 3 built-in themes + mode-reactive accents pass WCAG AA (`>= 4.5:1`) & citation pills render | `src/__tests__/saku.test.tsx` | unit | PASS | `npm test` |
| 10 | 5 friends (`saku`, `mika`, `ren`, `nori`, `kumo`), `normalizeAvatarId("leo") === "ren"`, SVG portraits, & `MarkdownMessage` | `src/__tests__/avatars-and-markdown.test.tsx` | unit | PASS | `npm test` |
| 11 | Frontend Auto-Router benchmark classifies across all 5 specialists with >= 90% accuracy under 5ms | `src/__tests__/benchmarks.test.ts` | bench | PASS | `npm run bench` |
| 12 | Onboarding, Settings provider discovery & model switch propagation, Split multi-pane + Shared Context, Tabbed `✨ Auto` + Growth Teach + Web Clipper + Dev Benchmarks | `src/__tests__/workspace-and-onboarding.test.tsx` | integration | PASS | `npm test` |
| 13 | TypeScript check, Vite production bundle, & Tauri Rust binary check (with Cosmic Orbit icons) | `tsc --noEmit && vite build` / `cargo check` | build | PASS | `npm run build` / `cargo check --manifest-path src-tauri/Cargo.toml` |

## Latest Observed Counts
- `npm test`: **4 test files passed, 13 tests passed**
- `npm run bench`: **1 test file passed, 1 benchmark suite passed**
- `npm run build`: **`tsc --noEmit` (0 errors) + `vite build` (`dist/` bundled cleanly)**
- `cargo test --manifest-path src-tauri/Cargo.toml -- --nocapture`: **17 passed, 0 failed, 1 ignored** (`live_db_gemini_key_fetch_and_multiturn_switch_smoke`)
- `cargo check --manifest-path src-tauri/Cargo.toml`: **0 errors**

## Known Gaps
- `llm::tests::live_db_gemini_key_fetch_and_multiturn_switch_smoke` remains `#[ignore]` by default so offline CI/automated runs remain deterministic without network calls or live local API keys.
- Live third-party web clipping HTTP fetches (`connect_web_url`) and external Obsidian/Logseq directory scanning (`detect_everyday_sources`) were tested via deterministic unit parsers (`html_to_clean_markdown`, `parse_ics_to_markdown`, `scaffold_context_vault`) and mocked frontend IPC rather than hitting live external websites in automated tests.
- Interactive desktop window rendering (`npm run tauri dev`) on macOS was not visually launched/clicked in this headless verification pass.
