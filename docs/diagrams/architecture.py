import os
import sys
from pathlib import Path

SKILL_SCRIPTS = Path(
    os.environ.get(
        "EXCALIDRAW_SCRIPTS",
        Path.home() / ".gemini/config/skills/excalidraw-as-code/scripts",
    )
)
sys.path.insert(0, str(SKILL_SCRIPTS))
from excalidraw import Scene  # noqa: E402

HERE = Path(__file__).resolve().parent

s = Scene()
top = s.title(
    "SAKU  ·  Local-First Architecture",
    "React UI  ->  Tauri IPC  ->  Rust RAG, Vault & Connector Engine  ->  Local Storage & BYOK LLMs",
)
s.legend(40, top + 20, ["built", "external"])

# Layer 0: Desktop UI
s.box("ui_main", 0, 0, 260, 72, "Main Window\nTabs, Split, Vault, Sources", "entry")
s.box("ui_quick", 0, 0, 260, 72, "Quick SAKU\nMenu Bar & Option+Space", "entry")

# Layer 1: Tauri IPC Bridge
s.box("ipc", 0, 0, 260, 96, "Tauri v2 Orchestrator\nIPC, Parallel RAG + Web", "gate")

# Layer 2: Rust Engine (top -> bottom aligned with planar targets)
s.box("llm", 0, 0, 280, 72, "LLM & Learning\nPrompt Cache + ACE Playbook", "service")
s.box("rag", 0, 0, 280, 72, "Hybrid RAG Engine\nFTS5 + Vector + Query Cache", "focus")
s.box("vault", 0, 0, 280, 72, "Vault & Lock\nPBKDF2 + 30d Trash + Watcher", "service")
s.box("ingest", 0, 0, 280, 72, "Connectors & Web\nIMAPS, RSS, ICS, Open-Meteo", "service")

# Layer 3: Local Storage & External Providers
s.box("providers", 0, 0, 280, 72, "AI Providers (BYOK)\nOllama, Gemini, OpenAI, Claude", "outside", "external")
s.box("sqlite", 0, 0, 280, 72, "SQLite WAL (0600)\nFTS5, Vectors, Keys, Traces", "store")
s.box("fs_vault", 0, 0, 280, 72, "Context Vault\n00-inbox .. 05-agents + .trash", "store")
s.box("web_ext", 0, 0, 280, 72, "Web & Mail\nIMAP TLS, DDG, Wiki, Weather", "outside", "external")

# Wires
s.connect("w_main_ipc", "ui_main", "ipc", "invoke")
s.connect("w_quick_ipc", "ui_quick", "ipc", "quick chat")

s.connect("w_ipc_llm", "ipc", "llm", "stream", sides=("right", "left"))
s.connect("w_ipc_rag", "ipc", "rag", "retrieve", sides=("right", "left"))
s.connect("w_ipc_vault", "ipc", "vault", "files / lock", sides=("right", "left"))
s.connect("w_ipc_ingest", "ipc", "ingest", "sync / web", sides=("right", "left"))

s.connect("w_llm_prov", "llm", "providers", "stream")
s.connect("w_llm_sql", "llm", "sqlite", "playbook", style="dashed")
s.connect("w_rag_sql", "rag", "sqlite", "FTS5 + cos")
s.connect("w_vault_sql", "vault", "sqlite", "index", style="dashed")
s.connect("w_vault_fs", "vault", "fs_vault", "read / write")
s.connect("w_ingest_fs", "ingest", "fs_vault", "sync md", style="dashed")
s.connect("w_ingest_web", "ingest", "web_ext", "TLS / HTTP")

s.arrange(
    [
        ["ui_main", "ui_quick"],
        ["ipc"],
        ["llm", "rag", "vault", "ingest"],
        ["providers", "sqlite", "fs_vault", "web_ext"],
    ],
    40,
    top + 130,
    direction="right",
    gap=250,
    spread=120,
)

# Vertically center Desktop UI and Orchestrator against the 4-box core stack
s.move("ui_main", 40, 478)
s.move("ui_quick", 40, 670)
s.move("ipc", 550, 562)

s.zone_around(
    "z_ui",
    ["ui_main", "ui_quick"],
    "Desktop UI",
    "React 18 + Vite + 5 Companions",
    pad=24,
    kind="entry",
)
s.zone_around(
    "z_core",
    ["llm", "rag", "vault", "ingest"],
    "Rust Engine (src-tauri)",
    "Local orchestration, zero cloud backend",
    pad=24,
    kind="service",
)
s.zone_around(
    "z_store",
    ["sqlite", "fs_vault"],
    "Local Storage",
    "100% on-device",
    pad=24,
    kind="store",
)

s.save(HERE / "architecture.excalidraw")
