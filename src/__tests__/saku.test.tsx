import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { BUILTIN_THEMES, contrastRatio, validateThemeJson } from "../themes/presets";
import { SLASH_MODE_PRESETS, isPresetModified, type BehaviorConfig } from "../types";
import { CitationText } from "../components/CitationText";

describe("Theme Presets & WCAG AA Contrast", () => {
  it("validates all 3 built-in JSON theme presets and satisfies WCAG AA contrast", () => {
    expect(BUILTIN_THEMES).toHaveLength(3);
    for (const theme of BUILTIN_THEMES) {
      const roundTrip = validateThemeJson(JSON.parse(JSON.stringify(theme)));
      expect(roundTrip.id).toBe(theme.id);
      expect(contrastRatio(theme.colors.textPrimary, theme.colors.bgCard)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(theme.colors.textPrimary, theme.colors.bgCanvas)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(theme.colors.textOnRail, theme.colors.bgRail)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(theme.colors.textOnAccent, theme.colors.accent)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("Unified Behavior Presets", () => {
  it("tracks preset modification when a slider diverges", () => {
    const preset = SLASH_MODE_PRESETS.brief;
    const base: BehaviorConfig = {
      mode: "brief",
      directness: preset.directness,
      proactivity: preset.proactivity,
      recency_bias: preset.recency_bias,
      rigor: preset.rigor,
      model_tier: preset.model_tier,
      temperature_override: null,
      max_tokens_override: null,
      reasoning_effort: "medium",
    };
    expect(isPresetModified(base)).toBe(false);
    expect(isPresetModified({ ...base, directness: 20 })).toBe(true);
  });
});

describe("CitationText", () => {
  it("renders clickable inline citation pills and reveals source metadata", () => {
    render(
      <CitationText
        text="Flight departs at 09:30 [S1]."
        citations={[
          {
            citation_id: "S1",
            doc_id: 7,
            doc_title: "Trip Itinerary",
            path_or_ref: "/Users/me/Notes/trip.md",
            source_kind: "note",
            heading: "Flights",
            start_line: 10,
            end_line: 22,
            snippet: "JL043 departs 09:30 from HND.",
            score: 0.91,
            updated_at: 1700000000,
          },
        ]}
      />,
    );

    const btn = screen.getByRole("button", { name: /Inspect source S1: Trip Itinerary/i });
    fireEvent.click(btn);
    expect(screen.getByText(/L10–22/)).toBeTruthy();
    expect(screen.getByText(/JL043 departs 09:30 from HND\./)).toBeTruthy();
  });
});
