import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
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
    saveSettings: vi.fn().mockResolvedValue(undefined),
    verifyProvider: vi.fn(),
    disableProvider: vi.fn(),
    getConversationMessages: vi.fn().mockResolvedValue([]),
    deleteConversation: vi.fn(),
    globalSearch: vi.fn().mockResolvedValue([]),
    sendChatMessage: vi.fn(),
    autoClassifyPrompt: vi.fn().mockResolvedValue({ avatar_id: "nori", reason: "Research & structured report" }),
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
      // Delay asynchronously on a microtask like real Tauri IPC listen() to expose StrictMode races.
      await Promise.resolve();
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
import { OnboardingModal } from "../components/OnboardingModal";
import { QuickSakuWindow } from "../components/QuickSakuWindow";
import { useSmoothStream } from "../hooks/useSmoothStream";
import type { RoutingConfig } from "../types";

function makeBootstrap(overrides?: Partial<BootstrapState>): BootstrapState {
  return {
    conversations: [],
    stats: {
      doc_count: 1,
      chunk_count: 2,
      watched_folders: ["/Users/demo/Notes"],
      embedding_backend: "local-hash",
    },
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
      default_provider: "gemini",
      default_model: "gemini-3.8-flash",
      ollama_url: "http://127.0.0.1:11434",
      fast_model: "gemini-3.8-flash",
      reasoning_model: "gemini-3.8-flash",
      heavy_model: "gemini-3.8-flash",
      enabled_providers: ["gemini"],
      provider_models: { gemini: ["gemini-3.8-flash"] },
      selected_models: { gemini: "gemini-3.8-flash" },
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
      menu_bar_enabled: true,
      quick_shortcut_enabled: true,
      autonomous_handoffs: true,
      allow_vault_writes: true,
    } as BootstrapState["ui_prefs"],
    provider_auth: [],
    blocklist: [".env"],
    agent_growth: [],
    vault_path: "/tmp/saku-vault",
    ...overrides,
  };
}

describe("Streaming Integrity, Auto-Assign, Autonomous Team Chat & Quick SAKU", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    streamHandlers.length = 0;
    Element.prototype.scrollIntoView = vi.fn();
  });

  it("does NOT duplicate streamed deltas when App mounts under React.StrictMode", async () => {
    let resolveChat!: (msg: any) => void;
    mockApi.getBootstrap.mockResolvedValue(makeBootstrap());
    mockApi.sendChatMessage.mockImplementation(
      () =>
        new Promise((res) => {
          resolveChat = res;
        }),
    );

    render(
      <React.StrictMode>
        <App />
      </React.StrictMode>,
    );

    await waitFor(() => expect(screen.getByRole("button", { name: /^Workspace$/i })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /^Workspace$/i }));

    await waitFor(() => expect(screen.getByRole("tab", { name: /Auto/i })).toBeTruthy());
    fireEvent.click(screen.getByRole("tab", { name: /Auto/i }));
    const composer = screen.getByPlaceholderText(/Ask anything — SAKU picks/i);
    fireEvent.change(composer, { target: { value: "Explain how caching works" } });
    fireEvent.click(screen.getByRole("button", { name: /Send to Auto Crew/i }));

    await waitFor(() => expect(mockApi.sendChatMessage).toHaveBeenCalled());

    await act(async () => {
      for (const h of [...streamHandlers]) {
        h({ conversation_id: "auto-conv", state: "assigned", agent_id: "nori", route_reason: "Research & structured report" });
        h({ conversation_id: "auto-conv", state: "generating" });
        h({ conversation_id: "auto-conv", state: "delta", delta: "Quick Explanation:" });
        h({ conversation_id: "auto-conv", state: "delta", delta: " Need a simple breakdown?" });
      }
    });

    expect(screen.getByText(/Quick Explanation: Need a simple breakdown\?/i)).toBeTruthy();
    expect(screen.queryByText(/Quick Explanation:Quick Explanation:/i)).toBeNull();
    expect(
      screen.getByText(
        (_, el) =>
          Boolean(
            el?.classList?.contains("auto-assign-banner") &&
              /Assigned to Nori/i.test(el.textContent ?? ""),
          ),
      ),
    ).toBeTruthy();

    await act(async () => {
      resolveChat({
        id: 1,
        conversation_id: "auto-conv",
        role: "assistant",
        content: "Quick Explanation: Need a simple breakdown?",
        citations: [],
        created_at: 1700000100,
        agent_id: "nori",
        route_reason: "Research & structured report",
        collab_turns: [
          {
            from_avatar: "saku",
            to_avatar: "nori",
            request: "Pull benchmark evidence",
            response: "Caching hits 94% on warm lookups.",
          },
        ],
        vault_actions: [
          {
            title: "Caching Summary",
            bucket: "projects",
            path: "/tmp/saku-vault/projects/caching-summary.md",
          },
        ],
      });
    });

    await waitFor(() => expect(screen.getByText(/Autonomous Team Chat/i)).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /Autonomous Team Chat/i }));
    expect(screen.getByText(/Caching hits 94% on warm lookups\./i)).toBeTruthy();
    expect(screen.getByText(/Saved to context-vault\/projects/i)).toBeTruthy();
  });

  it("useSmoothStream returns exact text immediately when reducedMotion is enabled", () => {
    const { result, rerender } = renderHook(
      ({ text, active, rm }) => useSmoothStream(text, active, rm),
      { initialProps: { text: "Hello", active: true, rm: true } },
    );
    expect(result.current).toBe("Hello");
    rerender({ text: "Hello world!", active: true, rm: true });
    expect(result.current).toBe("Hello world!");
  });

  it("useSmoothStream flushes initial short token bursts immediately without sluggish delay", () => {
    const { result, rerender } = renderHook(
      ({ text, active, rm }) => useSmoothStream(text, active, rm),
      { initialProps: { text: "", active: true, rm: false } },
    );
    rerender({ text: "Sure! Here is ", active: true, rm: false });
    expect(result.current).toBe("Sure! Here is ");
  });

  it("renders Onboarding Step 4 permission toggles and persists them on Finish Setup", async () => {
    const onComplete = vi.fn().mockResolvedValue(undefined);
    const boot = makeBootstrap();
    render(
      <OnboardingModal
        uiPrefs={{
          active_theme: "cupertino-daylight",
          custom_themes: [],
          density: "spacious",
          rail_expanded: true,
          mode_reactive_accent: true,
          reduced_motion: true,
          user_name: "Alex",
          onboarding_completed: false,
          font_preset: "rounded",
          default_avatar: "saku",
          avatar_customizations: {
            saku: { characterId: "saku", bgColor: "#EDE9FE", shape: "squircle", expression: "happy", eyewear: "round", flair: true },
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
        } as any}
        routing={boot.routing as RoutingConfig}
        onVerifyProvider={vi.fn()}
        onSelectProviderModel={vi.fn()}
        onPickFolder={vi.fn()}
        onAddStarterNote={vi.fn()}
        onComplete={onComplete}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /^Continue$/i }));

    // Step 2 (compact AvatarStudio): customization options hidden behind optional disclosure by default
    expect(screen.queryByRole("button", { name: /Shape Circle/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Customize look/i }));
    expect(screen.getByRole("button", { name: /Shape Circle/i })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /^Continue$/i }));

    // Step 3: defaults to Built-in Local AI & switches cleanly between Google subscription and Ollama with zero API-key inputs
    expect(screen.getByRole("button", { name: /Install & Enable Built-in AI/i })).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /Google \(agy\)/i }));
    expect(screen.getByRole("button", { name: /Connect & Enable Google \(agy\)/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Detect Ollama/i })).toBeNull();
    expect(screen.queryByPlaceholderText(/API key/i)).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: /Ollama/i }));
    expect(screen.getByRole("button", { name: /Detect Ollama/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Connect & Enable Google/i })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /^Continue$/i }));

    expect(screen.getByText(/Permissions, Quick Access/i)).toBeTruthy();
    const menuBarToggle = screen.getByLabelText(/Menu Bar Quick Access/i) as HTMLInputElement;
    const autoTeamToggle = screen.getByLabelText(/Autonomous Friend Handoffs/i) as HTMLInputElement;
    const vaultSaveToggle = screen.getByLabelText(/Local Vault Auto-Save/i) as HTMLInputElement;
    expect(menuBarToggle.checked).toBe(true);
    expect(autoTeamToggle.checked).toBe(true);
    expect(vaultSaveToggle.checked).toBe(true);

    fireEvent.click(autoTeamToggle);
    fireEvent.click(screen.getByRole("button", { name: /Finish Setup/i }));

    await waitFor(() =>
      expect(onComplete).toHaveBeenCalledWith(
        expect.objectContaining({
          onboarding_completed: true,
          menu_bar_enabled: true,
          quick_shortcut_enabled: true,
          autonomous_handoffs: false,
          allow_vault_writes: true,
        }),
      ),
    );
  });

  it("renders QuickSakuWindow compact launcher with Open Full SAKU and Escape hide", async () => {
    mockApi.getBootstrap.mockResolvedValue(makeBootstrap());
    mockApi.sendChatMessage.mockResolvedValue({
      id: 99,
      conversation_id: "quick-conv",
      role: "assistant",
      content: "Done from menu bar!",
      citations: [],
      created_at: 1700000200,
      agent_id: "saku",
    });

    render(<QuickSakuWindow />);

    await waitFor(() => expect(screen.getByPlaceholderText(/Ask Quick SAKU/i)).toBeTruthy());
    fireEvent.change(screen.getByPlaceholderText(/Ask Quick SAKU/i), {
      target: { value: "Quick check" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Send Quick Prompt/i }));

    await waitFor(() => expect(screen.getByText(/Done from menu bar!/i)).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /Open Full SAKU/i }));
    expect(mockApi.openMainWindow).toHaveBeenCalled();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(mockApi.toggleQuickWindow).toHaveBeenCalled();
  });

  it("renders live TAG! You're it Pixel Tag Stage on collab_start and settles into Squad Feed on collab", async () => {
    let resolveChat!: (msg: any) => void;
    mockApi.getBootstrap.mockResolvedValue(makeBootstrap());
    mockApi.sendChatMessage.mockImplementation(
      () =>
        new Promise((res) => {
          resolveChat = res;
        }),
    );

    render(<App />);
    await waitFor(() => expect(screen.getByRole("button", { name: /^Workspace$/i })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /^Workspace$/i }));
    await waitFor(() => expect(screen.getByRole("tab", { name: /Auto/i })).toBeTruthy());
    fireEvent.click(screen.getByRole("tab", { name: /Auto/i }));

    const composer = screen.getByPlaceholderText(/Ask anything — SAKU picks/i);
    fireEvent.change(composer, { target: { value: "Ask Nori to check the monsoon dates" } });
    fireEvent.click(screen.getByRole("button", { name: /Send to Auto Crew/i }));
    await waitFor(() => expect(mockApi.sendChatMessage).toHaveBeenCalled());

    await act(async () => {
      for (const h of [...streamHandlers]) {
        h({
          conversation_id: "auto-conv",
          state: "collab_start",
          collab_turn: {
            from_avatar: "kumo",
            to_avatar: "nori",
            request: "Verify monsoon dates",
            response: "",
            depth: 0,
            handoff: false,
          },
        });
      }
    });

    expect(screen.getByText(/TAG! You're it/i)).toBeTruthy();
    expect(screen.getByText(/Verify monsoon dates/i)).toBeTruthy();
    expect(document.querySelector(".squad-tag-shell")?.getAttribute("data-reduced-motion")).toBe("true");

    await act(async () => {
      for (const h of [...streamHandlers]) {
        h({
          conversation_id: "auto-conv",
          state: "collab",
          collab_turn: {
            from_avatar: "kumo",
            to_avatar: "nori",
            request: "Verify monsoon dates",
            response: "Yala May–Sep; Maha Oct–Jan [S1].",
            depth: 0,
            handoff: false,
          },
        });
      }
    });

    expect(screen.queryByText(/TAG! You're it/i)).toBeNull();
    expect(screen.getByText(/Yala May–Sep; Maha Oct–Jan/i)).toBeTruthy();

    await act(async () => {
      resolveChat({
        id: 2,
        conversation_id: "auto-conv",
        role: "assistant",
        content: "Yala May–Sep; Maha Oct–Jan [S1].",
        citations: [],
        created_at: 1700000300,
        agent_id: "kumo",
        collab_turns: [
          {
            from_avatar: "kumo",
            to_avatar: "nori",
            request: "Verify monsoon dates",
            response: "Yala May–Sep; Maha Oct–Jan [S1].",
          },
        ],
      });
    });

    await waitFor(() => expect(screen.getByText(/Autonomous Team Chat/i)).toBeTruthy());
  });
});
