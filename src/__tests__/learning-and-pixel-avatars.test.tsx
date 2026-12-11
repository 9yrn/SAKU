import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { FRIENDS_CATALOG } from "../avatars/friends";
import { CharacterAvatar } from "../components/CharacterAvatar";
import type { AgentLearningState, BootstrapState, StreamEventPayload } from "../types";

const { mockApi } = vi.hoisted(() => {
  const streamHandlers: Array<(payload: StreamEventPayload) => void> = [];
  const defaultLearning: AgentLearningState = {
    avatar_id: "saku",
    rules: [
      {
        id: "rule-1",
        avatar_id: "saku",
        rule_text: "Lead with crisp bullets before details.",
        category: "format",
        score: 2,
        helpful_count: 1,
        harmful_count: 0,
        updated_at: 1700000000,
      },
    ],
    exemplar_count: 3,
    positive_feedback: 3,
    negative_feedback: 1,
  };
  const mockApi = {
    getBootstrap: vi.fn<() => Promise<BootstrapState>>(),
    getLearningState: vi.fn().mockResolvedValue(defaultLearning),
    submitMessageFeedback: vi.fn().mockResolvedValue(defaultLearning),
    deletePlaybookRule: vi.fn().mockResolvedValue(defaultLearning),
    consolidateAgentPlaybook: vi.fn().mockResolvedValue([
      { merged_count: 1, pruned_count: 0, active_rules: 1, exemplar_count: 3 },
      defaultLearning,
    ]),
    sendChatMessage: vi.fn(),
    getPersonaProfiles: vi.fn().mockResolvedValue([]),
    detectEverydaySources: vi.fn().mockResolvedValue([]),
    globalSearch: vi.fn().mockResolvedValue([]),
    saveSettings: vi.fn().mockResolvedValue(undefined),
    teachFriendMemory: vi.fn().mockResolvedValue([]),
    deleteFriendMemory: vi.fn().mockResolvedValue([]),
    onChatStream: vi.fn(async (handler: (payload: StreamEventPayload) => void) => {
      streamHandlers.push(handler);
      return () => {};
    }),
  };
  return { mockApi };
});

vi.mock("../bridge", () => ({ api: mockApi }));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: vi.fn().mockRejectedValue(new Error("no webview")) }),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { App } from "../App";

function makeBootstrap(): BootstrapState {
  return {
    conversations: [],
    stats: { doc_count: 1, chunk_count: 2, watched_folders: [], embedding_backend: "local-hash" },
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
      active_theme: "cupertino-daylight",
      custom_themes: [],
      density: "spacious",
      rail_expanded: true,
      mode_reactive_accent: true,
      reduced_motion: true,
      user_name: "Alex",
      onboarding_completed: true,
      font_preset: "rounded",
      default_avatar: "saku",
      workspace_layout: "tabs",
    },
    api_keys: [],
    blocklist: [".env"],
    agent_growth: [
      { avatar_id: "saku", xp: 40, level: 1, level_title: "Sprout", tasks_completed: 3, memories: [] },
    ],
    vault_path: "/tmp/saku-vault",
  };
}

describe("Interactive Pixel-Art Avatars & LLM Self-Improvement Loop", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Element.prototype.scrollIntoView = vi.fn();
  });

  it("renders all 5 crisp pixel-art SVGs and triggers interactive poke quip on click", () => {
    for (const f of FRIENDS_CATALOG) {
      const { container } = render(<CharacterAvatar avatarId={f.id} size={64} />);
      const svg = container.querySelector('svg[shape-rendering="crispEdges"]');
      expect(svg).toBeTruthy();
      expect(svg?.getAttribute("aria-label")).toContain(f.name);
    }

    render(<CharacterAvatar avatarId="nori" size={72} pokeable />);
    fireEvent.click(screen.getByRole("button", { name: /nori/i }));
    expect(screen.getByRole("status").textContent).toMatch(/Scanning citations|Evidence verified|Cross-checked/i);
  });

  it("wires 👍 exemplar feedback, 👎 playbook rule teaching, Verify toggle, and Sleep-Time consolidation", async () => {
    mockApi.getBootstrap.mockResolvedValue(makeBootstrap());
    mockApi.sendChatMessage.mockResolvedValue({
      id: 77,
      conversation_id: "conv-1",
      role: "assistant",
      content: "Here is a crisp Qwen breakdown.",
      citations: [],
      created_at: 1700000100,
      agent_id: "saku",
    });

    render(<App />);
    await waitFor(() => expect(screen.getByRole("button", { name: /^Workspace$/i })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /^Workspace$/i }));

    // Enable 1-pass Verify critique->revise toggle and send a message
    const verifyBtn = await screen.findByRole("button", { name: /Verify pass for Saku/i });
    fireEvent.click(verifyBtn);

    fireEvent.change(screen.getByPlaceholderText(/Message Saku/i), {
      target: { value: "Summarize cache behavior" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Send to Saku/i }));

    await waitFor(() =>
      expect(mockApi.sendChatMessage).toHaveBeenCalledWith(
        expect.any(String),
        "Summarize cache behavior",
        expect.any(Object),
        expect.objectContaining({ verifyPass: true }),
      ),
    );

    await waitFor(() => expect(screen.getByText(/Here is a crisp Qwen breakdown\./i)).toBeTruthy());

    // Click 👍 Helpful -> saves exemplar
    fireEvent.click(screen.getByRole("button", { name: /Helpful reply/i }));
    await waitFor(() =>
      expect(mockApi.submitMessageFeedback).toHaveBeenCalledWith(
        expect.objectContaining({
          avatarId: "saku",
          rating: 1,
          promptText: "Summarize cache behavior",
        }),
      ),
    );

    // Click 👎 Improve -> opens correction input -> Teach Rule
    fireEvent.click(screen.getByRole("button", { name: /Improve reply/i }));
    fireEvent.change(screen.getByPlaceholderText(/What should Saku do differently/i), {
      target: { value: "Keep table columns to max 3" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Teach Rule/i }));
    await waitFor(() =>
      expect(mockApi.submitMessageFeedback).toHaveBeenCalledWith(
        expect.objectContaining({
          avatarId: "saku",
          rating: -1,
          correctionNote: "Keep table columns to max 3",
        }),
      ),
    );

    // Open Growth & Memory -> shows Playbook Rules + Consolidate button
    fireEvent.click(screen.getByRole("button", { name: /Growth & Memory for Saku/i }));
    await waitFor(() => expect(screen.getByText(/Lead with crisp bullets/i)).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /Consolidate Playbook/i }));
    await waitFor(() => expect(mockApi.consolidateAgentPlaybook).toHaveBeenCalledWith("saku"));
  });
});
