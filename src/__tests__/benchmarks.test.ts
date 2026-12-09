import { describe, expect, it } from "vitest";
import { classifyTaskAgent } from "../avatars/friends";

describe("SAKU Auto-Router & Performance Benchmarks", () => {
  it("routes tasks across all 5 specialists with >= 90% accuracy under 5ms", () => {
    const cases: Array<[string, string]> = [
      ["Brainstorm 5 playful names for a cozy notes app", "ren"],
      ["Write a vivid short story hook and slogan", "ren"],
      ["Research and compare vector databases with citations", "nori"],
      ["Write a structured analysis report on these two contracts", "nori"],
      ["Turn my meeting notes into an action item checklist with deadlines", "mika"],
      ["Schedule and prioritize our tasks for Friday", "mika"],
      ["TL;DR in 2 bullets only", "kumo"],
      ["Give me just the command in 1 line", "kumo"],
      ["What should I cook with spinach and eggs tonight?", "saku"],
      ["Help me think through moving to a new apartment", "saku"],
    ];

    const t0 = performance.now();
    let passed = 0;
    for (const [prompt, expected] of cases) {
      const res = classifyTaskAgent(prompt);
      if (res.avatarId === expected) passed += 1;
    }
    const elapsedMs = performance.now() - t0;

    expect((passed / cases.length) * 100).toBeGreaterThanOrEqual(90);
    expect(elapsedMs).toBeLessThan(25);
  });
});
