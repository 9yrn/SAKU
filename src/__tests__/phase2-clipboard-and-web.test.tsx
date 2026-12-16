import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DEFAULT_AVATAR_CUSTOMIZATIONS, DEFAULT_UI_PREFS } from "../types";
import type { BootstrapState, RoutingConfig } from "../types";

const { mockApi } = vi.hoisted(() => ({
  mockApi: {
    getBootstrap: vi.fn<() => Promise<BootstrapState>>(),
    sendChatMessage: vi.fn(),
    toggleQuickWindow: vi.fn(),
    openMainWindow: vi.fn(),
    captureDailyNote: vi.fn(),
    sanitizeClipboardContext: vi.fn(),
    saveApiKey: vi.fn(),
    saveSettings: vi.fn(),
    verifyProvider: vi.fn(),
    disableProvider: vi.fn(),
    onChatStream: vi.fn().mockResolvedValue(() => {}),
  },
}));

vi.mock("../bridge", () => ({ api: mockApi }));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: vi.fn().mockResolvedValue(() => {}) }),
}));

import { QuickSakuWindow } from "../components/QuickSakuWindow";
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
    enabled_providers: [],
    provider_models: {},
    selected_models: {},
  };
}

function makeBootstrap(): BootstrapState {
  return {
    watched_folders: [],
    documents: [],
    conversations: [],
    blocklist: [".env", "otp", "*.pem"],
    stats: { doc_count: 0, chunk_count: 0, fts_count: 0 },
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
    ui_prefs: { ...DEFAULT_UI_PREFS, onboarding_completed: true },
    api_keys: [{ provider: "brave", configured: false, hint: "" }],
    agent_growth: [],
    persona_docs: [],
    vault_auth: {
      configured: false,
      unlocked: true,
      auto_lock_minutes: 15,
      shield_ai_when_locked: false,
      last_activity_at: 0,
    },
    vault_overview: {
      total_files: 0,
      trash_count: 0,
      total_bytes: 0,
      folder_counts: {},
    },
  };
}

describe("Phase 2 Milestone 2: Quick SAKU safe clipboard & Brave Search settings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockApi.getBootstrap.mockResolvedValue(makeBootstrap());
  });

  it("attaches sanitized clipboard text in Quick SAKU and sends it as context", async () => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: vi.fn().mockResolvedValue("Quarterly numbers with token sk-proj-secret1234567890"),
      },
    });
    mockApi.sanitizeClipboardContext.mockResolvedValue({
      text: "Quarterly numbers with token [REDACTED]",
      blocked: false,
      redacted_count: 1,
      truncated: false,
      reason: null,
    });
    mockApi.sendChatMessage.mockResolvedValue({
      id: 1,
      conversation_id: "quick-1",
      role: "assistant",
      content: "Summarized.",
      citations: [],
      created_at: 100,
    });

    render(<QuickSakuWindow />);

    const attachBtn = await screen.findByRole("button", { name: /attach clipboard/i });
    fireEvent.click(attachBtn);

    await waitFor(() => {
      expect(mockApi.sanitizeClipboardContext).toHaveBeenCalledWith(
        "Quarterly numbers with token sk-proj-secret1234567890",
      );
    });
    expect(await screen.findByText(/Clipboard attached/i)).toBeTruthy();
    expect(await screen.findByText(/1 secret redacted/i)).toBeTruthy();

    const input = screen.getByPlaceholderText(/Ask Quick SAKU anything/i);
    fireEvent.change(input, { target: { value: "Summarize this" } });
    fireEvent.click(screen.getByRole("button", { name: /Send Quick Prompt/i }));

    await waitFor(() => {
      expect(mockApi.sendChatMessage).toHaveBeenCalled();
    });
    const sentPrompt = mockApi.sendChatMessage.mock.calls[0][1] as string;
    expect(sentPrompt).toContain("[Clipboard Context]");
    expect(sentPrompt).toContain("Quarterly numbers with token [REDACTED]");
    expect(sentPrompt).toContain("Summarize this");
  });

  it("saves optional Brave Search API key from SettingsView", async () => {
    mockApi.saveApiKey.mockResolvedValue([
      { provider: "brave", configured: true, hint: "BSA••••7890" },
    ]);

    render(
      <SettingsView
        routing={makeRouting()}
        apiKeys={[{ provider: "brave", configured: false, hint: "" }]}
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

    const braveInput = await screen.findByPlaceholderText(/Enter Brave Search API key/i);
    fireEvent.change(braveInput, { target: { value: "BSA_live_key_7890" } });
    fireEvent.click(screen.getByRole("button", { name: /Save Search Key/i }));

    await waitFor(() => {
      expect(mockApi.saveApiKey).toHaveBeenCalledWith("brave", "BSA_live_key_7890");
    });
  });
});
