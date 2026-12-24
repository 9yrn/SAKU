import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { BootstrapState, ChatMessage, RoutingConfig } from "../types";
import { DEFAULT_UI_PREFS } from "../types";

const { mockApi } = vi.hoisted(() => {
  const mockApi = {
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
        doc_id: 77,
        doc_title: "Launch Plan",
        heading: "Goals",
        path_or_ref: "/vault/launch.md",
        source_kind: "note",
        start_line: 1,
        end_line: 5,
        snippet: "Ship cleanly with tests.",
        citation_id: "S1",
        score: 0.9,
        updated_at: 1700000000,
      },
    ]),
    saveSettings: vi.fn().mockResolvedValue(undefined),
    sendChatMessage: vi.fn<(...args: unknown[]) => Promise<ChatMessage>>(),
    getConversationMessages: vi.fn().mockResolvedValue([]),
    summarizeConversationSession: vi.fn(),
    onChatStream: vi.fn(async () => () => {}),
    onToolApproval: vi.fn(async () => () => {}),
    listPendingToolApprovals: vi.fn().mockResolvedValue([]),
    listMcpServers: vi.fn().mockResolvedValue([]),
    getLocalRuntimeStatus: vi.fn().mockResolvedValue({
      total_ram_gb: 16,
      recommended_model_id: "qwen3-8b-q4",
      binary_installed: false,
      running: false,
      running_model_id: null,
      endpoint_url: null,
      catalog: [],
    }),
    setupLocalModel: vi.fn(),
    getSemanticEmbeddingStatus: vi.fn().mockResolvedValue({
      model_name: "minishlab/potion-base-8M",
      installed: false,
      loaded: false,
      semantic_chunks: 0,
      total_chunks: 0,
    }),
    onLocalRuntimeProgress: vi.fn(),
  };
  return { mockApi };
});

vi.mock("../bridge", () => ({ api: mockApi }));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: vi.fn().mockRejectedValue(new Error("no webview")) }),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { App } from "../App";
import { QuickSakuWindow } from "../components/QuickSakuWindow";
import { SettingsView } from "../components/SettingsView";

const EMPTY_ROUTING: RoutingConfig = {
  ollama_url: "http://127.0.0.1:11434",
  openai_base_url: "https://api.openai.com/v1",
  default_provider: "ollama",
  default_model: "",
  fast_model: "",
  reasoning_model: "",
  heavy_model: "",
  enabled_providers: [],
  provider_models: {},
  selected_models: {},
};

function makeBootstrap(overrides?: Partial<BootstrapState>): BootstrapState {
  return {
    conversations: [],
    blocklist: [],
    documents: [],
    stats: {
      doc_count: 0,
      chunk_count: 0,
      watched_folders: [],
      embedding_backend: "local-hash",
    },
    behavior: {
      avatar_id: "saku",
      mode: "think",
      directness: 50,
      proactivity: 50,
      recency_bias: 50,
      rigor: 50,
      model_tier: "fast",
      reasoning_effort: "medium",
      temperature_override: null,
      max_tokens_override: null,
      personality_prompt: "",
    },
    routing: EMPTY_ROUTING,
    ui_prefs: { ...DEFAULT_UI_PREFS, onboarding_completed: true },
    api_keys: [],
    vault_path: "/Users/demo/context-vault",
    agent_growth: [],
    ...overrides,
  };
}

describe("Audit Fixes — Onboarding, Stale Refs, Streaming Races, Listener Cleanup & Legacy Quick SAKU", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });

  it("keeps Built-in Local AI routing returned by setupLocalModel without overwriting with stale routing", async () => {
    const updatedRouting: RoutingConfig = {
      ...EMPTY_ROUTING,
      default_provider: "local",
      default_model: "qwen3-8b-q4",
      local_url: "http://127.0.0.1:44123/v1",
      enabled_providers: ["local"],
      selected_models: { local: "qwen3-8b-q4" },
    };
    mockApi.setupLocalModel.mockResolvedValue({
      routing: updatedRouting,
      status: {
        total_ram_gb: 16,
        recommended_model_id: "qwen3-8b-q4",
        binary_installed: true,
        running: true,
        running_model_id: "qwen3-8b-q4",
        endpoint_url: "http://127.0.0.1:44123/v1",
        catalog: [],
      },
    });
    mockApi.getBootstrap.mockResolvedValue(
      makeBootstrap({ ui_prefs: { ...DEFAULT_UI_PREFS, onboarding_completed: false } }),
    );

    render(<App />);
    await waitFor(() => expect(screen.getByRole("button", { name: /Continue/i })).toBeTruthy());

    // Advance onboarding steps until the Built-in Local AI provider tab appears
    for (let i = 0; i < 4 && !screen.queryByRole("tab", { name: /Built-in Local AI/i }); i++) {
      const next = screen.queryByRole("button", { name: /^Continue$/i });
      if (next) fireEvent.click(next);
    }
    fireEvent.click(screen.getByRole("tab", { name: /Built-in Local AI/i }));
    await screen.findByText(/16 GB RAM detected/i);
    fireEvent.click(screen.getByRole("button", { name: /Install & Enable Built-in AI/i }));

    await waitFor(() => expect(mockApi.setupLocalModel).toHaveBeenCalledWith("qwen3-8b-q4"));
    await waitFor(() => expect(screen.getByText(/Built-in Local AI ready/i)).toBeTruthy());

    // Must NOT overwrite SQLite with stale empty enabled_providers
    const clobberCalls = mockApi.saveSettings.mock.calls.filter(
      (c) => (c[0] as { routing?: RoutingConfig })?.routing?.enabled_providers?.length === 0,
    );
    expect(clobberCalls.length).toBe(0);
  });

  it("sends fresh Nori behavior from Home quick ask and fresh doc_id from Cmd+K", async () => {
    mockApi.getBootstrap.mockResolvedValue(
      makeBootstrap({
        routing: {
          ...EMPTY_ROUTING,
          default_provider: "openai",
          default_model: "gpt-4o-mini",
          enabled_providers: ["openai"],
        },
      }),
    );
    mockApi.sendChatMessage.mockResolvedValue({
      id: 2,
      conversation_id: "c1",
      role: "assistant",
      content: "Done.",
      citations: [],
      created_at: 1700000010,
      agent_id: "nori",
    });

    render(<App />);
    await waitFor(() => expect(screen.getByPlaceholderText(/Ask across your vault/i)).toBeTruthy(), { timeout: 3000 });

    // Pick Nori chip and send prompt
    const input = screen.getByPlaceholderText(/Ask across your vault/i);
    const group = screen.getByRole("group", { name: /Choose who answers/i });
    fireEvent.click(within(group).getByRole("button", { name: /Nori/i }));
    fireEvent.change(input, { target: { value: "Compare two databases" } });
    fireEvent.submit(input.closest("form")!);

    await waitFor(() => expect(mockApi.sendChatMessage).toHaveBeenCalledTimes(1));
    const firstBehavior = mockApi.sendChatMessage.mock.calls[0][2] as { avatar_id: string };
    expect(firstBehavior.avatar_id).toBe("nori");

    // Open Cmd+K search and click Ask in Workspace on doc_id 77
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const searchInput = await screen.findByPlaceholderText(/Search/i);
    fireEvent.change(searchInput, { target: { value: "launch" } });
    fireEvent.keyDown(searchInput, { key: "Enter" });
    const askBtn = await screen.findByRole("button", { name: /Ask in Workspace/i });
    fireEvent.click(askBtn);

    await waitFor(() => expect(mockApi.sendChatMessage).toHaveBeenCalledTimes(2));
    const opts = mockApi.sendChatMessage.mock.calls[1][3] as {
      contextScope?: { doc_ids?: number[] };
    };
    expect(opts.contextScope?.doc_ids).toContain(77);
  });

  it("ignores abandoned stream completion after switching to New Chat", async () => {
    let resolveFirst!: (msg: ChatMessage) => void;
    mockApi.getBootstrap.mockResolvedValue(
      makeBootstrap({
        routing: {
          ...EMPTY_ROUTING,
          default_provider: "openai",
          default_model: "gpt-4o-mini",
          enabled_providers: ["openai"],
        },
      }),
    );
    mockApi.sendChatMessage.mockImplementation(
      () =>
        new Promise<ChatMessage>((res) => {
          resolveFirst = res;
        }),
    );

    render(<App />);
    await waitFor(() => expect(screen.getByPlaceholderText(/Ask across your vault/i)).toBeTruthy(), { timeout: 3000 });

    const homeInput = screen.getByPlaceholderText(/Ask across your vault/i);
    fireEvent.change(homeInput, { target: { value: "First question" } });
    fireEvent.submit(homeInput.closest("form")!);
    await waitFor(() => expect(mockApi.sendChatMessage).toHaveBeenCalledTimes(1));

    // Switch to a fresh conversation while the first request is still in flight
    const newChatBtn = screen.getByRole("button", { name: /New chat/i });
    fireEvent.click(newChatBtn);

    await act(async () => {
      resolveFirst({
        id: 99,
        conversation_id: "old-conv",
        role: "assistant",
        content: "STALE_REPLY_MUST_NOT_LEAK",
        citations: [],
        created_at: 1700000020,
      });
    });

    expect(screen.queryByText(/STALE_REPLY_MUST_NOT_LEAK/)).toBeNull();
  });

  it("cleans up SettingsView progress listener if unmounted before promise resolves", async () => {
    const unlistenSpy = vi.fn();
    let resolveListen!: (fn: () => void) => void;
    mockApi.onLocalRuntimeProgress.mockImplementation(
      () =>
        new Promise<() => void>((res) => {
          resolveListen = res;
        }),
    );

    const { unmount } = render(
      <SettingsView
        routing={EMPTY_ROUTING}
        apiKeys={[]}
        uiPrefs={DEFAULT_UI_PREFS}
        agentGrowth={[]}
        personaDocs={[]}
        onSaveRouting={vi.fn()}
        onVerifyProvider={vi.fn()}
        onDisableProvider={vi.fn()}
        onSaveUiPrefs={vi.fn()}
        onReplayOnboarding={vi.fn()}
        onRunBenchmarks={vi.fn()}
      />,
    );

    unmount();
    await act(async () => {
      resolveListen(unlistenSpy);
    });
    expect(unlistenSpy).toHaveBeenCalledTimes(1);
  });

  it("renders QuickSakuWindow cleanly for legacy default_avatar 'leo'", async () => {
    mockApi.getBootstrap.mockResolvedValue(
      makeBootstrap({
        ui_prefs: {
          ...DEFAULT_UI_PREFS,
          // @ts-expect-error legacy persisted avatar id
          default_avatar: "leo",
          avatar_customizations: undefined as unknown as typeof DEFAULT_UI_PREFS.avatar_customizations,
        },
      }),
    );

    render(<QuickSakuWindow />);
    await waitFor(() => expect(screen.getByPlaceholderText(/Ask/i)).toBeTruthy());
  });
});
