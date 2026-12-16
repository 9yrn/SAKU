import { describe, expect, it } from "vitest";

async function loadWorkspaceReaders() {
  // @ts-expect-error node:fs is available in Vitest runner without @types/node
  const fs = await import("node:fs");
  // @ts-expect-error node:path is available in Vitest runner without @types/node
  const path = await import("node:path");
  // @ts-expect-error process.cwd() exists in Vitest runner
  const root: string = process.cwd();
  const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8") as string;
  const exists = (rel: string) => fs.existsSync(path.join(root, rel)) as boolean;
  return { read, exists };
}

describe("README and Architecture Diagram Consistency", () => {
  it("validates README formatting, links, modules, scripts, and zero leaked secrets", async () => {
    const { read, exists } = await loadWorkspaceReaders();
    const readme = read("README.md");
    const pkg = JSON.parse(read("package.json")) as { scripts: Record<string, string> };

    // No duplicate shield badges or template placeholders
    const badges = readme.match(/!\[[^\]]+\]\(https:\/\/img\.shields\.io\/badge\/[^)]+\)/g) ?? [];
    expect(new Set(badges).size).toBe(badges.length);
    expect(readme).not.toMatch(/<your-username>|<your-repo>/);
    expect(readme).not.toMatch(/(?:^|[^A-Za-z0-9])sk-(?:proj-|[A-Za-z0-9_-]{20,})|AIza[0-9A-Za-z_-]{20,}|ghp_[0-9A-Za-z]{20,}/);

    // Every local diagram/markdown link resolves on disk cleanly without broken wrapping parens
    expect(readme).toContain("![SAKU Architecture](docs/diagrams/architecture.svg)");
    expect(readme).toContain("_(Editable Excalidraw source: [docs/diagrams/architecture.excalidraw](docs/diagrams/architecture.excalidraw))_");
    expect(exists("docs/diagrams/architecture.svg")).toBe(true);
    expect(exists("docs/diagrams/architecture.excalidraw")).toBe(true);
    expect(exists("docs/diagrams/architecture.py")).toBe(true);

    // Every referenced Rust source file exists on disk
    const rustRefs = readme.match(/\b[a-z_]+\.rs\b/g) ?? [];
    expect(rustRefs.length).toBeGreaterThanOrEqual(10);
    for (const file of new Set(rustRefs)) {
      expect(exists(`src-tauri/src/${file}`), `Missing src-tauri/src/${file}`).toBe(true);
    }

    // Every documented `npm run <script>` exists in package.json
    const scriptMatches = [...readme.matchAll(/npm run ([a-zA-Z0-9:_-]+)/g)];
    expect(scriptMatches.length).toBeGreaterThanOrEqual(3);
    for (const match of scriptMatches) {
      expect(pkg.scripts[match[1]], `Missing npm script: ${match[1]}`).toBeTruthy();
    }

    // All 5 companions appear in README and match persona markdown files
    for (const companion of ["saku", "mika", "ren", "nori", "kumo"]) {
      expect(readme.toLowerCase()).toContain(companion);
      expect(exists(`personas/${companion}.md`)).toBe(true);
    }
  });

  it("keeps architecture.excalidraw and rendered architecture.svg synchronized and secret-free", async () => {
    const { read } = await loadWorkspaceReaders();
    const rawJson = read("docs/diagrams/architecture.excalidraw");
    const svg = read("docs/diagrams/architecture.svg");

    const scene = JSON.parse(rawJson) as { elements?: Array<{ type: string }> };
    expect(Array.isArray(scene.elements)).toBe(true);
    expect(scene.elements!.length).toBeGreaterThan(20);
    expect(svg.trimStart().startsWith("<svg")).toBe(true);

    for (const keyPhrase of ["Qwen3", "potion-base-8M", "Keychain", "Tool Gate", "MCP", "Sessions"]) {
      expect(rawJson).toContain(keyPhrase);
      expect(svg).toContain(keyPhrase);
    }
    expect(svg).not.toMatch(/(?:^|[^A-Za-z0-9])sk-(?:proj-|[A-Za-z0-9_-]{20,})|AIza[0-9A-Za-z_-]{20,}|ghp_[0-9A-Za-z]{20,}/);
  });
});
