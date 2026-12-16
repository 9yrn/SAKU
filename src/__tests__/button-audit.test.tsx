import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DEFAULT_UI_PREFS } from "../types";

const { mockApi } = vi.hoisted(() => ({
  mockApi: {
    getBootstrap: vi.fn(),
    saveSettings: vi.fn(),
    verifyProvider: vi.fn(),
    disableProvider: vi.fn(),
    saveApiKey: vi.fn(),
    addWatchedFolder: vi.fn(),
    removeWatchedFolder: vi.fn(),
    resyncSources: vi.fn(),
    ingestDropboxText: vi.fn(),
    ingestDropboxFile: vi.fn(),
    ingestDropboxBytes: vi.fn(),
    sanitizeClipboardContext: vi.fn().mockResolvedValue({
      text: "Sample clipboard text",
      blocked: false,
      redacted_count: 0,
      truncated: false,
      reason: null,
    }),
    deleteDocument: vi.fn(),
    updateBlocklist: vi.fn(),
    getConversationMessages: vi.fn(),
    deleteConversation: vi.fn(),
    summarizeConversationSession: vi.fn(),
    globalSearch: vi.fn(),
    sendChatMessage: vi.fn(),
    autoClassifyPrompt: vi.fn(),
    getPersonaProfiles: vi.fn(),
    teachFriendMemory: vi.fn(),
    deleteFriendMemory: vi.fn(),
    detectEverydaySources: vi.fn(),
    connectWebUrl: vi.fn(),
    importAppContextFile: vi.fn(),
    connectCodeProject: vi.fn(),
    captureDailyNote: vi.fn(),
    runBenchmarks: vi.fn(),
    toggleQuickWindow: vi.fn(),
    openMainWindow: vi.fn(),
    configureQuickAccess: vi.fn(),
    vaultAuthStatus: vi.fn(),
    vaultAuthSetup: vi.fn(),
    vaultAuthUnlock: vi.fn(),
    vaultAuthLock: vi.fn(),
    vaultAuthUpdatePolicy: vi.fn(),
    vaultAuthDisable: vi.fn(),
    vaultListTree: vi.fn(),
    vaultReadFile: vi.fn(),
    vaultWriteFile: vi.fn(),
    vaultCreateFile: vi.fn(),
    vaultMoveFile: vi.fn(),
    vaultDeleteFile: vi.fn(),
    vaultRebuildIndex: vi.fn(),
    vaultListTrash: vi.fn(),
    vaultRestoreFile: vi.fn(),
    vaultPurgeTrashItem: vi.fn(),
    vaultEmptyTrash: vi.fn(),
    vaultGetOverview: vi.fn(),
    vaultUploadBytes: vi.fn(),
    listEmailAccounts: vi.fn(),
    saveEmailAccount: vi.fn(),
    deleteEmailAccount: vi.fn(),
    syncEmailAccount: vi.fn(),
    connectRssFeed: vi.fn(),
    getLearningState: vi.fn(),
    submitMessageFeedback: vi.fn(),
    deletePlaybookRule: vi.fn(),
    consolidateAgentPlaybook: vi.fn(),
    getSemanticEmbeddingStatus: vi.fn().mockResolvedValue({
      installed: false,
      loaded: false,
      model_name: "minishlab/potion-base-8M",
      dim: 0,
      semantic_chunks: 0,
      total_chunks: 0,
    }),
    installSemanticEmbeddings: vi.fn(),
    getLocalRuntimeStatus: vi.fn().mockResolvedValue({
      total_ram_gb: 8,
      recommended_model_id: "qwen3-4b-q4",
      binary_installed: false,
      running: false,
      running_model_id: null,
      endpoint_url: null,
      catalog: [
        {
          id: "qwen3-4b-q4",
          label: "Qwen3 4B (Fast, 8 GB RAM)",
          size_label: "~2.6 GB",
          min_ram_gb: 6,
          installed: false,
        },
      ],
    }),
    setupLocalModel: vi.fn(),
    stopLocalRuntime: vi.fn(),
    onLocalRuntimeProgress: vi.fn().mockResolvedValue(() => {}),
    listPendingToolApprovals: vi.fn().mockResolvedValue([]),
    resolveToolApproval: vi.fn().mockResolvedValue("Approved"),
    onToolApproval: vi.fn().mockResolvedValue(() => {}),
    listMcpServers: vi.fn().mockResolvedValue([]),
    saveMcpServer: vi.fn().mockResolvedValue([]),
    deleteMcpServer: vi.fn().mockResolvedValue([]),
    refreshMcpServerTools: vi.fn().mockResolvedValue([]),
    repinMcpServerSchema: vi.fn().mockResolvedValue([]),
    syncMacosCalendarReminders: vi.fn().mockResolvedValue({
      events_count: 0,
      reminders_count: 0,
      calendar_path: "",
      reminders_path: "",
    }),
    ingestSakuClipUrl: vi.fn(),
    getClipBookmarklet: vi.fn().mockResolvedValue("javascript:void(0)"),
    onChatStream: vi.fn().mockResolvedValue(() => {}),
  },
}));

vi.mock("../bridge", () => ({ api: mockApi }));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: vi.fn().mockResolvedValue(() => {}) }),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn().mockResolvedValue(null),
}));

import { App } from "../App";
import { QuickSakuWindow } from "../components/QuickSakuWindow";

async function collectTsxFiles(dir: string): Promise<string[]> {
  // @ts-expect-error node:fs is available in Vitest runner without @types/node
  const fs = await import("node:fs");
  // @ts-expect-error node:path is available in Vitest runner without @types/node
  const path = await import("node:path");
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "__tests__") continue;
      out.push(...(await collectTsxFiles(full)));
    } else if (entry.name.endsWith(".tsx")) {
      out.push(full);
    }
  }
  return out;
}

describe("App-Wide Button Audit & Dead-Button Verification", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockApi.onChatStream.mockResolvedValue(() => {});
    mockApi.saveSettings.mockResolvedValue(undefined);
    mockApi.configureQuickAccess.mockResolvedValue({
      menu_bar_active: true,
      shortcut_active: true,
      shortcut_label: "Option+Space",
      note: "Active",
    });
    mockApi.getBootstrap.mockResolvedValue({
      conversations: [
        { id: "c-1", title: "Weekly Review", mode: "think", updated_at: 1700000000 },
      ],
      stats: { doc_count: 1, chunk_count: 2, watched_folders: [], embedding_backend: "local-hash" },
      documents: [
        {
          id: 1,
          source_kind: "note",
          path_or_ref: "/vault/00-inbox/note.md",
          title: "note.md",
          updated_at: 1700000000,
          byte_len: 120,
          chunk_count: 1,
          category: "inbox",
        },
      ],
      behavior: {
        mode: "think",
        directness: 50,
        proactivity: 50,
        recency_bias: 50,
        rigor: 60,
        model_tier: "reasoning",
        temperature_override: null,
        max_tokens_override: null,
        reasoning_effort: "medium",
        avatar_id: "saku",
        personality_prompt: "",
      },
      routing: {
        default_provider: "gemini",
        default_model: "gemini-2.5-flash",
        ollama_url: "http://127.0.0.1:11434",
        openai_base_url: "https://api.openai.com/v1",
        fast_model: "gemini-2.5-flash",
        reasoning_model: "gemini-2.5-flash",
        heavy_model: "gemini-2.5-pro",
        enabled_providers: ["gemini"],
        provider_models: { gemini: ["gemini-2.5-flash"] },
        selected_models: { gemini: "gemini-2.5-flash" },
      },
      ui_prefs: { ...DEFAULT_UI_PREFS, onboarding_completed: true, user_name: "Tester" },
      api_keys: [{ provider: "gemini", configured: true, hint: "AIza...test" }],
      blocklist: ["*.env", "otp"],
      agent_growth: [],
      vault_path: "/tmp/saku-vault",
    });
    mockApi.getPersonaProfiles.mockResolvedValue([]);
    mockApi.detectEverydaySources.mockResolvedValue([]);
    mockApi.listEmailAccounts.mockResolvedValue([]);
    mockApi.getLearningState.mockResolvedValue({
      avatar_id: "saku",
      rules: [],
      exemplar_count: 0,
      positive_feedback: 0,
      negative_feedback: 0,
    });
    mockApi.vaultAuthStatus.mockResolvedValue({
      configured: false,
      unlocked: true,
      auto_lock_minutes: 15,
      shield_ai_when_locked: false,
      locked_until_unix: null,
    });
    mockApi.vaultListTree.mockResolvedValue([
      {
        name: "Vault Overview",
        rel_path: "",
        description: "Map",
        file_count: 1,
        files: [
          {
            name: "INDEX.md",
            rel_path: "INDEX.md",
            kind: "md",
            folder: "",
            size_bytes: 100,
            updated_at: 1700000000,
            summary: "Index",
          },
        ],
      },
    ]);
    mockApi.vaultReadFile.mockResolvedValue("# INDEX");
    mockApi.vaultListTrash.mockResolvedValue([]);
    mockApi.vaultGetOverview.mockResolvedValue({
      total_bytes: 100,
      total_files: 1,
      trash_bytes: 0,
      trash_files: 0,
      by_folder: [],
      recent_activity: [],
    });
  });

  it("ensures zero handler-less or no-op <button> elements exist across all TSX components", async () => {
    // @ts-expect-error node:fs is available in Vitest runner without @types/node
    const fs = await import("node:fs");
    // @ts-expect-error node:path is available in Vitest runner without @types/node
    const path = await import("node:path");
    const files = await collectTsxFiles("src");
    const dead: string[] = [];
    for (const file of files) {
      const src = fs.readFileSync(file, "utf8");
      let idx = 0;
      while (true) {
        const pos = src.indexOf("<button", idx);
        if (pos === -1) break;
        let depth = 0;
        let quote: string | null = null;
        let i = pos + 7;
        while (i < src.length) {
          const ch = src[i];
          if (quote) {
            if (ch === quote && src[i - 1] !== "\\") quote = null;
          } else {
            if (ch === '"' || ch === "'" || ch === "`") quote = ch;
            else if (ch === "{") depth += 1;
            else if (ch === "}") depth -= 1;
            else if (ch === ">" && depth === 0) break;
          }
          i += 1;
        }
        const tag = src.slice(pos, i + 1);
        const hasClick = tag.includes("onClick=");
        const isSubmit = tag.includes('type="submit"') || tag.includes("type='submit'");
        const isNoop = /onClick=\{\(\)\s*=>\s*\{\s*\}\}/.test(tag);
        if ((!hasClick && !isSubmit) || isNoop) {
          const line = src.slice(0, pos).split("\n").length;
          dead.push(`${path.basename(file)}:${line}`);
        }
        idx = i + 1;
      }
    }
    expect(dead).toEqual([]);
  });

  it("navigates all views and verifies top-bar, collapsed avatar, Home quick capture, and Accessibility names", async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByText(/Tester's Desk/i)).toBeTruthy());

    // Header AI provider & docs buttons must actually navigate when clicked!
    const aiHeaderBtn = screen.getByRole("button", { name: /1 AI provider/i });
    fireEvent.click(aiHeaderBtn);
    await waitFor(() =>
      expect(screen.getByRole("tab", { name: /AI & Models/i }).getAttribute("aria-selected")).toBe("true"),
    );

    const docsHeaderBtn = screen.getByRole("button", { name: /1 doc/i });
    fireEvent.click(docsHeaderBtn);
    await waitFor(() => expect(screen.getByText(/Organized Context Vault/i)).toBeTruthy());

    // Collapse rail -> collapsed avatar must be an interactive button navigating to Friends & Avatars
    fireEvent.click(screen.getByRole("button", { name: /Collapse navigation rail/i }));
    const collapsedAvatarBtn = screen.getByRole("button", { name: /Open Avatar Studio/i });
    fireEvent.click(collapsedAvatarBtn);
    await waitFor(() =>
      expect(screen.getByRole("tab", { name: /Friends & Avatars/i }).getAttribute("aria-selected")).toBe("true"),
    );

    // Home Quick Capture Note button opens Vault with New Note composer ready
    fireEvent.click(screen.getByRole("button", { name: /Home/i }));
    await waitFor(() => expect(screen.getByRole("button", { name: /Quick Capture Note/i })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /Quick Capture Note/i }));
    await waitFor(() => expect(screen.getByPlaceholderText(/Note title/i)).toBeTruthy());

    // Every button currently in DOM must have a non-empty accessible name (aria-label or textContent)
    const navButtons = ["Home", "Workspace", "Vault", "Sources", "Settings"];
    for (const label of navButtons) {
      fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${label}$`, "i") }));
      const allBtns = Array.from(document.querySelectorAll("button"));
      for (const btn of allBtns) {
        const name = (btn.getAttribute("aria-label") || btn.textContent || "").trim();
        expect(name.length, `Unnamed button in view ${label}: ${btn.outerHTML.slice(0, 120)}`).toBeGreaterThan(0);
      }
    }

    // Benchmark error handling displays an alert cleanly instead of silent unhandled rejection
    fireEvent.click(screen.getByRole("button", { name: /Settings/i }));
    fireEvent.click(screen.getByRole("tab", { name: /Dev & Benchmarks/i }));
    mockApi.runBenchmarks.mockRejectedValueOnce(new Error("Benchmark failed locally"));
    fireEvent.click(screen.getByRole("button", { name: /Run Benchmarks/i }));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toMatch(/Benchmark failed locally/i),
    );
  });

  it("renders QuickSakuWindow with accessible working buttons", async () => {
    render(<QuickSakuWindow />);
    await waitFor(() => expect(screen.getByText(/Quick SAKU/i)).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /Open Full SAKU/i }));
    expect(mockApi.openMainWindow).toHaveBeenCalled();
  });

  it("closes Switch Friend menu on friend selection, Done click, outside click, and Escape", async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByText(/Tester's Desk/i)).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /^Workspace$/i }));

    // Open Switch Friend menu
    fireEvent.click(screen.getByRole("button", { name: /Saku avatar controls/i }));
    expect(screen.getByText(/Switch Friend/i)).toBeTruthy();

    // 1. Selecting a friend switches and closes the menu
    fireEvent.click(screen.getByRole("button", { name: /Assign Mika/i }));
    await waitFor(() => expect(screen.queryByText(/Switch Friend/i)).toBeNull());

    // Re-open (now Mika) -> 2. Clicking outside closes it
    fireEvent.click(screen.getByRole("button", { name: /Mika avatar controls/i }));
    expect(screen.getByText(/Switch Friend/i)).toBeTruthy();
    fireEvent.mouseDown(document.body);
    await waitFor(() => expect(screen.queryByText(/Switch Friend/i)).toBeNull());

    // Re-open -> 3. Pressing Escape closes it
    fireEvent.click(screen.getByRole("button", { name: /Mika avatar controls/i }));
    expect(screen.getByText(/Switch Friend/i)).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByText(/Switch Friend/i)).toBeNull());

    // Re-open -> 4. Clicking Done closes it
    fireEvent.click(screen.getByRole("button", { name: /Mika avatar controls/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Done$/i }));
    await waitFor(() => expect(screen.queryByText(/Switch Friend/i)).toBeNull());
  });
});
