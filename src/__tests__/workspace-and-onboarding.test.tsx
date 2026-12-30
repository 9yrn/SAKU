import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { BootstrapState, StreamEventPayload } from "../types";

const { streamHandlers, mockApi } = vi.hoisted(() => {
  const streamHandlers: Array<(payload: StreamEventPayload) => void> = [];
  const mockApi = {
    getBootstrap: vi.fn<() => Promise<BootstrapState>>(),
    addWatchedFolder: vi.fn(),
    removeWatchedFolder: vi.fn(),
    resyncSources: vi.fn(),
    ingestDropboxText: vi.fn(),
    ingestDropboxFile: vi.fn(),
    ingestDropboxBytes: vi.fn(),
    deleteDocument: vi.fn(),
    updateBlocklist: vi.fn(),
    saveSettings: vi.fn(),
    verifyProvider: vi.fn(),
    disableProvider: vi.fn(),
    getConversationMessages: vi.fn(),
    deleteConversation: vi.fn(),
    globalSearch: vi.fn(),
    sendChatMessage: vi.fn(),
    autoClassifyPrompt: vi.fn().mockResolvedValue({ avatar_id: "nori", reason: "Research" }),
    getPersonaProfiles: vi.fn().mockResolvedValue([]),
    teachFriendMemory: vi.fn().mockResolvedValue([]),
    deleteFriendMemory: vi.fn().mockResolvedValue([]),
    detectEverydaySources: vi.fn().mockResolvedValue([]),
    connectWebUrl: vi.fn(),
    importAppContextFile: vi.fn(),
    connectCodeProject: vi.fn(),
    captureDailyNote: vi.fn(),
    runBenchmarks: vi.fn(),
    toggleQuickWindow: vi.fn().mockResolvedValue(undefined),
    openMainWindow: vi.fn().mockResolvedValue(undefined),
    configureQuickAccess: vi.fn().mockResolvedValue({
      menu_bar_active: true,
      shortcut_active: true,
      shortcut_label: "Option+Space",
      note: "",
    }),
    onChatStream: vi.fn(async (handler: (payload: StreamEventPayload) => void) => {
      streamHandlers.push(handler);
      return () => {
        const idx = streamHandlers.indexOf(handler);
        if (idx >= 0) streamHandlers.splice(idx, 1);
      };
    }),
  };
  return { streamHandlers, mockApi };
});

vi.mock("../bridge", () => ({
  api: mockApi,
}));

vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: vi.fn().mockRejectedValue(new Error("no webview")),
  }),
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(),
}));

import { App } from "../App";
import { SettingsView } from "../components/SettingsView";

function makeBootstrap(overrides?: Partial<BootstrapState>): BootstrapState {
  return {
    conversations: [],
    stats: {
      doc_count: 1,
      chunk_count: 2,
      watched_folders: ["/Users/demo/Notes"],
      embedding_backend: "local-hash",
    },
    documents: [
      {
        id: 42,
        source_kind: "note",
        path_or_ref: "/Users/demo/Notes/launch.md",
        title: "Launch Plan",
        updated_at: 1700000000,
        byte_len: 512,
        chunk_count: 2,
        category: "projects",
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
      default_provider: "openai",
      default_model: "gpt-4o-mini",
      ollama_url: "http://127.0.0.1:11434",
      fast_model: "gpt-4o-mini",
      reasoning_model: "gpt-4o-mini",
      heavy_model: "gpt-4o",
      enabled_providers: ["openai", "gemini"],
      provider_models: {
        openai: ["gpt-4o-mini", "gpt-4o"],
        gemini: ["gemini-2.5-flash", "gemini-2.5-pro"],
      },
      selected_models: {
        openai: "gpt-4o-mini",
        gemini: "gemini-2.5-flash",
      },
    },
    ui_prefs: {
      onboarding_completed: true,
      user_name: "Alex",
      active_theme: "cupertino-daylight",
      font_preset: "rounded",
      default_avatar: "saku",
      workspace_layout: "split",
    },
    provider_auth: [
      {
        provider: "openai",
        cli_name: "codex",
        cli_installed: true,
        authenticated: true,
        status_label: "Signed in (ChatGPT subscription)",
        login_command: "codex login",
        install_hint: "npm install -g @openai/codex",
      },
      {
        provider: "anthropic",
        cli_name: "claude",
        cli_installed: true,
        authenticated: false,
        status_label: "claude CLI detected — click Connect & Load Models",
        login_command: "claude auth login",
        install_hint: "npm install -g @anthropic-ai/claude-code",
      },
      {
        provider: "gemini",
        cli_name: "agy",
        cli_installed: true,
        authenticated: true,
        status_label: "Signed in (Google OAuth)",
        login_command: "agy login",
        install_hint: "curl -fsSL https://antigravity.google/install.sh | sh",
      },
    ],
    blocklist: [".env"],
    agent_growth: [
      { avatar_id: "saku", xp: 20, level: 1, level_title: "Sprout", tasks_completed: 2, memories: [] },
      { avatar_id: "ren", xp: 10, level: 1, level_title: "Sprout", tasks_completed: 1, memories: [] },
      { avatar_id: "nori", xp: 60, level: 2, level_title: "Budding", tasks_completed: 5, memories: [{ id: "m1", note: "Prefer bulleted briefs", kind: "preference", created_at: 1 }] },
      { avatar_id: "mika", xp: 0, level: 1, level_title: "Sprout", tasks_completed: 0, memories: [] },
      { avatar_id: "kumo", xp: 0, level: 1, level_title: "Sprout", tasks_completed: 0, memories: [] },
    ],
    vault_path: "/Users/demo/context-vault",
    ...overrides,
  };
}

describe("Onboarding, Settings Providers & Multi-Pane Workspace", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    streamHandlers.length = 0;
    Element.prototype.scrollIntoView = vi.fn();
    mockApi.saveSettings.mockResolvedValue(undefined);
    mockApi.globalSearch.mockResolvedValue([]);
  });

  it("guides new users through onboarding, verifies a provider to show models, and saves completion", async () => {
    const boot = makeBootstrap({
      ui_prefs: { onboarding_completed: false, user_name: "" },
      routing: {
        default_provider: "local",
        default_model: "qwen3-4b-q4",
        ollama_url: "http://127.0.0.1:11434",
        fast_model: "qwen3-4b-q4",
        reasoning_model: "qwen3-4b-q4",
        heavy_model: "qwen3-4b-q4",
        enabled_providers: [],
        provider_models: {},
        selected_models: {},
      },
    });
    mockApi.getBootstrap.mockResolvedValue(boot);
    mockApi.verifyProvider.mockResolvedValue({
      provider: "gemini",
      models: ["gemini-4-hydrogen-low", "claude-sonnet-5-5-medium"],
      selected_model: "gemini-4-hydrogen-low",
      routing: {
        ...boot.routing,
        default_provider: "gemini",
        default_model: "gemini-4-hydrogen-low",
        enabled_providers: ["gemini"],
        provider_models: { gemini: ["gemini-4-hydrogen-low", "claude-sonnet-5-5-medium"] },
        selected_models: { gemini: "gemini-4-hydrogen-low" },
      },
      provider_auth: [
        {
          provider: "gemini",
          cli_name: "agy",
          cli_installed: true,
          authenticated: true,
          status_label: "Signed in (Google OAuth)",
          login_command: "agy login",
          install_hint: "curl -fsSL https://antigravity.google/install.sh | sh",
        },
      ],
    });

    render(<App />);

    await waitFor(() => expect(screen.getByRole("dialog", { name: /Welcome to SAKU/i })).toBeTruthy());

    fireEvent.change(screen.getByPlaceholderText(/Your first name/i), {
      target: { value: "Sam" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Continue$/i }));

    // Step 2: Friends picker
    fireEvent.click(screen.getByRole("button", { name: /Select Mika/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Continue$/i }));

    // Step 3: Consumer subscription CLI connect (zero API key)
    fireEvent.click(screen.getByRole("tab", { name: /Google \(agy\)/i }));
    fireEvent.click(screen.getByRole("button", { name: /Connect & Enable Google \(agy\)/i }));

    await waitFor(() => {
      expect(mockApi.verifyProvider).toHaveBeenCalledWith("gemini");
      expect(screen.getByText("claude-sonnet-5-5-medium")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /^Continue$/i }));
    fireEvent.click(screen.getByRole("button", { name: /Finish Setup/i }));

    await waitFor(() => {
      expect(mockApi.saveSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          uiPrefs: expect.objectContaining({
            onboarding_completed: true,
            user_name: "Sam",
            default_avatar: "mika",
          }),
        }),
      );
    });
  });

  it("verifies providers in Settings to expose available models and switches font preset", async () => {
    const boot = makeBootstrap();
    const onVerifyProvider = vi.fn().mockResolvedValue({
      provider: "anthropic",
      models: ["claude-3-7-sonnet-latest", "claude-3-5-haiku-latest"],
      selected_model: "claude-3-7-sonnet-latest",
      routing: {
        ...boot.routing,
        enabled_providers: ["openai", "gemini", "anthropic"],
        provider_models: {
          ...boot.routing.provider_models,
          anthropic: ["claude-3-7-sonnet-latest", "claude-3-5-haiku-latest"],
        },
        selected_models: {
          ...boot.routing.selected_models,
          anthropic: "claude-3-7-sonnet-latest",
        },
      },
      provider_auth: boot.provider_auth,
    });
    const onSaveUiPrefs = vi.fn().mockResolvedValue(undefined);

    render(
      <SettingsView
        routing={boot.routing}
        providerAuth={boot.provider_auth}
        uiPrefs={{
          active_theme: "cupertino-daylight",
          custom_themes: [],
          density: "spacious",
          rail_expanded: true,
          mode_reactive_accent: true,
          reduced_motion: false,
          user_name: "Alex",
          onboarding_completed: true,
          font_preset: "rounded",
          default_avatar: "saku",
          avatar_customizations: {
            saku: { characterId: "saku", bgColor: "#EDE9FE", shape: "squircle", expression: "happy", eyewear: "auto", flair: true },
            mika: { characterId: "mika", bgColor: "#E0F2FE", shape: "squircle", expression: "focused", eyewear: "square", flair: true },
            ren: { characterId: "ren", bgColor: "#FEF3C7", shape: "circle", expression: "wink", eyewear: "round", flair: true },
            nori: { characterId: "nori", bgColor: "#DCFCE7", shape: "squircle", expression: "focused", eyewear: "round", flair: true },
            kumo: { characterId: "kumo", bgColor: "#F3F4F6", shape: "card", expression: "default", eyewear: "none", flair: false },
          },
          workspace_layout: "tabs",
          menu_bar_enabled: true,
          quick_shortcut_enabled: true,
          autonomous_handoffs: true,
          allow_vault_writes: true,
        }}
        agentGrowth={boot.agent_growth ?? []}
        personaDocs={[]}
        onSaveRouting={vi.fn().mockResolvedValue(undefined)}
        onVerifyProvider={onVerifyProvider}
        onDisableProvider={vi.fn().mockResolvedValue(undefined)}
        onSaveUiPrefs={onSaveUiPrefs}
        onReplayOnboarding={vi.fn()}
        onRunBenchmarks={vi.fn().mockResolvedValue({
          chunks_per_sec: 5000,
          search_p50_ms: 0.4,
          search_p95_ms: 1.2,
          router_accuracy_pct: 100,
          router_passed: 15,
          router_total: 15,
        })}
      />,
    );

    const claudeHeading = screen.getByRole("heading", { name: /Anthropic Claude/i });
    const claudeCard = claudeHeading.closest("section")!;
    fireEvent.click(within(claudeCard).getByRole("button", { name: /Connect & Load Models/i }));

    await waitFor(() => {
      expect(onVerifyProvider).toHaveBeenCalledWith("anthropic");
      expect(screen.getAllByText("claude-3-7-sonnet-latest").length).toBeGreaterThan(0);
    });

    fireEvent.click(screen.getByRole("tab", { name: /Appearance & General/i }));
    fireEvent.click(screen.getByRole("button", { name: /Editorial Serif/i }));
    expect(onSaveUiPrefs).toHaveBeenCalledWith(
      expect.objectContaining({ font_preset: "editorial" }),
    );
  });

  it("isolates concurrent multi-pane streams, toggles per-pane models, and shares Local Context + pinned notes", async () => {
    const boot = makeBootstrap();
    mockApi.getBootstrap.mockResolvedValue(boot);
    mockApi.sendChatMessage.mockImplementation(async (convId: string, prompt: string) => ({
      id: Math.floor(Math.random() * 10000),
      conversation_id: convId,
      role: "assistant",
      content: `Reply to ${prompt}`,
      citations: [],
      created_at: 1700000100,
    }));

    render(<App />);
    await waitFor(() => expect(screen.getByText(/Good/i)).toBeTruthy());

    // Enter Workspace
    fireEvent.click(screen.getByRole("button", { name: /^Workspace$/i }));

    // Add second friend pane
    fireEvent.click(screen.getByRole("button", { name: /Add Friend Pane/i }));
    expect(screen.getAllByPlaceholderText(/Message /i)).toHaveLength(2);

    // Toggle Pane 2's model to gemini-2.5-pro via ModelPicker popover
    const modelTriggers = screen.getAllByLabelText(/Model for /i);
    expect(modelTriggers).toHaveLength(2);
    fireEvent.click(modelTriggers[1]);
    fireEvent.click(screen.getByRole("menuitem", { name: /Gemini 2\.5 Pro/i }));

    // Send message in Pane 1 and confirm stream isolation
    const inputs = screen.getAllByPlaceholderText(/Message /i);
    fireEvent.change(inputs[0], { target: { value: "Draft launch timeline" } });
    fireEvent.submit(inputs[0].closest("form")!);

    await waitFor(() => expect(mockApi.sendChatMessage).toHaveBeenCalledTimes(1));
    const pane1ConvId = mockApi.sendChatMessage.mock.calls[0][0];

    act(() => {
      for (const h of streamHandlers) {
        h({ conversation_id: pane1ConvId, state: "delta", delta: "Pane1OnlyChunk" });
      }
    });

    expect(screen.getAllByText(/Reply to Draft launch timeline/i)).toHaveLength(1);

    // Open Local Context Menu & scope to docId 42
    fireEvent.click(screen.getByRole("button", { name: /Local Context/i }));
    const docCheckbox = screen.getByLabelText(/Launch Plan/i);
    fireEvent.click(docCheckbox);
    fireEvent.click(screen.getByRole("button", { name: /Close context menu/i }));

    // Pin Pane 1's reply to Shared Context
    fireEvent.click(screen.getByRole("button", { name: /Pin to Context/i }));

    // Send from Pane 2 and verify it receives doc_ids: [42], shared_notes, and gemini-2.5-pro override
    const refreshedInputs = screen.getAllByPlaceholderText(/Message /i);
    fireEvent.change(refreshedInputs[1], { target: { value: "Check risks" } });
    fireEvent.submit(refreshedInputs[1].closest("form")!);

    await waitFor(() => expect(mockApi.sendChatMessage).toHaveBeenCalledTimes(2));
    const [, , , options] = mockApi.sendChatMessage.mock.calls[1];
    expect(options).toEqual(
      expect.objectContaining({
        providerOverride: "gemini",
        modelOverride: "gemini-2.5-pro",
        contextScope: expect.objectContaining({
          doc_ids: [42],
          shared_notes: [
            expect.objectContaining({
              content: "Reply to Draft launch timeline",
            }),
          ],
        }),
      }),
    );

    // Ask All broadcast sends to both panes
    const askAllInput = screen.getByPlaceholderText(/Ask all 2 friends together/i);
    fireEvent.change(askAllInput, { target: { value: "Team sync check" } });
    fireEvent.submit(askAllInput.closest("form")!);

    await waitFor(() => expect(mockApi.sendChatMessage).toHaveBeenCalledTimes(4));
  });

  it("immediately switches active chat pane model when changed in Settings, Pane header, or Provider refresh and persists selection", async () => {
    const boot = makeBootstrap({
      routing: {
        default_provider: "gemini",
        default_model: "gemini-3.5-flash-lite",
        ollama_url: "http://127.0.0.1:11434",
        fast_model: "llama3.2:latest",
        reasoning_model: "llama3.2:latest",
        heavy_model: "llama3.2:latest",
        enabled_providers: ["gemini"],
        provider_models: {
          gemini: ["gemini-3.5-flash-lite", "gemini-4-hydrogen"],
        },
        selected_models: {
          gemini: "gemini-3.5-flash-lite",
        },
      },
    });
    mockApi.getBootstrap.mockResolvedValue(boot);
    mockApi.sendChatMessage.mockImplementation(async (convId: string, prompt: string) => ({
      id: Math.floor(Math.random() * 10000),
      conversation_id: convId,
      role: "assistant",
      content: `Reply: ${prompt}`,
      citations: [],
      created_at: 1700000200,
    }));

    render(<App />);
    await waitFor(() => expect(screen.getByText(/Good/i)).toBeTruthy());

    // 1. Switch model in Settings -> Workspace pane must adopt gemini-4-hydrogen immediately
    fireEvent.click(screen.getByRole("button", { name: /^Settings$/i }));
    fireEvent.change(screen.getByLabelText(/Default gemini model/i), {
      target: { value: "gemini-4-hydrogen" },
    });

    await waitFor(() => {
      expect(mockApi.saveSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          routing: expect.objectContaining({
            default_provider: "gemini",
            default_model: "gemini-4-hydrogen",
            selected_models: expect.objectContaining({ gemini: "gemini-4-hydrogen" }),
          }),
        }),
      );
    });

    fireEvent.click(screen.getByRole("button", { name: /^Workspace$/i }));
    const paneTrigger = screen.getByLabelText(/Model for /i);
    expect(paneTrigger.textContent).toContain("Gemini 4 Hydrogen");

    const input = screen.getByPlaceholderText(/Message /i);
    fireEvent.change(input, { target: { value: "Test switch 1" } });
    fireEvent.submit(input.closest("form")!);

    await waitFor(() => expect(mockApi.sendChatMessage).toHaveBeenCalledTimes(1));
    expect(mockApi.sendChatMessage.mock.calls[0][3]).toEqual(
      expect.objectContaining({
        providerOverride: "gemini",
        modelOverride: "gemini-4-hydrogen",
      }),
    );

    // 2. Switch model inside Workspace pane header -> persists to routing and sends with new model
    fireEvent.click(paneTrigger);
    fireEvent.click(screen.getByRole("menuitem", { name: /Gemini 3\.5 Flash Lite/i }));
    await waitFor(() => {
      expect(mockApi.saveSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          routing: expect.objectContaining({
            default_model: "gemini-3.5-flash-lite",
            selected_models: expect.objectContaining({ gemini: "gemini-3.5-flash-lite" }),
          }),
        }),
      );
    });

    fireEvent.change(screen.getByPlaceholderText(/Message /i), {
      target: { value: "Test switch 2" },
    });
    fireEvent.submit(screen.getByPlaceholderText(/Message /i).closest("form")!);

    await waitFor(() => expect(mockApi.sendChatMessage).toHaveBeenCalledTimes(2));
    expect(mockApi.sendChatMessage.mock.calls[1][3]).toEqual(
      expect.objectContaining({
        providerOverride: "gemini",
        modelOverride: "gemini-3.5-flash-lite",
      }),
    );

    // 3. Refreshing provider with pruned list heals active pane if its model was removed
    mockApi.verifyProvider.mockResolvedValue({
      provider: "gemini",
      models: ["gemini-4-hydrogen"],
      selected_model: "gemini-4-hydrogen",
      routing: {
        ...boot.routing,
        default_model: "gemini-4-hydrogen",
        provider_models: { gemini: ["gemini-4-hydrogen"] },
        selected_models: { gemini: "gemini-4-hydrogen" },
      },
      provider_auth: boot.provider_auth,
    });
    fireEvent.click(screen.getByRole("button", { name: /^Settings$/i }));
    fireEvent.click(screen.getByRole("button", { name: /Refresh gemini/i }));

    await waitFor(() => expect(mockApi.verifyProvider).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: /^Workspace$/i }));
    expect(screen.getByLabelText(/Model for /i).textContent).toContain("Gemini 4 Hydrogen");
  });

  it("defaults to Tabbed Workspace with Auto-Router tab, Growth teaching, Connectors, and Dev Benchmarks", async () => {
    const boot = makeBootstrap({
      ui_prefs: {
        onboarding_completed: true,
        user_name: "Alex",
        active_theme: "cupertino-daylight",
        font_preset: "rounded",
        default_avatar: "saku",
        workspace_layout: "tabs",
      },
    });
    mockApi.getBootstrap.mockResolvedValue(boot);
    mockApi.sendChatMessage.mockResolvedValue({
      id: 901,
      conversation_id: "auto-conv",
      role: "assistant",
      content: "Structured findings report.",
      citations: [],
      created_at: 1700000300,
      agent_id: "nori",
      route_reason: "Research & structured report — Nori digs into evidence",
    });
    mockApi.teachFriendMemory.mockResolvedValue([
      ...(boot.agent_growth ?? []).filter((g) => g.avatar_id !== "saku"),
      {
        avatar_id: "saku",
        xp: 35,
        level: 1,
        level_title: "Sprout",
        tasks_completed: 2,
        memories: [{ id: "m2", note: "Keep coffee reminders short", kind: "taught", created_at: 2 }],
      },
    ]);
    mockApi.connectWebUrl.mockResolvedValue({
      indexed: 1,
      skipped: 0,
      stats: { ...boot.stats, doc_count: 2 },
      documents: [
        ...boot.documents,
        {
          id: 99,
          source_kind: "note",
          path_or_ref: "/Users/demo/context-vault/apps/web-clips/guide.md",
          title: "Clipped Guide",
          updated_at: 1700000300,
          byte_len: 200,
          chunk_count: 1,
          category: "apps",
        },
      ],
    });
    mockApi.runBenchmarks.mockResolvedValue({
      chunks_per_sec: 4800,
      search_p50_ms: 0.5,
      search_p95_ms: 1.4,
      router_accuracy_pct: 100,
      router_passed: 15,
      router_total: 15,
    });

    render(<App />);
    await waitFor(() => expect(screen.getByText(/Good/i)).toBeTruthy());

    // Enter Workspace -> defaults to Tabbed mode (1 visible composer, plus ✨ Auto tab)
    fireEvent.click(screen.getByRole("button", { name: /^Workspace$/i }));
    expect(screen.getByRole("tab", { name: /Auto/i })).toBeTruthy();
    expect(screen.getAllByPlaceholderText(/Message /i)).toHaveLength(1);

    // Switch to ✨ Auto tab and prompt without selecting a friend
    fireEvent.click(screen.getByRole("tab", { name: /Auto/i }));
    const autoInput = screen.getByPlaceholderText(/Ask anything — SAKU picks/i);
    fireEvent.change(autoInput, { target: { value: "Write a research report on local AI" } });
    fireEvent.submit(autoInput.closest("form")!);

    await waitFor(() =>
      expect(mockApi.sendChatMessage).toHaveBeenCalledWith(
        expect.any(String),
        "Write a research report on local AI",
        expect.any(Object),
        expect.objectContaining({ autoRoute: true }),
      ),
    );
    await waitFor(() => expect(screen.getByText(/Auto-picked Nori/i)).toBeTruthy());

    // Switch to Saku tab and teach a memory
    fireEvent.click(screen.getByRole("tab", { name: /Saku/i }));
    fireEvent.click(screen.getByRole("button", { name: /Growth & Memory/i }));
    fireEvent.change(screen.getByPlaceholderText(/Teach Saku a preference/i), {
      target: { value: "Keep coffee reminders short" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Teach$/i }));
    await waitFor(() =>
      expect(mockApi.teachFriendMemory).toHaveBeenCalledWith("saku", "Keep coffee reminders short"),
    );

    // Check Sources connectors & category filtering
    fireEvent.click(screen.getByRole("button", { name: /^Sources$/i }));
    fireEvent.change(screen.getByPlaceholderText(/https:\/\/example\.com/i), {
      target: { value: "https://example.com/guide" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Clip URL/i }));
    await waitFor(() => expect(mockApi.connectWebUrl).toHaveBeenCalledWith("https://example.com/guide"));
    fireEvent.click(screen.getByRole("button", { name: /Connected Apps/i }));
    expect(screen.getByText("Clipped Guide")).toBeTruthy();

    // Check Settings layout toggle & Dev Benchmarks
    fireEvent.click(screen.getByRole("button", { name: /^Settings$/i }));
    fireEvent.click(screen.getByRole("tab", { name: /Dev & Benchmarks/i }));
    fireEvent.click(screen.getByRole("button", { name: /Run Benchmarks/i }));
    await waitFor(() => expect(screen.getByText(/100% \(15\/15\)/i)).toBeTruthy());
  });
});
