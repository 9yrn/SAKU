import type { ProviderAuthStatus, ProviderId, RoutingConfig } from "../types";

export type ThinkingEffort = "low" | "medium" | "high" | "xhigh";

export const EFFORT_ORDER: ThinkingEffort[] = ["low", "medium", "high", "xhigh"];

export type ModelBadge = "gemini" | "claude" | "openai" | "local" | "ollama";

export interface ParsedModelDisplay {
  baseKey: string;
  baseName: string;
  subtitle: string | null;
  effort: ThinkingEffort | null;
  badge: ModelBadge;
}

export interface ModelFamilyGroup {
  key: string;
  provider: ProviderId;
  baseName: string;
  subtitle: string | null;
  badge: ModelBadge;
  variants: Partial<Record<ThinkingEffort, string>>;
  hasNativeEffortVariants: boolean;
  defaultModelId: string;
}

export function formatEffortLabel(effort: ThinkingEffort): string {
  switch (effort) {
    case "low":
      return "Low";
    case "medium":
      return "Medium";
    case "high":
      return "High";
    case "xhigh":
      return "Extra High";
  }
}

export function toBehaviorEffort(effort: ThinkingEffort): "low" | "medium" | "high" {
  return effort === "xhigh" ? "high" : effort;
}

const UPPER_TOKENS = new Map<string, string>([
  ["gpt", "GPT"],
  ["ai", "AI"],
  ["oss", "OSS"],
  ["api", "API"],
  ["llm", "LLM"],
  ["xl", "XL"],
]);

function smartTitleToken(tok: string): string {
  const low = tok.toLowerCase();
  if (UPPER_TOKENS.has(low)) return UPPER_TOKENS.get(low)!;
  if (/^\d+b$/.test(low)) return low.toUpperCase();
  if (/^([a-z]+)(\d+(?:\.\d+)?)$/.test(low)) {
    const [, alpha, num] = low.match(/^([a-z]+)(\d+(?:\.\d+)?)$/)!;
    const head = UPPER_TOKENS.get(alpha) ?? alpha.charAt(0).toUpperCase() + alpha.slice(1);
    return `${head} ${num}`;
  }
  return low.charAt(0).toUpperCase() + low.slice(1);
}

function detectBadge(provider: ProviderId, rawModel: string): ModelBadge {
  const low = rawModel.toLowerCase();
  if (low.includes("claude")) return "claude";
  if (low.includes("gemini") || provider === "gemini") return "gemini";
  if (low.includes("gpt") || /^o[134](-|$)/.test(low) || provider === "openai") return "openai";
  if (provider === "local") return "local";
  return "ollama";
}

export function parseModelDisplay(provider: ProviderId, rawModel: string): ParsedModelDisplay {
  const trimmed = rawModel.trim();
  const badge = detectBadge(provider, trimmed);
  const low = trimmed.toLowerCase();

  let effort: ThinkingEffort | null = null;
  let core = trimmed;
  const effortMatch = core.match(/-(xhigh|high|medium|low)$/i);
  if (effortMatch) {
    effort = effortMatch[1].toLowerCase() as ThinkingEffort;
    core = core.slice(0, -effortMatch[0].length);
  }

  // Orchestrator models match reference display: "Orchestrator Gemini Neon"
  if (low === "gemini-pro-orchestrator-neon") {
    return {
      baseKey: "orchestrator-gemini-neon",
      baseName: "Orchestrator",
      subtitle: "Gemini Neon",
      effort: null,
      badge,
    };
  }
  if (low === "gemini-pro-orchestrator") {
    return {
      baseKey: "orchestrator-gemini-pro",
      baseName: "Orchestrator",
      subtitle: "Gemini Pro",
      effort: null,
      badge,
    };
  }

  // Strip local quantization tags (e.g. "-q4_K_M", "-q4", ":latest")
  let cleaned = core
    .replace(/-q\d(?:_[A-Za-z0-9]+)*$/i, "")
    .replace(/:latest$/i, "");

  // Turn version dashes between digits into dots (e.g. "5-5" -> "5.5")
  cleaned = cleaned.replace(/(\d)-(\d)/g, "$1.$2");

  const tokens = cleaned
    .split(/[-_:\s]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const baseName = tokens.map(smartTitleToken).join(" ") || trimmed;
  const baseKey = tokens.join("-").toLowerCase() || low;
  return {
    baseKey,
    baseName,
    subtitle: null,
    effort,
    badge,
  };
}

const SUBSCRIPTION_PROVIDERS = new Set<ProviderId>(["gemini", "openai", "anthropic"]);

export function groupActiveModels(
  routing: RoutingConfig,
  providerAuth: ProviderAuthStatus[],
): ModelFamilyGroup[] {
  const authByProvider = new Map<ProviderId, ProviderAuthStatus>();
  for (const row of providerAuth) {
    authByProvider.set(row.provider, row);
  }

  const activeProviders = routing.enabled_providers.filter((prov) => {
    if (providerAuth.length > 0 && SUBSCRIPTION_PROVIDERS.has(prov)) {
      const auth = authByProvider.get(prov);
      if (auth && !auth.authenticated) {
        return false;
      }
    }
    return true;
  });

  const groups = new Map<string, ModelFamilyGroup>();

  for (const provider of activeProviders) {
    const models = routing.provider_models[provider] ?? [];
    for (const modelId of models) {
      const parsed = parseModelDisplay(provider, modelId);
      const groupKey = `${provider}::${parsed.baseKey}`;
      let group = groups.get(groupKey);
      if (!group) {
        group = {
          key: groupKey,
          provider,
          baseName: parsed.baseName,
          subtitle: parsed.subtitle,
          badge: parsed.badge,
          variants: {},
          hasNativeEffortVariants: false,
          defaultModelId: modelId,
        };
        groups.set(groupKey, group);
      }
      if (parsed.effort) {
        group.variants[parsed.effort] = modelId;
        group.hasNativeEffortVariants = true;
      } else {
        group.defaultModelId = modelId;
      }
    }
  }

  for (const g of groups.values()) {
    if (g.hasNativeEffortVariants) {
      g.defaultModelId =
        g.variants.medium ?? g.variants.low ?? g.variants.high ?? g.variants.xhigh ?? g.defaultModelId;
    }
  }

  if (groups.size === 0 && routing.default_model) {
    const parsed = parseModelDisplay(routing.default_provider, routing.default_model);
    const key = `${routing.default_provider}::${parsed.baseKey}`;
    groups.set(key, {
      key,
      provider: routing.default_provider,
      baseName: parsed.baseName,
      subtitle: parsed.subtitle,
      badge: parsed.badge,
      variants: parsed.effort ? { [parsed.effort]: routing.default_model } : {},
      hasNativeEffortVariants: Boolean(parsed.effort),
      defaultModelId: routing.default_model,
    });
  }

  return Array.from(groups.values());
}
