import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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
    globalSearch: vi.fn().mockResolvedValue([
      {
        doc_id: 1,
        doc_title: "Pocket Note",
        path_or_ref: "/tmp/note.md",
        heading: "Summary",
        snippet: "Matched search result snippet",
        start_line: 1,
        end_line: 3,
        score: 0.9,
      },
    ]),
    saveSettings: vi.fn().mockResolvedValue(undefined),
    sendChatMessage: vi.fn().mockResolvedValue({
      id: 2,
      conversation_id: "conv-1",
      role: "assistant",
      content: "Got it from Mika!",
      citations: [],
      created_at: 100,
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

function makeBootstrap(): BootstrapState {
  return {
    conversations: [],
    stats: { doc_count: 2, chunk_count: 5, watched_folders: [], embedding_backend: "local-hash" },
    documents: [],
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
      openai_base_url: "https://api.openai.com/v1",
      fast_model: "qwen3.5:4b-q4_K_M",
      reasoning_model: "qwen3.5:4b-q4_K_M",
      heavy_model: "qwen3.5:4b-q4_K_M",
      enabled_providers: ["ollama"],
      provider_models: { ollama: ["qwen3.5:4b-q4_K_M"] },
      selected_models: { ollama: "qwen3.5:4b-q4_K_M" },
    },
    ui_prefs: {
      ...DEFAULT_UI_PREFS,
      active_theme: "cupertino-daylight",
      custom_themes: [],
      density: "spacious",
      rail_expanded: true,
      mode_reactive_accent: true,
      reduced_motion: false,
      user_name: "Earan",
      onboarding_completed: true,
      font_preset: "rounded",
      default_avatar: "saku",
      workspace_layout: "tabs",
    },
    api_keys: [],
    blocklist: [".env"],
    agent_growth: [],
    vault_path: "/tmp/saku-vault",
  };
}

describe("SAKU Pocket Desk Studio Redesign", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Element.prototype.scrollIntoView = vi.fn();
    mockApi.getBootstrap.mockResolvedValue(makeBootstrap());
  });

  it("renders bottom studio dock with squad quick-launch, 1-click theme flip, and global friend hotkeys", async () => {
    const { container } = render(<App />);
    await waitFor(() => expect(screen.getByText(/Earan's Desk/i)).toBeTruthy());

    expect(container.querySelector(".top-strip")).toBeTruthy();
    expect(container.querySelector(".studio-dock")).toBeTruthy();
    expect(container.querySelector(".nav-rail")).toBeNull();

    // 1-click Sun/Moon theme flip in top utility strip
    const themeBtn = screen.getByRole("button", { name: /Switch to dark theme/i });
    fireEvent.click(themeBtn);
    await waitFor(() =>
      expect(mockApi.saveSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          uiPrefs: expect.objectContaining({ active_theme: "macos-dark-glass" }),
        }),
      ),
    );

    // Squad quick-launch button in floating dock switches right to Nori in Workspace
    const noriDockBtn = screen.getByRole("button", { name: /Chat with Nori/i });
    fireEvent.click(noriDockBtn);
    await waitFor(() =>
      expect(screen.getByRole("region", { name: /Nori agent pane/i })).toBeTruthy(),
    );
    expect(container.querySelector(".composer-controls")).toBeTruthy();

    // Global hotkey Cmd+2 jumps to Mika
    fireEvent.keyDown(window, { key: "2", metaKey: true });
    await waitFor(() =>
      expect(screen.getByRole("region", { name: /Mika agent pane/i })).toBeTruthy(),
    );

    // Global hotkey Cmd+0 jumps to Auto pane
    fireEvent.keyDown(window, { key: "0", metaKey: true });
    await waitFor(() =>
      expect(screen.getByRole("region", { name: /Auto agent pane/i })).toBeTruthy(),
    );
  });

  it("supports Centered Focus Desk, inline friend targeting, time-grouped Recent Sessions, and Cmd+K Quick Actions", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    mockApi.getBootstrap.mockResolvedValue({
      ...makeBootstrap(),
      conversations: [
        {
          id: "c-today",
          title: "Plan Q4 roadmap",
          summary: "Prioritized local-first memory and faster sync.",
          message_count: 4,
          mode: "think",
          updated_at: nowSec - 120,
        },
        {
          id: "c-yesterday",
          title: "Review onboarding copy",
          summary: "Tightened first-run prompts for new users.",
          message_count: 2,
          mode: "brief",
          updated_at: nowSec - 86400,
        },
        {
          id: "c-earlier",
          title: "SQLite migration checks",
          summary: "Verified idempotent ALTER TABLE guards.",
          message_count: 6,
          mode: "deep",
          updated_at: nowSec - 86400 * 20,
        },
      ],
    });

    const { container } = render(<App />);
    await waitFor(() => expect(container.querySelector(".home-studio-grid")).toBeTruthy());
    expect(screen.getByText(/The Squad Bench/i)).toBeTruthy();
    expect(screen.queryByText(/Local Context Tray/i)).toBeNull();
    expect(screen.getByText(/Recent Sessions/i)).toBeTruthy();
    expect(screen.getByText("Today")).toBeTruthy();
    expect(screen.getByText("Yesterday")).toBeTruthy();
    expect(screen.getByText("Earlier")).toBeTruthy();
    expect(screen.getByText("Prioritized local-first memory and faster sync.")).toBeTruthy();
    expect(container.querySelector("[data-saku-logo-mark='true']")).toBeTruthy();

    // Select Mika target chip on Home Desk & submit a prompt
    const chooser = screen.getByRole("group", { name: /Choose who answers/i });
    const mikaChip = Array.from(chooser.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Mika"),
    );
    expect(mikaChip).toBeTruthy();
    fireEvent.click(mikaChip!);

    const input = screen.getByPlaceholderText(/Ask Mika about your vault/i);
    fireEvent.change(input, { target: { value: "Plan my week" } });
    fireEvent.click(screen.getByRole("button", { name: /Ask Mika/i }));

    await waitFor(() => expect(mockApi.sendChatMessage).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.getByRole("region", { name: /Mika agent pane/i })).toBeTruthy(),
    );

    // Cmd+K opens palette with Quick Actions when empty, and search results when typing
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const dialog = await screen.findByRole("dialog", { name: /Global hybrid search/i });
    expect(dialog.querySelector(".palette-quick-actions")).toBeTruthy();

    const searchInput = screen.getByPlaceholderText(/Search notes and vault/i);
    fireEvent.change(searchInput, { target: { value: "Pocket" } });
    await waitFor(() => expect(screen.getByText(/Pocket Note/i)).toBeTruthy());
  });

  it("mounts Local Context Tray inside Vault right rail, fixes Indexed Vault scrollbar spacing, and replaces old ring logo", async () => {
    const { VaultExplorerView } = await import("../components/VaultExplorerView");
    mockApi.vaultAuthStatus.mockResolvedValue({
      configured: false,
      unlocked: true,
      auto_lock_minutes: 15,
      shield_ai_when_locked: false,
      last_activity_at: null,
    });
    mockApi.vaultListTree.mockResolvedValue([]);
    mockApi.vaultListTrash.mockResolvedValue([]);
    mockApi.vaultGetOverview.mockResolvedValue({
      vault_path: "/tmp/saku-vault",
      total_files: 0,
      total_bytes: 0,
      by_folder: [],
      recent_activity: [],
    });

    const onResync = vi.fn();
    const { container } = render(
      <VaultExplorerView
        vaultPath="/tmp/saku-vault"
        uiPrefs={{ ...DEFAULT_UI_PREFS, ...makeBootstrap().ui_prefs }}
        onVaultMutated={async () => {}}
        stats={{
          doc_count: 2,
          chunk_count: 5,
          watched_folders: ["/Users/demo/Notes"],
          embedding_backend: "local-hash",
        }}
        syncing={false}
        onResync={onResync}
        onGoSources={() => {}}
      />,
    );

    await waitFor(() => expect(screen.getByText(/Local Context Tray/i)).toBeTruthy());
    expect(container.querySelector(".vault-right-rail")?.textContent).toContain("Local Context Tray");
    fireEvent.click(screen.getByRole("button", { name: /Resync Vault/i }));
    expect(onResync).toHaveBeenCalledTimes(1);

    // @ts-expect-error node:fs available in Vitest
    const fs = await import("node:fs");
    const css = fs.readFileSync("src/styles/app.css", "utf8") as string;
    const home = fs.readFileSync("src/components/HomeBentoView.tsx", "utf8") as string;
    const appSrc = fs.readFileSync("src/App.tsx", "utf8") as string;
    const onboardingSrc = fs.readFileSync("src/components/OnboardingModal.tsx", "utf8") as string;
    const sourcesSrc = fs.readFileSync("src/components/SourcesView.tsx", "utf8") as string;

    expect(css).not.toContain("background-image: radial-gradient");
    expect(css).not.toMatch(/\.bubble\.assistant\s*\{[^}]*border-left:\s*3px/s);
    expect(css).not.toMatch(/\.rail-logo\s*\{[^}]*font-weight:\s*700/s);
    expect(css).toMatch(/\.indexed-vault-list\s*\{[^}]*scrollbar-gutter:\s*stable/s);
    expect(css).toMatch(/\.indexed-vault-list\s*\{[^}]*padding-right:\s*12px/s);
    expect(sourcesSrc).toContain("indexed-vault-list");
    expect(appSrc).not.toContain('strokeDasharray="44 10"');
    expect(onboardingSrc).not.toContain('strokeDasharray="44 10"');
    expect(home).not.toContain("Welcome back");
    expect(home).not.toContain("👋");
    expect(home).not.toContain("Local Context Tray");
    expect(home).not.toContain("Watched Folders");
  });

  it("wires 1-click Summarize Session action inside Workspace pane header", async () => {
    const onSummarizeSession = vi.fn().mockResolvedValue({
      id: "conv-1",
      title: "Architecture summary",
      summary: "Summarized session notes.",
      message_count: 2,
      mode: "think",
      updated_at: 200,
    });
    mockApi.sendChatMessage.mockResolvedValueOnce({
      id: 2,
      conversation_id: "conv-1",
      role: "assistant",
      content: "Ready.",
      citations: [],
      created_at: 150,
    });

    render(<App />);
    await waitFor(() => expect(screen.getByText(/Earan's Desk/i)).toBeTruthy());

    // Direct WorkspaceView test via dynamic import keeps wiring clean
    const { WorkspaceView } = await import("../components/WorkspaceView");
    const boot = makeBootstrap();
    render(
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
            messages: [
              {
                id: 1,
                conversation_id: "conv-1",
                role: "user",
                content: "Hey Saku help me design SAKU",
                citations: [],
                created_at: 100,
              },
              {
                id: 2,
                conversation_id: "conv-1",
                role: "assistant",
                content: "Let us streamline the workspace.",
                citations: [],
                created_at: 110,
              },
            ],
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
          avatarState: "idle",
          sending: false,
          errorMsg: null,
          isAuto: true,
        }}
        activeTabId="pane-1"
        routing={boot.routing}
        stats={boot.stats}
        documents={[]}
        conversations={[]}
        avatarCustomizations={{
          saku: { characterId: "saku", bgColor: "#FCE7F3", shape: "squircle", expression: "happy", eyewear: "auto", flair: true },
          mika: { characterId: "mika", bgColor: "#FFFBEB", shape: "squircle", expression: "default", eyewear: "auto", flair: true },
          ren: { characterId: "ren", bgColor: "#FEF3C7", shape: "squircle", expression: "default", eyewear: "auto", flair: true },
          nori: { characterId: "nori", bgColor: "#DCFCE7", shape: "squircle", expression: "focused", eyewear: "auto", flair: true },
          kumo: { characterId: "kumo", bgColor: "#F3F4F6", shape: "squircle", expression: "default", eyewear: "auto", flair: true },
        }}
        agentGrowth={[]}
        reducedMotion={false}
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
        onSummarizeSession={onSummarizeSession}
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

    const sumBtn = screen.getByRole("button", { name: /Summarize session/i });
    fireEvent.click(sumBtn);
    await waitFor(() => expect(onSummarizeSession).toHaveBeenCalledWith("pane-1"));
  });

  it("hides brief greeting sessions from Home, prevents blackout wait transitions, docks cleanly without overlap, and uses clean Email layout", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    mockApi.getBootstrap.mockResolvedValue({
      ...makeBootstrap(),
      conversations: [
        {
          id: "conv-trivial-1",
          title: "hi",
          summary: "Hi! How can I help?",
          message_count: 2,
          mode: "brief",
          updated_at: nowSec - 30,
        },
        {
          id: "conv-trivial-2",
          title: "Hi mikaaaaaa",
          summary: "Ready whenever you are.",
          message_count: 3,
          mode: "brief",
          updated_at: nowSec - 60,
        },
        {
          id: "conv-trivial-3",
          title: "hi saku",
          summary: "Let's go.",
          message_count: 3,
          mode: "think",
          updated_at: nowSec - 90,
        },
        {
          id: "conv-substantive",
          title: "Plan Q4 product launch",
          summary: "Outlined launch checklist, owners, and release dates.",
          message_count: 4,
          mode: "think",
          updated_at: nowSec - 120,
        },
      ],
    });

    render(<App />);
    await waitFor(() => expect(screen.getByText("Plan Q4 product launch")).toBeTruthy());
    expect(screen.queryByText(/^hi$/i)).toBeNull();
    expect(screen.queryByText(/Hi mikaaaaaa/i)).toBeNull();
    expect(screen.queryByText(/^hi saku$/i)).toBeNull();

    // @ts-expect-error node:fs available in Vitest
    const fs = await import("node:fs");
    const appSrc = fs.readFileSync("src/App.tsx", "utf8") as string;
    const css = fs.readFileSync("src/styles/app.css", "utf8") as string;
    const sourcesSrc = fs.readFileSync("src/components/SourcesView.tsx", "utf8") as string;

    const dockRule = css.match(/\.studio-dock\s*\{[\s\S]*?\n\}/)?.[0] ?? "";
    expect(dockRule).not.toContain("position: fixed");
    expect(appSrc).not.toMatch(/AnimatePresence[^>]*mode=\{[^}]*"wait"/);
    expect(sourcesSrc).toContain("email-form-grid");
    expect(sourcesSrc).toContain("input-with-action");
    expect(css).toContain(".email-form-grid");
    expect(css).toContain(".input-with-action");
  });
});
