import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { BUILTIN_THEMES, applyThemeCssVars, contrastRatio } from "../themes/presets";
import { FRIENDS_CATALOG, normalizeAvatarId } from "../avatars/friends";
import { CharacterAvatar } from "../components/CharacterAvatar";
import { AvatarStudio } from "../components/AvatarStudio";
import { MarkdownMessage } from "../components/MarkdownMessage";

describe("Apple HIG Themes & Mode-Reactive Contrast", () => {
  it("satisfies WCAG AA contrast on muted text and dynamic mode accents", () => {
    expect(BUILTIN_THEMES.map((t) => t.id)).toEqual([
      "cupertino-daylight",
      "macos-dark-glass",
      "saku-obsidian-lavender",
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
