import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DEFAULT_AVATAR_CUSTOMIZATIONS, DEFAULT_UI_PREFS } from "../types";
import type { BootstrapState, PendingToolApproval, RoutingConfig } from "../types";

const { mockApi, capturedHandlers } = vi.hoisted(() => ({
  capturedHandlers: {
    toolApproval: null as ((payload: PendingToolApproval) => void) | null,
  },
  mockApi: {
    getBootstrap: vi.fn<() => Promise<BootstrapState>>(),
    listPendingToolApprovals: vi.fn().mockResolvedValue([]),
    resolveToolApproval: vi.fn().mockResolvedValue("Approved & executed."),
    onToolApproval: vi.fn(async (cb: (payload: PendingToolApproval) => void) => {
      capturedHandlers.toolApproval = cb;
      return () => {
        capturedHandlers.toolApproval = null;
      };
    }),
    onChatStream: vi.fn().mockResolvedValue(() => {}),
    onLocalRuntimeProgress: vi.fn().mockResolvedValue(() => {}),
    getLocalRuntimeStatus: vi.fn().mockResolvedValue({
      total_ram_gb: 8,
      recommended_model_id: "qwen3-4b-q4",
      binary_installed: false,
      running: false,
      running_model_id: null,
      endpoint_url: null,
      catalog: [],
    }),
    listMcpServers: vi.fn().mockResolvedValue([
      {
        id: "notes-mcp",
        name: "Notes MCP",
        transport: "stdio",
        command: "npx",
        args: ["-y", "notes-mcp"],
        url: "",
        enabled: true,
        pinned_schema_hash: "oldhash",
        schema_drifted: true,
        tools: [
          { name: "read_note", description: "Read note", input_schema: {}, read_only: true },
        ],
        last_checked_at: 1000,
      },
    ]),
    saveMcpServer: vi.fn().mockResolvedValue([]),
    deleteMcpServer: vi.fn().mockResolvedValue([]),
    refreshMcpServerTools: vi.fn().mockResolvedValue([]),
    repinMcpServerSchema: vi.fn().mockResolvedValue([]),
    getSemanticEmbeddingStatus: vi.fn().mockResolvedValue({
      installed: false,
      loaded: false,
      model_name: "minishlab/potion-base-8M",
      dim: 0,
      semantic_chunks: 0,
      total_chunks: 0,
    }),
    getPersonaProfiles: vi.fn().mockResolvedValue([]),
    detectEverydaySources: vi.fn().mockResolvedValue([]),
    listEmailAccounts: vi.fn().mockResolvedValue([]),
    vaultAuthStatus: vi.fn().mockResolvedValue({
      configured: false,
      unlocked: true,
      auto_lock_minutes: 15,
      shield_ai_when_locked: false,
      last_activity_at: 0,
    }),
    getLearningState: vi.fn().mockResolvedValue({
      avatar_id: "saku",
      rules: [],
      exemplar_count: 0,
      positive_feedback: 0,
      negative_feedback: 0,
    }),
    saveSettings: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock("../bridge", () => ({ api: mockApi }));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: vi.fn().mockResolvedValue(() => {}) }),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn().mockResolvedValue(null) }));

import { App } from "../App";
import { SettingsView } from "../components/SettingsView";

function makeRouting(): RoutingConfig {
  return {
    default_provider: "ollama",
    default_model: "llama3.2:latest",
    ollama_url: "http://127.0.0.1:11434",
    openai_base_url: "https://api.openai.com/v1",
    fast_model: "llama3.2:latest",
    reasoning_model: "llama3.2:latest",
    heavy_model: "llama3.2:latest",
    enabled_providers: ["ollama"],
    provider_models: { ollama: ["llama3.2:latest"] },
    selected_models: { ollama: "llama3.2:latest" },
  };
}

function makeBootstrap(): BootstrapState {
  return {
    documents: [],
    conversations: [],
    blocklist: [".env", "otp", "*.pem"],
    stats: {
      doc_count: 0,
      chunk_count: 0,
      watched_folders: [],
      embedding_backend: "local-hash",
    },
    behavior: {
      mode: "think",
      directness: 55,
      proactivity: 70,
      recency_bias: 60,
      rigor: 60,
      model_tier: "reasoning",
      temperature_override: null,
      max_tokens_override: null,
      reasoning_effort: "medium",
      avatar_id: "saku",
      personality_prompt: "",
    },
    routing: makeRouting(),
    ui_prefs: {
      ...DEFAULT_UI_PREFS,
      onboarding_completed: true,
      avatar_customizations: DEFAULT_AVATAR_CUSTOMIZATIONS,
    },
    api_keys: [],
    agent_growth: [],
  };
}

describe("Phase 3 Milestone 1: Human Approval Modal for Tool Actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedHandlers.toolApproval = null;
    Element.prototype.scrollIntoView = vi.fn();
    mockApi.getBootstrap.mockResolvedValue(makeBootstrap());
  });

  it("opens Approve/Deny modal on saku://tool-approval and resolves user decision", async () => {
    render(<App />);
    await waitFor(() => expect(capturedHandlers.toolApproval).toBeTypeOf("function"));

    await act(async () => {
      capturedHandlers.toolApproval!({
        id: "appr-1",
        conversation_id: "conv-1",
        tool_name: "save_vault",
        server_id: null,
        summary: "Save note 'Injected Note' into inbox",
        arguments_json: '{"bucket":"inbox","title":"Injected Note"}',
        tainted: true,
        created_at: 1000,
      });
    });

    expect(await screen.findByRole("dialog", { name: /Approve Tool Action/i })).toBeTruthy();
    expect(screen.getByText(/Untrusted external input/i)).toBeTruthy();
    expect(screen.getByText(/Save note 'Injected Note' into inbox/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /^Approve$/i }));

    await waitFor(() => {
      expect(mockApi.resolveToolApproval).toHaveBeenCalledWith("appr-1", true);
    });
    expect(screen.queryByRole("dialog", { name: /Approve Tool Action/i })).toBeNull();
  });

  it("renders drifted MCP server warning, re-pins schema, and saves new MCP servers in SettingsView", async () => {
    render(
      <SettingsView
        routing={makeRouting()}
        apiKeys={[]}
        uiPrefs={{
          ...DEFAULT_UI_PREFS,
          onboarding_completed: true,
          avatar_customizations: DEFAULT_AVATAR_CUSTOMIZATIONS,
        }}
        agentGrowth={[]}
        personaDocs={[]}
        initialTab="ai"
        onSaveRouting={vi.fn()}
        onVerifyProvider={vi.fn()}
        onDisableProvider={vi.fn()}
        onSaveUiPrefs={vi.fn()}
        onReplayOnboarding={vi.fn()}
        onRunBenchmarks={vi.fn()}
      />,
    );

    expect(await screen.findByText(/Schema changed/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Re-pin Schema/i }));
    await waitFor(() => {
      expect(mockApi.repinMcpServerSchema).toHaveBeenCalledWith("notes-mcp");
    });

    fireEvent.change(screen.getByPlaceholderText(/Server name/i), {
      target: { value: "Calendar Helper" },
    });
    fireEvent.change(screen.getByPlaceholderText(/Command.*npx/i), {
      target: { value: "npx -y @acme/cal-mcp" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Add MCP Server/i }));
    await waitFor(() => {
      expect(mockApi.saveMcpServer).toHaveBeenCalled();
    });
  });
});
