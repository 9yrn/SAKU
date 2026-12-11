import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { BootstrapState, StreamEventPayload } from "../types";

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
    globalSearch: vi.fn().mockResolvedValue([]),
    saveSettings: vi.fn().mockResolvedValue(undefined),
    onChatStream: vi.fn(async (_handler: (payload: StreamEventPayload) => void) => () => {}),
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
    stats: { doc_count: 2, chunk_count: 4, watched_folders: [], embedding_backend: "local-hash" },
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
      user_name: "Alex",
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

describe("Premium UI Motion, Surfaces & Ergonomics", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Element.prototype.scrollIntoView = vi.fn();
  });

  it("defines motion tokens, concentric radii, viewport/touch ergonomics, and reduced-motion safeguards", async () => {
    // @ts-expect-error node:fs is available in Vitest runner without @types/node
    const fs = await import("node:fs");
    const css = fs.readFileSync("src/styles/app.css", "utf8") as string;
    expect(css).toContain("--duration-stagger: 40ms");
    expect(css).toContain("--ease-out: cubic-bezier(0.22, 1, 0.36, 1)");
    expect(css).toContain("--scale-press: 0.96");
    expect(css).toContain("--radius-inner: calc(var(--radius-card) - 6px)");
    expect(css).toContain("height: 100dvh");
    expect(css).toContain("text-wrap: balance");
    expect(css).toContain("font-variant-numeric: tabular-nums");
    expect(css).toContain("@media (hover: hover) and (pointer: fine)");
    expect(css).toContain("@media (pointer: coarse)");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
  });

  it("moves shared nav rail active pill on view switch and keeps Cmd+K search modal instant", async () => {
    mockApi.getBootstrap.mockResolvedValue(makeBootstrap());

    const { container } = render(<App />);
    const workspaceBtn = await screen.findByRole("button", { name: /^Workspace$/i });
    expect(screen.getByRole("button", { name: /^Home$/i }).querySelector(".rail-active-pill")).toBeTruthy();

    fireEvent.click(workspaceBtn);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /^Workspace$/i }).querySelector(".rail-active-pill")).toBeTruthy();
    });

    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const dialog = await screen.findByRole("dialog", { name: /Global hybrid search/i });
    expect(dialog.className).toContain("modal-instant");
    expect(container.querySelector(".view-transition-stage")).toBeTruthy();
  });
});
