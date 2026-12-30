import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { BUILTIN_THEMES, applyThemeCssVars, contrastRatio } from "../themes/presets";
import { FRIENDS_CATALOG, normalizeAvatarId } from "../avatars/friends";
import { CharacterAvatar } from "../components/CharacterAvatar";
import { AvatarStudio } from "../components/AvatarStudio";
import { OnboardingModal } from "../components/OnboardingModal";
import { MarkdownMessage } from "../components/MarkdownMessage";
import { DEFAULT_UI_PREFS } from "../types";

function hexLuminance(hex: string): number {
  const clean = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(clean.slice(i, i + 2), 16) / 255);
  const f = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

describe("Apple HIG Themes & Mode-Reactive Contrast", () => {
  it("satisfies WCAG AA contrast on muted text and dynamic mode accents", () => {
    expect(BUILTIN_THEMES.map((t) => t.id)).toEqual([
      "cupertino-daylight",
      "macos-dark-glass",
      "saku-obsidian-lavender",
      "warm-paper",
      "retro-terminal",
      "cobalt-studio",
    ]);

    for (const theme of BUILTIN_THEMES) {
      expect(contrastRatio(theme.colors.textMuted, theme.colors.bgCard)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(theme.colors.textPrimary, theme.colors.bgCardMuted)).toBeGreaterThanOrEqual(4.5);

      for (const mode of ["brief", "think", "deep", "ghost"] as const) {
        applyThemeCssVars(theme, "spacious", true, mode, "rounded");
        const accent = document.documentElement.style.getPropertyValue("--accent");
        const onAccent = document.documentElement.style.getPropertyValue("--text-on-accent");
        expect(contrastRatio(onAccent, accent)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("adapts sidebar rail surface and text to light vs dark appearance with WCAG AA contrast", async () => {
    for (const theme of BUILTIN_THEMES) {
      expect(contrastRatio(theme.colors.textOnRail, theme.colors.bgRail)).toBeGreaterThanOrEqual(4.5);
      if (theme.appearance === "light") {
        expect(hexLuminance(theme.colors.bgRail)).toBeGreaterThan(0.7);
      } else {
        expect(hexLuminance(theme.colors.bgRail)).toBeLessThan(0.1);
      }
    }
    // @ts-expect-error node:fs is available in Vitest runner without @types/node
    const fs = await import("node:fs");
    const css = fs.readFileSync("src/styles/app.css", "utf8") as string;
    expect(css).not.toContain("color: rgba(237, 237, 237, 0.72)");
  });

  it("supports optional initial context fields during onboarding and skips cleanly", async () => {
    const onSaveProfileContext = vi.fn().mockResolvedValue(undefined);
    const onComplete = vi.fn().mockResolvedValue(undefined);
    const routing = {
      default_provider: "gemini" as const,
      default_model: "gemini-2.5-flash",
      ollama_url: "http://127.0.0.1:11434",
      fast_model: "gemini-2.5-flash",
      reasoning_model: "gemini-2.5-flash",
      heavy_model: "gemini-2.5-pro",
      enabled_providers: [],
      provider_models: {},
      selected_models: {},
    };

    const { unmount } = render(
      <OnboardingModal
        uiPrefs={DEFAULT_UI_PREFS}
        routing={routing}
        onVerifyProvider={vi.fn()}
        onSelectProviderModel={vi.fn().mockResolvedValue(undefined)}
        onPickFolder={vi.fn().mockResolvedValue(undefined)}
        onAddStarterNote={vi.fn().mockResolvedValue(undefined)}
        onSaveProfileContext={onSaveProfileContext}
        onComplete={onComplete}
      />,
    );

    // Inline Skip details button advances cleanly without saving empty profile
    fireEvent.change(screen.getByPlaceholderText(/e\.g\. Designer/i), {
      target: { value: "Temporary" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Skip details/i }));
    expect(screen.getByText(/Pick a companion/i)).toBeTruthy();
    expect(onSaveProfileContext).not.toHaveBeenCalled();
    unmount();

    // Entering details saves initial context on Finish Setup
    render(
      <OnboardingModal
        uiPrefs={DEFAULT_UI_PREFS}
        routing={routing}
        onVerifyProvider={vi.fn()}
        onSelectProviderModel={vi.fn().mockResolvedValue(undefined)}
        onPickFolder={vi.fn().mockResolvedValue(undefined)}
        onAddStarterNote={vi.fn().mockResolvedValue(undefined)}
        onSaveProfileContext={onSaveProfileContext}
        onComplete={onComplete}
      />,
    );

    fireEvent.change(screen.getByPlaceholderText(/Your first name/i), { target: { value: "Aria" } });
    fireEvent.change(screen.getByPlaceholderText(/e\.g\. Designer/i), {
      target: { value: "Product Designer" },
    });
    fireEvent.change(screen.getByPlaceholderText(/e\.g\. Tokyo/i), {
      target: { value: "Seattle" },
    });
    fireEvent.change(screen.getByLabelText(/Age \(optional\)/i), { target: { value: "27" } });
    fireEvent.change(screen.getByPlaceholderText(/e\.g\. AI, music/i), {
      target: { value: "Synth pop, architecture" },
    });

    fireEvent.click(screen.getByRole("button", { name: /^Continue$/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Continue$/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Continue$/i }));
    fireEvent.click(screen.getByRole("button", { name: /Finish Setup/i }));

    await vi.waitFor(() => {
      expect(onSaveProfileContext).toHaveBeenCalledWith(
        {
          profession: "Product Designer",
          location: "Seattle",
          age: "27",
          interests: "Synth pop, architecture",
        },
        "Aria",
      );
      expect(onComplete).toHaveBeenCalledWith(
        expect.objectContaining({
          user_name: "Aria",
          user_profile: {
            profession: "Product Designer",
            location: "Seattle",
            age: "27",
            interests: "Synth pop, architecture",
          },
        }),
      );
    });
  });
});

describe("Saku & Friends SVG Catalog & Avatar Studio", () => {
  it("defines 5 distinct friends with personalities (including Ren) and renders interactive SVG portraits", () => {
    expect(FRIENDS_CATALOG).toHaveLength(5);
    const ids = FRIENDS_CATALOG.map((f) => f.id);
    expect(ids).toEqual(["saku", "mika", "ren", "nori", "kumo"]);
    expect(normalizeAvatarId("leo")).toBe("ren");

    const { container, rerender } = render(
      <CharacterAvatar
        avatarId="ren"
        customization={{
          characterId: "ren",
          bgColor: "#E0F2FE",
          shape: "circle",
          expression: "wink",
          eyewear: "round",
          flair: true,
        }}
        state="idle"
        reducedMotion={false}
        size={64}
      />,
    );

    const svg = container.querySelector("svg");
    expect(svg).toBeTruthy();
    expect(container.querySelector(".avatar-motion-active")).toBeTruthy();

    rerender(
      <CharacterAvatar
        avatarId="ren"
        customization={{
          characterId: "ren",
          bgColor: "transparent",
          shape: "squircle",
          expression: "default",
          eyewear: "auto",
          flair: false,
        }}
        state="idle"
        reducedMotion={true}
        size={64}
      />,
    );
    expect(container.querySelector(".avatar-motion-active")).toBeNull();
  });

  it("lets the user switch friends, look, background, shape, and shuffle in AvatarStudio", () => {
    const onSelectFriend = vi.fn();
    const onChangeCustomization = vi.fn();

    render(
      <AvatarStudio
        activeFriendId="saku"
        customizations={{
          saku: FRIENDS_CATALOG[0].defaultCustomization,
          mika: FRIENDS_CATALOG[1].defaultCustomization,
          ren: FRIENDS_CATALOG[2].defaultCustomization,
          nori: FRIENDS_CATALOG[3].defaultCustomization,
          kumo: FRIENDS_CATALOG[4].defaultCustomization,
        }}
        onSelectFriend={onSelectFriend}
        onChangeCustomization={onChangeCustomization}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Select Mika/i }));
    expect(onSelectFriend).toHaveBeenCalledWith("mika");

    fireEvent.click(screen.getByRole("button", { name: /Shape Circle/i }));
    expect(onChangeCustomization).toHaveBeenCalledWith(
      "saku",
      expect.objectContaining({ shape: "circle" }),
    );

    fireEvent.click(screen.getByRole("button", { name: /Background #FCE7F3/i }));
    expect(onChangeCustomization).toHaveBeenCalledWith(
      "saku",
      expect.objectContaining({ bgColor: "#FCE7F3" }),
    );

    fireEvent.click(screen.getByRole("button", { name: /Shuffle look/i }));
    expect(onChangeCustomization).toHaveBeenCalledTimes(3);
  });

  it("applies distinct visual pixel overlays when changing Expression (Calm/Happy/Wink/Focused) and Eyewear (Signature/None/Round/Square)", () => {
    const base = FRIENDS_CATALOG[0].defaultCustomization;

    const { container, rerender } = render(
      <CharacterAvatar
        avatarId="saku"
        customization={{ ...base, expression: "default", eyewear: "auto" }}
        size={64}
      />,
    );

    const svgCalm = container.querySelector("svg");
    expect(svgCalm?.getAttribute("data-expression")).toBe("default");
    expect(svgCalm?.getAttribute("data-eyewear")).toBe("auto");

    // Happy + Square eyewear renders pixel face overlay
    rerender(
      <CharacterAvatar
        avatarId="saku"
        customization={{ ...base, expression: "happy", eyewear: "square" }}
        size={64}
      />,
    );
    const happyHtml = container.querySelector("svg")?.innerHTML ?? "";
    expect(container.querySelector("svg")?.getAttribute("data-expression")).toBe("happy");
    expect(container.querySelector("svg")?.getAttribute("data-eyewear")).toBe("square");
    expect(container.querySelector('[data-pixel-overlay="face"]')).toBeTruthy();

    // Wink + None eyewear differs visually from Happy + Square
    rerender(
      <CharacterAvatar
        avatarId="saku"
        customization={{ ...base, expression: "wink", eyewear: "none" }}
        size={64}
      />,
    );
    const winkNoneHtml = container.querySelector("svg")?.innerHTML ?? "";
    expect(winkNoneHtml).not.toBe(happyHtml);
    expect(container.querySelector('[data-pixel-eyewear="none"]')).toBeTruthy();

    // Focused + Round differs visually from Wink + None
    rerender(
      <CharacterAvatar
        avatarId="saku"
        customization={{ ...base, expression: "focused", eyewear: "round" }}
        size={64}
      />,
    );
    const focusedRoundHtml = container.querySelector("svg")?.innerHTML ?? "";
    expect(focusedRoundHtml).not.toBe(winkNoneHtml);
    expect(container.querySelector('[data-pixel-expression="focused"]')).toBeTruthy();
    expect(container.querySelector('[data-pixel-eyewear="round"]')).toBeTruthy();
  });
});

describe("MarkdownMessage", () => {
  it("renders headings, bold, lists, copyable code blocks, and clickable [S1] citations", () => {
    render(
      <MarkdownMessage
        text={`## Weekly Plan\n\n- Review **design** doc [S1]\n\n\`\`\`ts\nconst x = 42;\n\`\`\``}
        citations={[
          {
            citation_id: "S1",
            doc_id: 9,
            doc_title: "Design Notes",
            path_or_ref: "/tmp/design.md",
            source_kind: "note",
            heading: "Goals",
            start_line: 1,
            end_line: 4,
            snippet: "Design goals summary.",
            score: 0.95,
            updated_at: 1700000000,
          },
        ]}
      />,
    );

    expect(screen.getByRole("heading", { name: "Weekly Plan" })).toBeTruthy();
    expect(screen.getByText("design").tagName).toBe("STRONG");
    expect(screen.getByText("const x = 42;")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Copy code/i })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Inspect source S1: Design Notes/i }));
    expect(screen.getByText(/Design goals summary\./)).toBeTruthy();
  });
});
