import {
  DEFAULT_AVATAR_CUSTOMIZATIONS,
  type AvatarCustomization,
  type AvatarId,
  type BehaviorConfig,
  type SlashMode,
} from "../types";

export interface FriendProfile {
  id: AvatarId;
  name: string;
  emoji: string;
  role: string;
  tagline: string;
  thinkingVerb: string;
  traits: string[];
  accentTint: string;
  personalityPrompt: string;
  defaultMode: SlashMode;
  behaviorDefaults: Pick<
    BehaviorConfig,
    "mode" | "directness" | "proactivity" | "recency_bias" | "rigor" | "model_tier"
  >;
  defaultCustomization: AvatarCustomization;
  starters: string[];
}

export const AVATAR_BG_SWATCHES: Array<{ label: string; value: string }> = [
  { label: "Transparent", value: "transparent" },
  { label: "Pure White", value: "#FFFFFF" },
  { label: "Warm Cream", value: "#F7EFE5" },
  { label: "Soft Blossom", value: "#FCE7F3" },
  { label: "Sky Mist", value: "#E0F2FE" },
  { label: "Mint Leaf", value: "#DCFCE7" },
  { label: "Soft Lavender", value: "#EDE9FE" },
  { label: "Cosmic Indigo", value: "#1D1536" },
];

export const FRIENDS_CATALOG: FriendProfile[] = [
  {
    id: "saku",
    name: "Saku",
    emoji: "🎧",
    role: "Everyday All-Rounder",
    tagline: "The cheerful kid who's handy at a bit of everything day-to-day.",
    thinkingVerb: "Saku is connecting your notes...",
    traits: ["All-Rounder", "Warm", "Day-to-Day"],
    accentTint: "#7C5CFF",
    personalityPrompt:
      "You are Saku, an upbeat everyday all-rounder kid—handy at daily tasks, summaries, and life admin with breezy warmth.",
    defaultMode: "think",
    behaviorDefaults: {
      mode: "think",
      directness: 48,
      proactivity: 65,
      recency_bias: 55,
      rigor: 65,
      model_tier: "reasoning",
    },
    defaultCustomization: DEFAULT_AVATAR_CUSTOMIZATIONS.saku,
    starters: [
      "Give me the easy gist of my latest notes.",
      "Help me map out what to tackle today.",
      "Explain this topic in plain everyday terms.",
    ],
  },
  {
    id: "mika",
    name: "Mika",
    emoji: "📋",
    role: "Action Planner",
    tagline: "Turns messy notes & calendars into crisp checklists and deadlines.",
    thinkingVerb: "Mika is sorting checklists & dates...",
    traits: ["Structured", "Crisp", "Checklists"],
    accentTint: "#0066CC",
    personalityPrompt:
      "You are Mika, an upbeat coordinator who leads with action-first checklists, timelines, and priority tags.",
    defaultMode: "brief",
    behaviorDefaults: {
      mode: "brief",
      directness: 86,
      proactivity: 88,
      recency_bias: 85,
      rigor: 82,
      model_tier: "fast",
    },
    defaultCustomization: DEFAULT_AVATAR_CUSTOMIZATIONS.mika,
    starters: [
      "Extract every deadline and action item.",
      "Turn my notes into a Now / Next / Later checklist.",
      "Spot any overlapping dates or blockers.",
    ],
  },
  {
    id: "ren",
    name: "Ren",
    emoji: "🎨",
    role: "Creative Spark",
    tagline: "Imaginative brainstormer for stories, pitches, names & visual riffs.",
    thinkingVerb: "Ren is sketching fresh angles...",
    traits: ["Creative", "Playful", "Vivid"],
    accentTint: "#D97706",
    personalityPrompt:
      "You are Ren, an expressive creative thinker who speaks in vivid scenes, metaphors, and 2-3 bold creative angles.",
    defaultMode: "think",
    behaviorDefaults: {
      mode: "think",
      directness: 32,
      proactivity: 80,
      recency_bias: 50,
      rigor: 35,
      model_tier: "reasoning",
    },
    defaultCustomization: DEFAULT_AVATAR_CUSTOMIZATIONS.ren,
    starters: [
      "Brainstorm 5 playful taglines from my notes.",
      "Pitch 3 creative directions for this project.",
      "Rewrite this draft with vivid storytelling flair.",
    ],
  },
  {
    id: "nori",
    name: "Nori",
    emoji: "🤓",
    role: "Research & Reports Nerd",
    tagline: "Deep-dive analyst who cross-checks facts and builds cited reports.",
    thinkingVerb: "Nori is cross-checking citations...",
    traits: ["Research", "Reports", "Cited"],
    accentTint: "#059669",
    personalityPrompt:
      "You are Nori, a lovable research nerd who writes structured reports with comparison tables, evidence caveats, and strict [S1] citations.",
    defaultMode: "deep",
    behaviorDefaults: {
      mode: "deep",
      directness: 30,
      proactivity: 55,
      recency_bias: 20,
      rigor: 95,
      model_tier: "heavy",
    },
    defaultCustomization: DEFAULT_AVATAR_CUSTOMIZATIONS.nori,
    starters: [
      "Generate a structured report comparing my sources.",
      "What claims in my notes still lack evidence?",
      "Synthesize key findings with exact [S1] citations.",
    ],
  },
  {
    id: "kumo",
    name: "Kumo",
    emoji: "☁️",
    role: "Cozy Minimalist",
    tagline: "Quiet sticky-note clarity—zero fluff, just the exact answer.",
    thinkingVerb: "Kumo is distilling the answer...",
    traits: ["Quiet", "Direct", "Minimal"],
    accentTint: "#4B5563",
    personalityPrompt:
      "You are Kumo, a calm minimalist who answers directly in 1-4 tight lines with zero preamble.",
    defaultMode: "ghost",
    behaviorDefaults: {
      mode: "ghost",
      directness: 96,
      proactivity: 10,
      recency_bias: 50,
      rigor: 85,
      model_tier: "fast",
    },
    defaultCustomization: DEFAULT_AVATAR_CUSTOMIZATIONS.kumo,
    starters: [
      "TL;DR in 3 tight bullets.",
      "Just the command or exact answer.",
      "Condense these notes to 4 lines.",
    ],
  },
];

export function normalizeAvatarId(id?: string | null): AvatarId {
  const clean = (id ?? "").trim().toLowerCase();
  if (clean === "leo" || clean === "ren") return "ren";
  if (clean === "mika") return "mika";
  if (clean === "nori") return "nori";
  if (clean === "kumo") return "kumo";
  return "saku";
}

export function getFriendProfile(id?: string | null): FriendProfile {
  const norm = normalizeAvatarId(id);
  return FRIENDS_CATALOG.find((f) => f.id === norm) ?? FRIENDS_CATALOG[0];
}

export function applyFriendToBehavior(
  current: BehaviorConfig,
  friendId: AvatarId,
): BehaviorConfig {
  const profile = getFriendProfile(friendId);
  return {
    ...current,
    ...profile.behaviorDefaults,
    avatar_id: profile.id,
    personality_prompt: profile.personalityPrompt,
  };
}

export function classifyTaskAgent(prompt: string): { avatarId: AvatarId; reason: string } {
  const low = prompt.toLowerCase();
  const hits = (kws: string[]) => kws.filter((k) => low.includes(k)).length;

  const minimal = hits([
    "tl;dr",
    "tldr",
    "1 line",
    "one line",
    "2 bullets",
    "3 bullets",
    "briefly",
    "short version",
    "concise only",
    "just the command",
    "just the number",
  ]);
  const creative = hits([
    "brainstorm",
    "creative",
    "story",
    "tagline",
    "slogan",
    "poem",
    "pitch",
    "metaphor",
    "name ideas",
    "naming",
    "script",
    "aesthetic",
    "imagine",
    "playful",
    "copywriting",
    "hook",
  ]);
  const research = hits([
    "research",
    "report",
    "compare",
    "comparison",
    "citation",
    "citations",
    "evidence",
    "analyze",
    "analysis",
    "deep dive",
    "tradeoff",
    "tradeoffs",
    "benchmark",
    "audit",
    "synthesize",
    "literature",
    "verify",
  ]);
  const planner = hits([
    "checklist",
    "deadline",
    "deadlines",
    "schedule",
    "meeting notes",
    "action item",
    "action items",
    "timeline",
    "roadmap",
    "todo",
    "to-do",
    "prioritize",
    "calendar",
    "itinerary",
  ]);

  if (minimal > 0 && minimal >= creative && minimal >= research) {
    return { avatarId: "kumo", reason: "Quick direct answer — Kumo keeps it razor-sharp" };
  }
  if (research > creative && research >= planner && research > 0) {
    return { avatarId: "nori", reason: "Research & structured report — Nori digs into evidence" };
  }
  if (creative > 0 && creative >= planner) {
    return { avatarId: "ren", reason: "Creative ideation & writing — Ren brings fresh angles" };
  }
  if (planner > 0) {
    return { avatarId: "mika", reason: "Planning & action items — Mika turns notes into checklists" };
  }
  return { avatarId: "saku", reason: "Everyday all-rounder — Saku helps across daily topics" };
}
