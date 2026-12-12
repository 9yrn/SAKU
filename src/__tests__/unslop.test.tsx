import { describe, expect, it } from "vitest";

describe("Unslop Craft & Visual Restraint", () => {
  it("keeps surfaces neutral, removes hue gradients/glows, uppercase labels, width transitions, and idle loops", async () => {
    // @ts-expect-error node:fs is available in Vitest runner without @types/node
    const fs = await import("node:fs");
    const css = fs.readFileSync("src/styles/app.css", "utf8") as string;
    const homeSource = fs.readFileSync("src/components/HomeBentoView.tsx", "utf8") as string;
    const workspaceSource = fs.readFileSync("src/components/WorkspaceView.tsx", "utf8") as string;

    expect(css).not.toContain("linear-gradient(135deg, var(--accent)");
    expect(css).not.toContain("color-mix(in srgb, var(--accent) 45%");
    expect(css).not.toContain("color-mix(in srgb, var(--accent) 55%");
    expect(css).not.toContain("text-transform: uppercase");
    expect(css).not.toContain("transition: width");
    expect(css).not.toContain("animation: avatar-float");
    expect(css).toContain(".keycap");
    expect(css).toContain(".meta-stat");
    expect(css).toContain(".toggle-chip");

    expect(homeSource).not.toContain("Cosmic Local Vault");
    expect(homeSource).not.toContain("Sparkles");
    expect(workspaceSource).not.toContain("✨");
    expect(workspaceSource).not.toContain("Sparkles");
  });
});
