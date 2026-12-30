import type { FontPreset, SlashMode, ThemeTokens } from "../types";

export const BUILTIN_THEMES: ThemeTokens[] = [
  {
    id: "cupertino-daylight",
    name: "Cupertino Light",
    appearance: "light",
    colors: {
      bgCanvas: "#F5F5F7",
      bgCard: "#FFFFFF",
      bgCardMuted: "#EBEBF0",
      bgRail: "#EFEFF4",
      bgChrome: "rgba(255, 255, 255, 0.72)",
      borderSubtle: "rgba(29, 29, 31, 0.08)",
      textPrimary: "#1D1D1F",
      textMuted: "#636366",
      textOnRail: "#1D1D1F",
      textOnAccent: "#FFFFFF",
      accent: "#0066CC",
      accentSoft: "rgba(0, 102, 204, 0.12)",
      accentFeature: "#5856D6",
      vaultAccent: "#B25000",
      warning: "#D70015",
    },
    radii: { card: 14, pill: 8 },
    spacing: { cardPad: 20 },
  },
  {
    id: "macos-dark-glass",
    name: "Graphite Dark",
    appearance: "dark",
    colors: {
      bgCanvas: "#161618",
      bgCard: "#222225",
      bgCardMuted: "#2C2C2E",
      bgRail: "#111113",
      bgChrome: "rgba(34, 34, 37, 0.72)",
      borderSubtle: "rgba(255, 255, 255, 0.09)",
      textPrimary: "#F5F5F7",
      textMuted: "#A1A1A6",
      textOnRail: "#F5F5F7",
      textOnAccent: "#0B0B0D",
      accent: "#409CFF",
      accentSoft: "rgba(64, 156, 255, 0.16)",
      accentFeature: "#64D2FF",
      vaultAccent: "#FFD60A",
      warning: "#FF453A",
    },
    radii: { card: 14, pill: 8 },
    spacing: { cardPad: 20 },
  },
  {
    id: "saku-obsidian-lavender",
    name: "Midnight Iris",
    appearance: "dark",
    colors: {
      bgCanvas: "#0A0A0C",
      bgCard: "#141418",
      bgCardMuted: "#1E1E24",
      bgRail: "#08080A",
      bgChrome: "rgba(20, 20, 24, 0.74)",
      borderSubtle: "rgba(255, 255, 255, 0.09)",
      textPrimary: "#F5F5F7",
      textMuted: "#A1A1AA",
      textOnRail: "#F5F5F7",
      textOnAccent: "#0A0A0C",
      accent: "#B594FF",
      accentSoft: "rgba(181, 148, 255, 0.16)",
      accentFeature: "#FF6B8A",
      vaultAccent: "#FFD60A",
      warning: "#FF453A",
    },
    radii: { card: 14, pill: 8 },
    spacing: { cardPad: 20 },
  },
  {
    id: "warm-paper",
    name: "Warm Paper",
    appearance: "light",
    colors: {
      bgCanvas: "#FAF6EE",
      bgCard: "#FFFDF9",
      bgCardMuted: "#F1EADD",
      bgRail: "#F4EDE1",
      bgChrome: "rgba(255, 253, 249, 0.78)",
      borderSubtle: "rgba(35, 31, 26, 0.10)",
      textPrimary: "#231F1A",
      textMuted: "#5C5347",
      textOnRail: "#231F1A",
      textOnAccent: "#FFFFFF",
      accent: "#B84D12",
      accentSoft: "rgba(184, 77, 18, 0.12)",
      accentFeature: "#6D28D9",
      vaultAccent: "#92400E",
      warning: "#B91C1C",
    },
    radii: { card: 14, pill: 8 },
    spacing: { cardPad: 20 },
  },
  {
    id: "retro-terminal",
    name: "Retro Terminal",
    appearance: "dark",
    colors: {
      bgCanvas: "#090F0B",
      bgCard: "#101A13",
      bgCardMuted: "#17251B",
      bgRail: "#060B08",
      bgChrome: "rgba(16, 26, 19, 0.78)",
      borderSubtle: "rgba(52, 211, 153, 0.14)",
      textPrimary: "#E4F7E8",
      textMuted: "#8CB596",
      textOnRail: "#E4F7E8",
      textOnAccent: "#052014",
      accent: "#34D399",
      accentSoft: "rgba(52, 211, 153, 0.15)",
      accentFeature: "#FBBF24",
      vaultAccent: "#FCD34D",
      warning: "#F87171",
    },
    radii: { card: 10, pill: 6 },
    spacing: { cardPad: 20 },
  },
  {
    id: "cobalt-studio",
    name: "Cobalt Studio",
    appearance: "dark",
    colors: {
      bgCanvas: "#0B1120",
      bgCard: "#131C31",
      bgCardMuted: "#1C2845",
      bgRail: "#080D19",
      bgChrome: "rgba(19, 28, 49, 0.76)",
      borderSubtle: "rgba(148, 163, 184, 0.14)",
      textPrimary: "#EFF6FF",
      textMuted: "#94A3B8",
      textOnRail: "#EFF6FF",
      textOnAccent: "#081221",
      accent: "#38BDF8",
      accentSoft: "rgba(56, 189, 248, 0.15)",
      accentFeature: "#A78BFA",
      vaultAccent: "#FBBF24",
      warning: "#FB7185",
    },
    radii: { card: 14, pill: 8 },
    spacing: { cardPad: 20 },
  },
];

export const FONT_PRESET_OPTIONS: Array<{
  id: FontPreset;
  label: string;
  sample: string;
  sans: string;
  display: string;
}> = [
  {
    id: "rounded",
    label: "Playful Studio",
    sample: "Bricolage Grotesque + Plus Jakarta",
    sans: '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif',
    display: '"Bricolage Grotesque", "SF Pro Rounded", "ui-rounded", "Plus Jakarta Sans", -apple-system, sans-serif',
  },
  {
    id: "humanist",
    label: "Modern Humanist",
    sample: "Plus Jakarta Sans",
    sans: '"Plus Jakarta Sans", "Avenir Next", "Segoe UI", system-ui, sans-serif',
    display: '"Plus Jakarta Sans", "Avenir Next", system-ui, sans-serif',
  },
  {
    id: "editorial",
    label: "Editorial Serif",
    sample: "New York / Georgia Headings",
    sans: '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, system-ui, sans-serif',
    display: '"New York", "Iowan Old Style", Georgia, ui-serif, serif',
  },
  {
    id: "system",
    label: "Classic macOS",
    sample: "SF Pro System Font",
    sans: '-apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif',
    display: '-apple-system, BlinkMacSystemFont, "SF Pro Display", system-ui, sans-serif',
  },
];

export function resolveTheme(themeId: string, customThemes: ThemeTokens[]): ThemeTokens {
  return (
    customThemes.find((t) => t.id === themeId) ??
    BUILTIN_THEMES.find((t) => t.id === themeId) ??
    BUILTIN_THEMES[0]
  );
}

export function validateThemeJson(raw: unknown): ThemeTokens {
  if (!raw || typeof raw !== "object") {
    throw new Error("Theme JSON must be an object.");
  }
  const obj = raw as Partial<ThemeTokens>;
  if (!obj.id || typeof obj.id !== "string") throw new Error("Theme requires string 'id'.");
  if (!obj.name || typeof obj.name !== "string") throw new Error("Theme requires string 'name'.");
  if (obj.appearance !== "dark" && obj.appearance !== "light") {
    throw new Error("Theme 'appearance' must be 'dark' or 'light'.");
  }
  const requiredColorKeys: Array<keyof ThemeTokens["colors"]> = [
    "bgCanvas",
    "bgCard",
    "bgCardMuted",
    "bgRail",
    "bgChrome",
    "borderSubtle",
    "textPrimary",
    "textMuted",
    "textOnRail",
    "textOnAccent",
    "accent",
    "accentSoft",
    "accentFeature",
    "vaultAccent",
    "warning",
  ];
  if (!obj.colors || typeof obj.colors !== "object") {
    throw new Error("Theme requires 'colors' object.");
  }
  for (const key of requiredColorKeys) {
    if (typeof obj.colors[key] !== "string" || !obj.colors[key]) {
      throw new Error(`Theme colors.${key} must be a non-empty color string.`);
    }
  }
  return {
    id: obj.id,
    name: obj.name,
    appearance: obj.appearance,
    colors: obj.colors,
    radii: {
      card: typeof obj.radii?.card === "number" ? obj.radii.card : 14,
      pill: typeof obj.radii?.pill === "number" ? obj.radii.pill : 8,
    },
    spacing: {
      cardPad: typeof obj.spacing?.cardPad === "number" ? obj.spacing.cardPad : 20,
    },
  };
}

function hexToRgb(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace("#", "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function relLuminance([r, g, b]: [number, number, number]): number {
  const f = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

export function contrastRatio(hexA: string, hexB: string): number {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  if (!a || !b) return 0;
  const la = relLuminance(a);
  const lb = relLuminance(b);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

function bestTextForBackground(bgHex: string, preferred: string): string {
  if (contrastRatio(preferred, bgHex) >= 4.5) return preferred;
  const whiteRatio = contrastRatio("#ffffff", bgHex);
  const darkRatio = contrastRatio("#0b0e18", bgHex);
  return whiteRatio >= darkRatio ? "#ffffff" : "#0b0e18";
}

export function applyThemeCssVars(
  theme: ThemeTokens,
  density: "spacious" | "compact",
  modeReactiveAccent: boolean,
  mode: SlashMode,
  fontPreset: FontPreset = "rounded",
): void {
  const root = document.documentElement;
  const c = theme.colors;
  let activeAccent = c.accent;
  if (modeReactiveAccent) {
    if (mode === "brief") activeAccent = c.accentFeature;
    else if (mode === "deep") activeAccent = c.accent;
    else if (mode === "ghost") activeAccent = c.textPrimary;
  }

  const activeTextOnAccent = bestTextForBackground(activeAccent, c.textOnAccent);
  const font =
    FONT_PRESET_OPTIONS.find((f) => f.id === fontPreset) ?? FONT_PRESET_OPTIONS[0];

  root.style.setProperty("--bg-canvas", c.bgCanvas);
  root.style.setProperty("--bg-card", c.bgCard);
  root.style.setProperty("--bg-card-muted", c.bgCardMuted);
  root.style.setProperty("--bg-rail", c.bgRail);
  root.style.setProperty("--bg-chrome", c.bgChrome);
  root.style.setProperty("--border-subtle", c.borderSubtle);
  root.style.setProperty(
    "--specular-top",
    theme.appearance === "dark" ? "rgba(255, 255, 255, 0.12)" : "rgba(255, 255, 255, 0.85)",
  );
  root.style.setProperty("--text-primary", c.textPrimary);
  root.style.setProperty("--text-muted", c.textMuted);
  root.style.setProperty("--text-on-rail", c.textOnRail);
  root.style.setProperty("--text-on-accent", activeTextOnAccent);
  root.style.setProperty("--accent", activeAccent);
  root.style.setProperty("--accent-soft", c.accentSoft);
  root.style.setProperty("--accent-feature", c.accentFeature);
  root.style.setProperty("--vault-accent", c.vaultAccent);
  root.style.setProperty("--warning", c.warning);
  root.style.setProperty("--radius-card", `${theme.radii.card}px`);
  root.style.setProperty("--radius-pill", `${theme.radii.pill}px`);
  root.style.setProperty("--font-sans", font.sans);
  root.style.setProperty("--font-display", font.display);
  const pad = density === "compact" ? Math.max(12, theme.spacing.cardPad - 6) : theme.spacing.cardPad;
  root.style.setProperty("--card-pad", `${pad}px`);
  root.dataset.appearance = theme.appearance;
}
