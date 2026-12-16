import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DEFAULT_AVATAR_CUSTOMIZATIONS, DEFAULT_UI_PREFS } from "../types";
import type {
  LocalRuntimeStatus,
  RoutingConfig,
  SemanticEmbeddingStatus,
} from "../types";

const { mockApi } = vi.hoisted(() => ({
  mockApi: {
    getLocalRuntimeStatus: vi.fn<() => Promise<LocalRuntimeStatus>>(),
    setupLocalModel: vi.fn(),
    stopLocalRuntime: vi.fn(),
    getSemanticEmbeddingStatus: vi.fn<() => Promise<SemanticEmbeddingStatus>>(),
    installSemanticEmbeddings: vi.fn(),
    onLocalRuntimeProgress: vi.fn().mockResolvedValue(() => {}),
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

import { OnboardingModal } from "../components/OnboardingModal";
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

const RUNTIME_STATUS: LocalRuntimeStatus = {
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
      size_label: "2.6 GB",
      min_ram_gb: 6,
      installed: false,
    },
    {
      id: "qwen3-8b-q4",
      label: "Qwen3 8B (Balanced, 16 GB RAM)",
      size_label: "5.0 GB",
      min_ram_gb: 12,
      installed: false,
    },
  ],
};

const SEMANTIC_STATUS: SemanticEmbeddingStatus = {
  installed: false,
  loaded: false,
  model_name: "minishlab/potion-base-8M",
  dim: 0,
  semantic_chunks: 0,
  total_chunks: 12,
};

describe("Phase 2 Milestone 4: Managed Local AI Runtime & Semantic Search UI", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockApi.getLocalRuntimeStatus.mockResolvedValue(RUNTIME_STATUS);
    mockApi.getSemanticEmbeddingStatus.mockResolvedValue(SEMANTIC_STATUS);
  });

  it("renders Built-in Local AI & Semantic Search controls in SettingsView and installs recommended tier", async () => {
    const onSaveRouting = vi.fn().mockResolvedValue(undefined);
    mockApi.setupLocalModel.mockResolvedValue({
      routing: {
        ...makeRouting(),
        default_provider: "local",
        default_model: "qwen3-4b-q4",
        enabled_providers: ["local"],
        provider_models: { local: ["qwen3-4b-q4"] },
        selected_models: { local: "qwen3-4b-q4" },
      },
      status: { ...RUNTIME_STATUS, binary_installed: true, running: true, running_model_id: "qwen3-4b-q4" },
    });
    mockApi.installSemanticEmbeddings.mockResolvedValue({
      ...SEMANTIC_STATUS,
      installed: true,
      loaded: true,
      dim: 256,
      semantic_chunks: 12,
    });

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
        onSaveRouting={onSaveRouting}
        onVerifyProvider={vi.fn()}
        onDisableProvider={vi.fn()}
        onSaveUiPrefs={vi.fn()}
        onReplayOnboarding={vi.fn()}
        onRunBenchmarks={vi.fn()}
      />,
    );

    expect(await screen.findByText(/8 GB RAM detected/i)).toBeTruthy();
    const installBtn = await screen.findByRole("button", { name: /Install & Enable Local AI/i });
    fireEvent.click(installBtn);

    await waitFor(() => {
      expect(mockApi.setupLocalModel).toHaveBeenCalledWith("qwen3-4b-q4");
      expect(onSaveRouting).toHaveBeenCalled();
    });

    const semBtn = await screen.findByRole("button", { name: /Install Semantic Search/i });
    fireEvent.click(semBtn);
    await waitFor(() => {
      expect(mockApi.installSemanticEmbeddings).toHaveBeenCalled();
    });
  });

  it("offers zero-API-key Built-in Local AI setup in OnboardingModal", async () => {
    mockApi.setupLocalModel.mockResolvedValue({
      routing: {
        ...makeRouting(),
        default_provider: "local",
        default_model: "qwen3-4b-q4",
        enabled_providers: ["local"],
        provider_models: { local: ["qwen3-4b-q4"] },
        selected_models: { local: "qwen3-4b-q4" },
      },
      status: { ...RUNTIME_STATUS, binary_installed: true, running: true, running_model_id: "qwen3-4b-q4" },
    });

    render(
      <OnboardingModal
        uiPrefs={{
          ...DEFAULT_UI_PREFS,
          avatar_customizations: DEFAULT_AVATAR_CUSTOMIZATIONS,
        }}
        routing={makeRouting()}
        onVerifyProvider={vi.fn()}
        onSelectProviderModel={vi.fn().mockResolvedValue(undefined)}
        onPickFolder={vi.fn().mockResolvedValue(undefined)}
        onAddStarterNote={vi.fn().mockResolvedValue(undefined)}
        onComplete={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    // Advance from Welcome (step 0) -> About You (step 1) -> AI Setup (step 2)
    fireEvent.click(screen.getByRole("button", { name: /Continue/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Continue/i }));

    const localTab = await screen.findByRole("tab", { name: /Built-in Local AI/i });
    fireEvent.click(localTab);

    const setupBtn = await screen.findByRole("button", { name: /Install & Enable Built-in AI/i });
    fireEvent.click(setupBtn);

    await waitFor(() => {
      expect(mockApi.setupLocalModel).toHaveBeenCalledWith("qwen3-4b-q4");
    });
  });
});
