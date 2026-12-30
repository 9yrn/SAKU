import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  DEFAULT_AVATAR_CUSTOMIZATIONS,
  DEFAULT_UI_PREFS,
  type ProviderAuthStatus,
  type RoutingConfig,
} from "../types";
import { BUILTIN_THEMES } from "../themes/presets";
import {
  formatEffortLabel,
  groupActiveModels,
  parseModelDisplay,
} from "../utils/modelPicker";
import { APP_ICON_OPTIONS } from "../assets/appIcons";
import { SakuLogoMark } from "../components/SakuLogoMark";
import { ModelPicker } from "../components/ModelPicker";
import { OnboardingModal } from "../components/OnboardingModal";
import { SettingsView } from "../components/SettingsView";

vi.mock("../bridge", () => ({
  api: {
    getLocalRuntimeStatus: vi.fn().mockResolvedValue({
      total_ram_gb: 16,
      recommended_model_id: "qwen3-8b-q4",
      binary_installed: false,
      running: false,
      running_model_id: null,
      endpoint_url: null,
      catalog: [],
    }),
    getSemanticEmbeddingStatus: vi.fn().mockResolvedValue({
      installed: false,
      loaded: false,
      model_name: "minishlab/potion-base-8M",
      dim: 0,
      semantic_chunks: 0,
      total_chunks: 0,
    }),
    listMcpServers: vi.fn().mockResolvedValue([]),
    detectMcpAppPresets: vi.fn().mockResolvedValue([]),
    checkSubscriptionProviders: vi.fn().mockResolvedValue([]),
    onLocalRuntimeProgress: vi.fn().mockResolvedValue(() => {}),
    setAppIcon: vi.fn().mockResolvedValue(undefined),
  },
}));

describe("Model formatting, filtering & reference-style ModelPicker", () => {
  it("formats raw model IDs without dashes and splits effort suffixes cleanly", () => {
    expect(parseModelDisplay("gemini", "gemini-helium-medium")).toMatchObject({
      baseName: "Gemini Helium",
      effort: "medium",
      badge: "gemini",
    });
    expect(parseModelDisplay("gemini", "gemini-4-neon-xhigh")).toMatchObject({
      baseName: "Gemini 4 Neon",
      effort: "xhigh",
      badge: "gemini",
    });
    expect(formatEffortLabel("xhigh")).toBe("Extra High");
    expect(parseModelDisplay("gemini", "claude-opus-5-5-high")).toMatchObject({
      baseName: "Claude Opus 5.5",
      effort: "high",
      badge: "claude",
    });
    expect(parseModelDisplay("gemini", "gemini-pro-orchestrator-neon")).toMatchObject({
      baseName: "Orchestrator",
      subtitle: "Gemini Neon",
      effort: null,
    });
    expect(parseModelDisplay("ollama", "qwen3.5:4b-q4_K_M")).toMatchObject({
      baseName: "Qwen 3.5 4B",
      effort: null,
      badge: "ollama",
    });
  });

  it("hides unauthenticated subscription providers and groups effort variants into one row", () => {
    const routing: RoutingConfig = {
      default_provider: "gemini",
      default_model: "gemini-helium-medium",
      ollama_url: "http://127.0.0.1:11434",
      fast_model: "gemini-helium-low",
      reasoning_model: "gemini-helium-medium",
      heavy_model: "gemini-helium-high",
      enabled_providers: ["gemini", "openai", "ollama"],
      provider_models: {
        gemini: [
          "gemini-helium-low",
          "gemini-helium-medium",
          "gemini-helium-high",
          "gemini-helium-xhigh",
          "claude-opus-5-5-medium",
        ],
        openai: ["gpt-5.4-mini", "gpt-5.5"],
        ollama: ["qwen3.5:4b-q4_K_M"],
      },
      selected_models: {
        gemini: "gemini-helium-medium",
        ollama: "qwen3.5:4b-q4_K_M",
      },
    };
    const auth: ProviderAuthStatus[] = [
      {
        provider: "gemini",
        cli_name: "agy",
        cli_installed: true,
        authenticated: true,
        status_label: "Signed in",
        login_command: "agy login",
        install_hint: "",
      },
      {
        provider: "openai",
        cli_name: "codex",
        cli_installed: false,
        authenticated: false,
        status_label: "Not installed",
        login_command: "codex login",
        install_hint: "",
      },
    ];

    const groups = groupActiveModels(routing, auth);
    expect(groups.some((g) => g.provider === "openai")).toBe(false);
    const helium = groups.find((g) => g.baseName === "Gemini Helium");
    expect(helium).toBeTruthy();
    expect(helium?.variants.low).toBe("gemini-helium-low");
    expect(helium?.variants.medium).toBe("gemini-helium-medium");
    expect(helium?.variants.high).toBe("gemini-helium-high");
    expect(helium?.variants.xhigh).toBe("gemini-helium-xhigh");
    expect(groups.some((g) => g.baseName === "Qwen 3.5 4B")).toBe(true);
  });

  it("opens model popover, refreshes active models, and selects thinking effort across providers", async () => {
    const onSelect = vi.fn();
    const onRefresh = vi.fn().mockResolvedValue(undefined);
    const routing: RoutingConfig = {
      default_provider: "gemini",
      default_model: "gemini-helium-medium",
      ollama_url: "http://127.0.0.1:11434",
      fast_model: "gemini-helium-low",
      reasoning_model: "gemini-helium-medium",
      heavy_model: "gemini-helium-high",
      enabled_providers: ["gemini", "ollama"],
      provider_models: {
        gemini: ["gemini-helium-low", "gemini-helium-medium", "gemini-helium-high", "gemini-helium-xhigh"],
        ollama: ["qwen3.5:4b-q4_K_M"],
      },
      selected_models: {},
    };

    render(
      <ModelPicker
        ariaLabel="Model for Saku"
        routing={routing}
        providerAuth={[]}
        activeProvider="gemini"
        activeModel="gemini-helium-medium"
        activeEffort="medium"
        onSelectModel={onSelect}
        onRefreshModels={onRefresh}
      />,
    );

    const trigger = screen.getByRole("button", { name: /Model for Saku/i });
    expect(trigger.textContent).toContain("Gemini Helium");
    expect(trigger.textContent).toContain("Medium");

    fireEvent.click(trigger);
    expect(screen.getByRole("menu")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Refresh available models/i }));
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));

    // Select High effort on Gemini Helium
    fireEvent.click(screen.getByRole("button", { name: /Thinking effort for Gemini Helium/i }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^High$/i }));
    expect(onSelect).toHaveBeenCalledWith("gemini", "gemini-helium-high", "high");

    // Re-open and verify non-suffixed Ollama model also exposes thinking effort selector
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("button", { name: /Thinking effort for Qwen 3.5 4B/i }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Low$/i }));
    expect(onSelect).toHaveBeenCalledWith("ollama", "qwen3.5:4b-q4_K_M", "low");
  });
});

describe("Themes & Custom App Icons", () => {
  it("includes Warm Paper, Retro Terminal, and Cobalt Studio themes", () => {
    const ids = BUILTIN_THEMES.map((t) => t.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        "cupertino-daylight",
        "macos-dark-glass",
        "saku-obsidian-lavender",
        "warm-paper",
        "retro-terminal",
        "cobalt-studio",
      ]),
    );
  });

  it("lets users choose a custom app icon in OnboardingModal and SettingsView", async () => {
    const onComplete = vi.fn().mockResolvedValue(undefined);
    const { unmount } = render(
      <OnboardingModal
        uiPrefs={{ ...DEFAULT_UI_PREFS, avatar_customizations: DEFAULT_AVATAR_CUSTOMIZATIONS }}
        routing={{
          default_provider: "local",
          default_model: "qwen3-4b-q4",
          ollama_url: "http://127.0.0.1:11434",
          fast_model: "",
          reasoning_model: "",
          heavy_model: "",
          enabled_providers: [],
          provider_models: {},
          selected_models: {},
        }}
        onVerifyProvider={vi.fn()}
        onSelectProviderModel={vi.fn()}
        onPickFolder={vi.fn()}
        onAddStarterNote={vi.fn()}
        onComplete={onComplete}
      />,
    );

    // All icon labels are single words and Default points to the original SAKU app icon PNG
    expect(APP_ICON_OPTIONS.map((o) => o.label)).toEqual([
      "Default",
      "Light",
      "Chat",
      "Lavender",
      "Prism",
      "Glossy",
      "Terminal",
    ]);
    for (const opt of APP_ICON_OPTIONS) {
      expect(opt.label.trim().includes(" ")).toBe(false);
      expect(opt.src).toMatch(/^\/app-icons\/.+\.png$/);
    }

    // Header mark stays the monochrome SVG when no iconId override is passed
    const { container: logoContainer } = render(<SakuLogoMark size={18} />);
    expect(logoContainer.querySelector("svg[data-saku-logo-mark='true']")).toBeTruthy();
    expect(logoContainer.querySelector("img")).toBeNull();

    // Advance Step 1 -> Step 2 (Companion & App Icon)
    fireEvent.click(screen.getByRole("button", { name: /^Continue$/i }));
    fireEvent.click(await screen.findByRole("radio", { name: /^Terminal$/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Continue$/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Continue$/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Finish Setup$/i }));
    await waitFor(() => {
      expect(onComplete).toHaveBeenCalledWith(
        expect.objectContaining({ app_icon: "pixel-terminal" }),
      );
    });
    unmount();

    const onSaveUiPrefs = vi.fn().mockResolvedValue(undefined);
    render(
      <SettingsView
        routing={{
          default_provider: "local",
          default_model: "qwen3-4b-q4",
          ollama_url: "http://127.0.0.1:11434",
          fast_model: "",
          reasoning_model: "",
          heavy_model: "",
          enabled_providers: [],
          provider_models: {},
          selected_models: {},
        }}
        providerAuth={[]}
        uiPrefs={{ ...DEFAULT_UI_PREFS, avatar_customizations: DEFAULT_AVATAR_CUSTOMIZATIONS }}
        agentGrowth={[]}
        personaDocs={[]}
        initialTab="appearance"
        onSaveRouting={vi.fn()}
        onVerifyProvider={vi.fn()}
        onDisableProvider={vi.fn()}
        onSaveUiPrefs={onSaveUiPrefs}
        onReplayOnboarding={vi.fn()}
        onRunBenchmarks={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("radio", { name: /^Glossy$/i }));
    expect(onSaveUiPrefs).toHaveBeenCalledWith(
      expect.objectContaining({ app_icon: "glossy-saku" }),
    );
  });
});
