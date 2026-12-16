import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { BootstrapState, StreamEventPayload } from "../types";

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

  it("supports inline friend targeting on Home Desk and Quick Actions inside empty Cmd+K palette", async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByText(/The Squad Bench/i)).toBeTruthy());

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

  it("keeps unslop quiet chrome and clean signature discipline after polish pass", async () => {
    // @ts-expect-error node:fs available in Vitest
    const fs = await import("node:fs");
    const css = fs.readFileSync("src/styles/app.css", "utf8") as string;
    const home = fs.readFileSync("src/components/HomeBentoView.tsx", "utf8") as string;

    expect(css).not.toContain("background-image: radial-gradient");
    expect(css).not.toMatch(/\.bubble\.assistant\s*\{[^}]*border-left:\s*3px/s);
    expect(css).not.toMatch(/\.rail-logo\s*\{[^}]*font-weight:\s*700/s);
    expect(home).not.toContain("Welcome back");
    expect(home).not.toContain("👋");
    expect(home).toContain("Resync Vault");
  });
});
