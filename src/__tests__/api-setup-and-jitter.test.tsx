import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SettingsView } from "../components/SettingsView";
import { DEFAULT_AVATAR_CUSTOMIZATIONS } from "../types";
import type { BootstrapState, RoutingConfig, StreamEventPayload, UiPrefs } from "../types";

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

function makeRouting(): RoutingConfig {
  return {
    default_provider: "ollama",
    default_model: "llama3.2:latest",
    ollama_url: "http://127.0.0.1:11434",
    fast_model: "llama3.2:latest",
    reasoning_model: "llama3.2:latest",
    heavy_model: "llama3.2:latest",
    enabled_providers: [],
    provider_models: {},
    selected_models: {},
  };
}

function makePrefs(): UiPrefs {
  return {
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
    avatar_customizations: DEFAULT_AVATAR_CUSTOMIZATIONS,
    workspace_layout: "tabs",
    menu_bar_enabled: true,
    quick_shortcut_enabled: true,
    autonomous_handoffs: true,
    allow_vault_writes: true,
  };
}

describe("Jitter-free menu navigation & Secure API setup UX", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Element.prototype.scrollIntoView = vi.fn();
  });

  it("prevents layout/transform jitter on view transitions and scrollbars", async () => {
    // @ts-expect-error node:fs is available in Vitest runner without @types/node
    const fs = await import("node:fs");
    const css = fs.readFileSync("src/styles/app.css", "utf8") as string;
    const appSource = fs.readFileSync("src/App.tsx", "utf8") as string;

    const squadKeyframe = css.match(/@keyframes\s+squad-stagger-in\s*\{[\s\S]*?\n\}/)?.[0] ?? "";
    const bubbleKeyframe = css.match(/@keyframes\s+bubble-enter\s*\{[\s\S]*?\n\}/)?.[0] ?? "";
    const vaultPaneRule = css.match(/\.vault-tree-pane\s*\{[\s\S]*?\n\}/)?.[0] ?? "";
    expect(css).toContain("scrollbar-gutter: stable");
    expect(squadKeyframe).not.toContain("translateY");
    expect(bubbleKeyframe).not.toContain("translateY");
    expect(vaultPaneRule).toContain("overflow: hidden");
    expect(vaultPaneRule).not.toContain("overflow-y: auto");
    expect(css).toContain(".vault-tree-list");
    expect(appSource).not.toMatch(/<motion\.div[\s\S]{0,80}className="view-transition-stage"/);

    mockApi.getBootstrap.mockResolvedValue({
      conversations: [],
      stats: { doc_count: 1, chunk_count: 1, watched_folders: [], embedding_backend: "local-hash" },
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
      routing: makeRouting(),
      ui_prefs: makePrefs(),
      provider_auth: [],
      blocklist: [".env"],
      agent_growth: [],
      vault_path: "/tmp/saku-vault",
    });

    const { container } = render(<App />);
    const settingsBtn = await screen.findByRole("button", { name: /^Settings$/i });
    fireEvent.click(settingsBtn);

    const stage = container.querySelector(".view-transition-stage") as HTMLElement | null;
    expect(stage).toBeTruthy();
    expect(stage?.style.transform ?? "").not.toMatch(/translateY\(/);
  });

  it("shows zero password/API-key inputs, inline CLI error/success feedback, terminal sign-in, and Disconnect confirmation", async () => {
    const routing = makeRouting();
    const onVerifyProvider = vi
      .fn()
      .mockRejectedValueOnce(new Error("codex is not signed in. Click 'Sign In via Terminal' or run 'codex login'."))
      .mockResolvedValueOnce({
        provider: "openai",
        models: ["gpt-5.3-codex", "gpt-5-mini"],
        selected_model: "gpt-5.3-codex",
        routing: {
          ...routing,
          enabled_providers: ["openai"],
          provider_models: { openai: ["gpt-5.3-codex", "gpt-5-mini"] },
          selected_models: { openai: "gpt-5.3-codex" },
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
        ],
      });
    const onDisableProvider = vi.fn().mockResolvedValue(undefined);
    const notSignedInAuth = [
      {
        provider: "openai" as const,
        cli_name: "codex",
        cli_installed: true,
        authenticated: false,
        status_label: "codex CLI detected — click Connect & Load Models",
        login_command: "codex login",
        install_hint: "npm install -g @openai/codex",
      },
    ];

    const { container, rerender } = render(
      <SettingsView
        routing={routing}
        providerAuth={notSignedInAuth}
        uiPrefs={makePrefs()}
        agentGrowth={[]}
        personaDocs={[]}
        initialTab="ai"
        onSaveRouting={vi.fn().mockResolvedValue(undefined)}
        onVerifyProvider={onVerifyProvider}
        onDisableProvider={onDisableProvider}
        onSaveUiPrefs={vi.fn().mockResolvedValue(undefined)}
        onReplayOnboarding={vi.fn()}
        onRunBenchmarks={vi.fn()}
      />,
    );

    expect(container.querySelectorAll('input[type="password"]')).toHaveLength(0);

    const openaiHeading = screen.getByRole("heading", { name: /OpenAI ChatGPT/i });
    const openaiCard = openaiHeading.closest("section")!;
    expect(within(openaiCard).getByRole("button", { name: /Sign In via Terminal/i })).toBeTruthy();

    fireEvent.click(within(openaiCard).getByRole("button", { name: /Connect & Load Models/i }));
    const errBanner = await within(openaiCard).findByRole("alert");
    expect(errBanner.textContent).toContain("codex login");

    // Retry succeeds -> inline confirmation shown
    fireEvent.click(within(openaiCard).getByRole("button", { name: /Connect & Load Models/i }));
    const okBanner = await within(openaiCard).findByRole("status");
    expect(okBanner.textContent).toMatch(/2 viable models|enabled/i);

    // Rerender enabled -> Disconnect asks inline confirmation before disabling
    rerender(
      <SettingsView
        routing={{
          ...routing,
          enabled_providers: ["openai"],
          provider_models: { openai: ["gpt-5.3-codex", "gpt-5-mini"] },
          selected_models: { openai: "gpt-5.3-codex" },
        }}
        providerAuth={[
          {
            provider: "openai",
            cli_name: "codex",
            cli_installed: true,
            authenticated: true,
            status_label: "Signed in (ChatGPT subscription)",
            login_command: "codex login",
            install_hint: "npm install -g @openai/codex",
          },
        ]}
        uiPrefs={makePrefs()}
        agentGrowth={[]}
        personaDocs={[]}
        initialTab="ai"
        onSaveRouting={vi.fn().mockResolvedValue(undefined)}
        onVerifyProvider={onVerifyProvider}
        onDisableProvider={onDisableProvider}
        onSaveUiPrefs={vi.fn().mockResolvedValue(undefined)}
        onReplayOnboarding={vi.fn()}
        onRunBenchmarks={vi.fn()}
      />,
    );

    fireEvent.click(within(openaiCard).getByRole("button", { name: /^Disconnect$/i }));
    expect(onDisableProvider).not.toHaveBeenCalled();

    fireEvent.click(within(openaiCard).getByRole("button", { name: /Confirm Disconnect/i }));
    await waitFor(() => expect(onDisableProvider).toHaveBeenCalledWith("openai"));
  });
});
