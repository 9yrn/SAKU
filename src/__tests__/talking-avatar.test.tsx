import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CharacterAvatar } from "../components/CharacterAvatar";
import type { BootstrapState, ChatMessage, StreamEventPayload } from "../types";

const { streamHandlers, mockApi } = vi.hoisted(() => {
  const streamHandlers: Array<(payload: StreamEventPayload) => void> = [];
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
    globalSearch: vi.fn().mockResolvedValue([]),
    saveSettings: vi.fn().mockResolvedValue(undefined),
    sendChatMessage: vi.fn<(convId: string) => Promise<ChatMessage>>(),
    getConversationMessages: vi.fn().mockResolvedValue([]),
    summarizeConversationSession: vi.fn(),
    onChatStream: vi.fn(async (handler: (payload: StreamEventPayload) => void) => {
      streamHandlers.push(handler);
      return () => {};
    }),
    onToolApproval: vi.fn(async () => () => {}),
    listPendingToolApprovals: vi.fn().mockResolvedValue([]),
    listMcpServers: vi.fn().mockResolvedValue([]),
  };
  return { streamHandlers, mockApi };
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
      directness: 48,
      proactivity: 65,
      recency_bias: 55,
      rigor: 65,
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

describe("Talking Mouth Pixel Avatar Animation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    streamHandlers.length = 0;
    Element.prototype.scrollIntoView = vi.fn();
    mockApi.getBootstrap.mockResolvedValue(makeBootstrap());
  });

  it("animates talking mouth only when explicitly talking (not merely thinking/generating) across all 5 friends", () => {
    for (const id of ["saku", "mika", "ren", "nori", "kumo"] as const) {
      const { container, rerender } = render(<CharacterAvatar avatarId={id} state="idle" />);
      expect(container.querySelector("svg")?.getAttribute("data-talking")).toBe("false");
      expect(container.querySelector("[data-pixel-talking-mouth='true']")).toBeNull();

      // While thinking/prefill (state="generating" without active output tokens), mouth MUST stay still
      rerender(<CharacterAvatar avatarId={id} state="generating" />);
      expect(container.querySelector("svg")?.getAttribute("data-talking")).toBe("false");
      expect(container.querySelector("[data-pixel-talking-mouth='true']")).toBeNull();

      // Once output tokens actually stream (talking={true}), mouth animates
      rerender(<CharacterAvatar avatarId={id} state="generating" talking={true} />);
      expect(container.querySelector("svg")?.getAttribute("data-talking")).toBe("true");
      expect(container.querySelector("[data-pixel-talking-mouth='true']")).toBeTruthy();
      expect(container.querySelectorAll(".pixel-mouth-frame")).toHaveLength(3);

      rerender(<CharacterAvatar avatarId={id} state="idle" talking={false} />);
      expect(container.querySelector("svg")?.getAttribute("data-talking")).toBe("false");
      expect(container.querySelector("[data-pixel-talking-mouth='true']")).toBeNull();
    }
  });

  it("keeps companion mouth still while thinking, moves only during streamed output, and stops on completion", async () => {
    let resolveReply!: (msg: ChatMessage) => void;
    let activeConvId = "";
    mockApi.sendChatMessage.mockImplementation(
      (convId: string) =>
        new Promise<ChatMessage>((res) => {
          activeConvId = convId;
          resolveReply = res;
        }),
    );

    const { container } = render(<App />);
    await waitFor(() => expect(screen.getByText(/Earan's Desk/i)).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: /^Workspace$/i }));
    const pane = await screen.findByRole("region", { name: /Saku agent pane/i });

    const input = screen.getByPlaceholderText(/Message Saku/i);
    fireEvent.change(input, { target: { value: "Summarize my day" } });
    fireEvent.submit(input.closest("form")!);

    await waitFor(() => expect(mockApi.sendChatMessage).toHaveBeenCalled());
    await waitFor(() => expect(streamHandlers.length).toBeGreaterThan(0));

    // Phase 1 & 2: retrieving + initial generating (thinking/prefill before first delta) -> still 0 talking mouths
    act(() => {
      for (const fn of streamHandlers) {
        fn({ conversation_id: activeConvId, state: "retrieving" });
        fn({ conversation_id: activeConvId, state: "generating" });
      }
    });
    expect(pane.querySelectorAll("[data-pixel-talking-mouth='true']").length).toBe(0);

    // Phase 3: actual output tokens arrive -> talking mouth turns ON
    act(() => {
      for (const fn of streamHandlers) {
        fn({ conversation_id: activeConvId, state: "delta", delta: "Here is the gist..." });
      }
    });

    await waitFor(() => {
      expect(pane.querySelectorAll("[data-pixel-talking-mouth='true']").length).toBeGreaterThanOrEqual(2);
    });

    // Phase 4: done -> stops immediately
    await act(async () => {
      for (const fn of streamHandlers) {
        fn({ conversation_id: activeConvId, state: "done" });
      }
      resolveReply({
        id: 101,
        conversation_id: activeConvId,
        role: "assistant",
        content: "Here is the gist of your day.",
        citations: [],
        created_at: 200,
        agent_id: "saku",
      });
    });

    await waitFor(() => expect(screen.getByText(/Here is the gist of your day\./i)).toBeTruthy());
    expect(container.querySelector("[data-pixel-talking-mouth='true']")).toBeNull();
  });
});
