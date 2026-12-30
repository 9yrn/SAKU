import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Compass, StickyNote } from "lucide-react";
import { DEFAULT_UI_PREFS, type BootstrapState, type StreamEventPayload } from "../types";

const { mockApi } = vi.hoisted(() => ({
  mockApi: {
    getBootstrap: vi.fn<() => Promise<BootstrapState>>(),
    getLearningState: vi.fn().mockResolvedValue({
      avatar_id: "saku",
      rules: [],
      exemplar_count: 0,
      positive_feedback: 0,
      negative_feedback: 0,
    }),
    getPersonaProfiles: vi.fn().mockResolvedValue([]),
    detectEverydaySources: vi.fn().mockResolvedValue([]),
    globalSearch: vi.fn().mockResolvedValue([]),
    saveSettings: vi.fn().mockResolvedValue(undefined),
    sendChatMessage: vi.fn().mockResolvedValue({
      id: 2,
      conversation_id: "conv-1",
      role: "assistant",
      content: "Ready.",
      citations: [],
      created_at: 100,
    }),
    captureDailyNote: vi.fn().mockResolvedValue({
      stats: { doc_count: 3, chunk_count: 7, watched_folders: [], embedding_backend: "local-hash" },
      documents: [],
    }),
    getConversationMessages: vi.fn().mockResolvedValue([]),
    summarizeConversationSession: vi.fn(),
    vaultAuthStatus: vi.fn(),
    vaultListTree: vi.fn(),
    vaultGetOverview: vi.fn(),
    vaultListTrash: vi.fn(),
    onChatStream: vi.fn(async (_handler: (payload: StreamEventPayload) => void) => () => {}),
    onToolApproval: vi.fn(async () => () => {}),
    listPendingToolApprovals: vi.fn().mockResolvedValue([]),
    listMcpServers: vi.fn().mockResolvedValue([]),
  },
}));

vi.mock("../bridge", () => ({ api: mockApi }));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: vi.fn().mockRejectedValue(new Error("no webview")) }),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { App } from "../App";
import { CopyConfirmButton } from "../components/CopyConfirmButton";
import { FluidTabs } from "../components/FluidTabs";
import { QuickSwitcher } from "../components/QuickSwitcher";
import { SettingsView } from "../components/SettingsView";
import { SourcesView } from "../components/SourcesView";
import { WorkspaceView } from "../components/WorkspaceView";

function makeBootstrap(): BootstrapState {
  return {
    conversations: [
      {
        id: "c-1",
        title: "Whats the weather like today",
        summary: "Clear skies in Seattle, 18C.",
        message_count: 4,
        mode: "think",
        agent_id: "saku",
        updated_at: Math.floor(Date.now() / 1000) - 300,
      },
    ],
    stats: {
      doc_count: 3,
      chunk_count: 7,
      watched_folders: ["/Users/demo/Notes"],
      embedding_backend: "local-hash",
    },
    documents: [
      {
        id: 1,
        source_kind: "note",
        path_or_ref: "/vault/Project Notes.md",
        title: "Project Notes.md",
        updated_at: Math.floor(Date.now() / 1000) - 100,
        byte_len: 320,
        chunk_count: 3,
        category: "knowledge",
      },
    ],
    behavior: {
      mode: "think",
      directness: 45,
      proactivity: 55,
      recency_bias: 55,
      rigor: 60,
      model_tier: "reasoning",
      temperature_override: null,
      max_tokens_override: null,
      reasoning_effort: "medium",
      avatar_id: "saku",
      personality_prompt: "",
    },
    routing: {
      default_provider: "ollama",
      default_model: "qwen3.5:4b-q4_K_M",
      ollama_url: "http://127.0.0.1:11434",
      fast_model: "qwen3.5:4b-q4_K_M",
      reasoning_model: "qwen3.5:4b-q4_K_M",
      heavy_model: "qwen3.5:4b-q4_K_M",
      enabled_providers: ["ollama", "gemini"],
      provider_models: { ollama: ["qwen3.5:4b-q4_K_M"], gemini: ["gemini-2.5-flash"] },
      selected_models: { ollama: "qwen3.5:4b-q4_K_M", gemini: "gemini-2.5-flash" },
    },
    ui_prefs: {
      ...DEFAULT_UI_PREFS,
      user_name: "Alex",
      onboarding_completed: true,
    },
    provider_auth: [],
    blocklist: [".env"],
    agent_growth: [],
    vault_path: "/tmp/saku-vault",
  };
}

describe("Fluid Studio Redesign, Motion Primitives & Responsive Bounds", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Element.prototype.scrollIntoView = vi.fn();
    mockApi.getBootstrap.mockResolvedValue(makeBootstrap());
  });

  it("switches FluidTabs smoothly with spring pill indicator", () => {
    const onChange = vi.fn();
    const tabs = [
      { id: "accounts", label: "Accounts" },
      { id: "deposits", label: "Deposits" },
      { id: "funds", label: "Funds" },
    ];
    const { rerender } = render(
      <FluidTabs
        tabs={tabs}
        activeId="accounts"
        onChange={onChange}
        layoutId="demo-tabs"
        ariaLabel="Demo tabs"
      />,
    );

    const accTab = screen.getByRole("tab", { name: "Accounts" });
    const depTab = screen.getByRole("tab", { name: "Deposits" });
    expect(accTab.getAttribute("aria-selected")).toBe("true");
    expect(accTab.querySelector("[data-fluid-tab-pill='true']")).toBeTruthy();

    fireEvent.click(depTab);
    expect(onChange).toHaveBeenCalledWith("deposits");

    rerender(
      <FluidTabs
        tabs={tabs}
        activeId="deposits"
        onChange={onChange}
        layoutId="demo-tabs"
        ariaLabel="Demo tabs"
      />,
    );
    expect(depTab.getAttribute("aria-selected")).toBe("true");
    expect(depTab.querySelector("[data-fluid-tab-pill='true']")).toBeTruthy();
  });

  it("toggles QuickSwitcher modes with animated placeholder & submits prompt", () => {
    const onSubmit = vi.fn();
    render(
      <QuickSwitcher
        variant="bar"
        modes={[
          {
            id: "ask",
            label: "Ask Vault",
            icon: <Compass size={16} />,
            placeholder: "Ask across your vault...",
          },
          {
            id: "note",
            label: "Quick Note",
            icon: <StickyNote size={16} />,
            placeholder: "Capture a quick note into inbox...",
          },
        ]}
        defaultModeId="ask"
        onSubmit={onSubmit}
      />,
    );

    expect(screen.getByText(/Ask across your vault/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Switch quick mode/i }));
    expect(screen.getByText(/Capture a quick note into inbox/i)).toBeTruthy();

    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "Remember dentist Friday 3pm" } });
    fireEvent.submit(input.closest("form")!);
    expect(onSubmit).toHaveBeenCalledWith("note", "Remember dentist Friday 3pm");
  });

  it("renders CopyConfirmButton confirmation state when copied", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });

    render(<CopyConfirmButton value="saku://clip?test=1" copyText="Copy" copiedText="Copied" />);
    const btn = screen.getByRole("button", { name: /Copy/i });
    expect(btn.getAttribute("data-copied")).toBe("false");

    fireEvent.click(btn);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("saku://clip?test=1"));
    await waitFor(() => expect(btn.getAttribute("data-copied")).toBe("true"));
    expect(btn.textContent).toContain("Copied");
  });

  it("renders 3-column Home studio layout, 4x2 Sources grid, 2-col Settings capabilities, and lowered Tauri minWidth", async () => {
    const { container } = render(<App />);
    await waitFor(() => expect(container.querySelector(".home-studio-grid")).toBeTruthy());

    expect(screen.getByText(/The Squad Bench/i)).toBeTruthy();
    expect(screen.getByText(/Quick Actions/i)).toBeTruthy();
    expect(screen.getByText(/Vault Overview/i)).toBeTruthy();
    expect(screen.getByText(/Connected Providers/i)).toBeTruthy();
    expect(screen.getByText(/Project Notes\.md/i)).toBeTruthy();
    expect(screen.getByPlaceholderText(/Search sessions/i)).toBeTruthy();
    expect(screen.queryByText(/Local Context Tray/i)).toBeNull();

    // Verify Sources 4x2 grid + Email 2-row 3-col layout
    const sourcesWrap = render(
      <SourcesView
        stats={makeBootstrap().stats}
        documents={makeBootstrap().documents}
        blocklist={[".env"]}
        detectedSources={[]}
        vaultPath="/tmp/saku-vault"
        syncing={false}
        emailAccounts={[]}
        onAddFolderPath={vi.fn().mockResolvedValue(undefined)}
        onPickFolder={vi.fn().mockResolvedValue(undefined)}
        onRemoveFolder={vi.fn().mockResolvedValue(undefined)}
        onResync={vi.fn().mockResolvedValue(undefined)}
        onDropText={vi.fn().mockResolvedValue(undefined)}
        onPickDropFile={vi.fn().mockResolvedValue(undefined)}
        onDeleteDoc={vi.fn().mockResolvedValue(undefined)}
        onUpdateBlocklist={vi.fn().mockResolvedValue(undefined)}
        onConnectWebUrl={vi.fn().mockResolvedValue(undefined)}
        onImportAppFile={vi.fn().mockResolvedValue(undefined)}
        onConnectCodeProject={vi.fn().mockResolvedValue(undefined)}
        onRefreshDetected={vi.fn().mockResolvedValue(undefined)}
      />,
    );
    expect(sourcesWrap.container.querySelector(".sources-connector-grid")).toBeTruthy();
    expect(sourcesWrap.container.querySelector(".email-form-row-3")).toBeTruthy();

    // Verify Settings FluidTabs & side-by-side Local AI + Semantic Search
    const boot = makeBootstrap();
    const settingsWrap = render(
      <SettingsView
        routing={boot.routing}
        providerAuth={[]}
        uiPrefs={{ ...DEFAULT_UI_PREFS, ...boot.ui_prefs }}
        agentGrowth={[]}
        personaDocs={[]}
        onSaveRouting={vi.fn().mockResolvedValue(undefined)}
        onVerifyProvider={vi.fn()}
        onDisableProvider={vi.fn()}
        onSaveUiPrefs={vi.fn().mockResolvedValue(undefined)}
        onReplayOnboarding={vi.fn()}
        onRunBenchmarks={vi.fn()}
      />,
    );
    expect(settingsWrap.container.querySelector("[data-fluid-tab-pill='true']")).toBeTruthy();
    expect(screen.getByText(/Built-in Local AI/i).closest("section")?.className).toContain("span-6");
    expect(screen.getByText(/Smart Semantic Search/i).closest("section")?.className).toContain("span-6");

    // Verify Tauri window minWidth <= 680 for responsive split-screen
    // @ts-expect-error node:fs available in Vitest
    const fs = await import("node:fs");
    const tauriConf = JSON.parse(fs.readFileSync("src-tauri/tauri.conf.json", "utf8")) as {
      app: { windows: Array<{ label: string; minWidth?: number }> };
    };
    const mainWin = tauriConf.app.windows.find((w) => w.label === "main");
    expect(mainWin?.minWidth).toBeLessThanOrEqual(680);
  });

  it("prevents Home center-column overlap on minimized widths and renders auto-assign cleanly in Workspace header without duplicate chat banner", async () => {
    // @ts-expect-error node:fs available in Vitest
    const fs = await import("node:fs");
    const css = fs.readFileSync("src/styles/app.css", "utf8") as string;

    const stageRule = css.match(/\.home-left-rail,\s*\.home-center-stage,\s*\.home-right-rail\s*\{[\s\S]*?\n\}/)?.[0] ?? "";
    expect(stageRule).toContain("grid-template-columns: minmax(0, 1fr)");
    expect(css).toContain("@media (max-width: 1359px)");
    expect(css).toContain("@media (max-width: 899px)");
    expect(css).toContain("order: -1");

    const boot = makeBootstrap();
    const { container } = render(
      <WorkspaceView
        layout="tabs"
        panes={[
          {
            paneId: "pane-1",
            conversationId: "conv-1",
            avatarId: "saku",
            providerOverride: "",
            modelOverride: "",
            behavior: boot.behavior,
            messages: [],
            streamingText: "",
            streamingCitations: [],
            streamingCollabTurns: [],
            avatarState: "idle",
            sending: false,
            errorMsg: null,
          },
        ]}
        autoPane={{
          paneId: "auto",
          conversationId: "conv-auto",
          avatarId: "saku",
          providerOverride: "",
          modelOverride: "",
          behavior: boot.behavior,
          messages: [],
          streamingText: "",
          streamingCitations: [],
          streamingCollabTurns: [],
          assignedAgentId: "nori",
          assignedReason: "Research & structured report",
          avatarState: "generating",
          sending: true,
          errorMsg: null,
          isAuto: true,
        }}
        activeTabId="auto"
        routing={boot.routing}
        stats={boot.stats}
        documents={[]}
        conversations={[]}
        avatarCustomizations={DEFAULT_UI_PREFS.avatar_customizations}
        agentGrowth={[]}
        reducedMotion={true}
        selectedDocIds={[]}
        selectedFolders={[]}
        sharedNotes={[]}
        onSelectTab={() => {}}
        onToggleLayout={() => {}}
        onAddPane={() => {}}
        onClosePane={() => {}}
        onChangePaneFriend={() => {}}
        onChangePaneBehavior={() => {}}
        onChangePaneModel={() => {}}
        onNewPaneChat={() => {}}
        onLoadConversationInPane={() => {}}
        onSendInPane={() => {}}
        onBroadcastPrompt={() => {}}
        onTypingPulse={() => {}}
        onPinMessage={() => {}}
        onTeachMemory={async () => {}}
        onDeleteMemory={async () => {}}
        onToggleDoc={() => {}}
        onToggleFolder={() => {}}
        onSelectAllDocs={() => {}}
        onAddSharedNote={() => {}}
        onRemoveSharedNote={() => {}}
        onAttachFile={() => {}}
        onOpenSettings={() => {}}
        onOpenSources={() => {}}
      />,
    );

    const header = container.querySelector(".pane-header");
    const stream = container.querySelector(".chat-stream");
    expect(header?.querySelector(".auto-assign-banner")?.textContent).toContain("Assigned to Nori");
    expect(header?.textContent).not.toContain("— Research & structured report");
    expect(stream?.querySelector(".auto-assign-banner")).toBeNull();
    expect(stream?.querySelectorAll(".assistant-msg-avatar")).toHaveLength(1);
    expect(screen.queryByText(/Picking the best friend & thinking/i)).toBeNull();
  });

  it("renders redesigned macOS-style SettingsView without duplicate model pill walls and supports collapsible persona & dismissible toast", async () => {
    const boot = makeBootstrap();
    const manyModels = Array.from({ length: 12 }, (_, i) => `gemini-test-${i}`);
    const { container } = render(
      <SettingsView
        routing={{
          ...boot.routing,
          enabled_providers: ["gemini"],
          provider_models: { gemini: manyModels },
          selected_models: { gemini: manyModels[0] },
        }}
        providerAuth={[
          {
            provider: "gemini",
            cli_name: "agy",
            cli_installed: true,
            authenticated: true,
            status_label: "Signed in",
            login_command: "agy login",
            install_hint: "install agy",
          },
        ]}
        uiPrefs={{ ...DEFAULT_UI_PREFS, ...boot.ui_prefs }}
        agentGrowth={[
          {
            avatar_id: "saku",
            xp: 120,
            level: 3,
            level_title: "Guide",
            tasks_completed: 14,
            memories: [],
          },
        ]}
        personaDocs={[
          {
            avatar_id: "saku",
            markdown: "# Saku Voice Constitution",
          },
        ]}
        onSaveRouting={vi.fn().mockResolvedValue(undefined)}
        onVerifyProvider={vi.fn()}
        onDisableProvider={vi.fn()}
        onSaveUiPrefs={vi.fn().mockResolvedValue(undefined)}
        onReplayOnboarding={vi.fn()}
        onRunBenchmarks={vi.fn()}
      />,
    );

    expect(container.querySelector(".settings-shell")).toBeTruthy();
    expect(screen.getByLabelText("Default gemini model")).toBeTruthy();
    // Redundant 14-button pill soup removed: no standalone button for gemini-test-5
    expect(screen.queryByRole("button", { name: "gemini-test-5" })).toBeNull();

    // Selecting a model fires the floating toast which can be dismissed
    fireEvent.change(screen.getByLabelText("Default gemini model"), {
      target: { value: manyModels[1] },
    });
    await waitFor(() =>
      expect(container.querySelector(".settings-toast")?.textContent).toContain(
        "Selected gemini-test-1 for gemini.",
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: /Dismiss status/i }));
    expect(container.querySelector(".settings-toast")).toBeNull();

    // Friends & Avatars: persona markdown stays collapsed until inspected
    fireEvent.click(screen.getByRole("tab", { name: /Friends & Avatars/i }));
    expect(screen.queryByText(/# Saku Voice Constitution/i)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Inspect$/i }));
    expect(screen.getByText(/# Saku Voice Constitution/i)).toBeTruthy();

    // Appearance & General: visual Theme Swatch Grid & Typography Specimen Grid
    fireEvent.click(screen.getByRole("tab", { name: /Appearance & General/i }));
    expect(container.querySelector(".theme-swatch-grid")).toBeTruthy();
    expect(container.querySelector(".font-specimen-grid")).toBeTruthy();
    expect(screen.getByLabelText("Display Name")).toBeTruthy();
    expect(screen.getByLabelText("Location")).toBeTruthy();
  });
});
