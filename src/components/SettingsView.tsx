import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  Download,
  Eye,
  EyeOff,
  Gauge,
  Globe,
  HardDriveDownload,
  KeyRound,
  Palette,
  Plug,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Sprout,
  Trash2,
  Type,
  Upload,
  Users,
} from "lucide-react";
import { api } from "../bridge";
import {
  BUILTIN_THEMES,
  FONT_PRESET_OPTIONS,
  resolveTheme,
  validateThemeJson,
} from "../themes/presets";
import type {
  AgentGrowth,
  ApiKeyStatus,
  BenchmarkReport,
  LocalRuntimeProgress,
  LocalRuntimeStatus,
  McpServerConfig,
  PersonaDoc,
  ProviderId,
  RoutingConfig,
  SemanticEmbeddingStatus,
  ThemeTokens,
  UiPrefs,
  VerifyProviderResult,
} from "../types";
import { AvatarStudio } from "./AvatarStudio";

export type SettingsTab = "ai" | "friends" | "appearance" | "benchmarks";

interface SettingsViewProps {
  routing: RoutingConfig;
  apiKeys: ApiKeyStatus[];
  uiPrefs: UiPrefs;
  agentGrowth: AgentGrowth[];
  personaDocs: PersonaDoc[];
  initialTab?: SettingsTab;
  onSaveRouting: (next: RoutingConfig) => Promise<void>;
  onVerifyProvider: (
    provider: ProviderId,
    key?: string,
    baseUrl?: string,
  ) => Promise<VerifyProviderResult>;
  onDisableProvider: (provider: ProviderId, clearKey: boolean) => Promise<void>;
  onSaveUiPrefs: (next: UiPrefs) => Promise<void>;
  onReplayOnboarding: () => void;
  onRunBenchmarks: () => Promise<BenchmarkReport>;
}

const PROVIDER_META: Array<{
  id: ProviderId;
  title: string;
  subtitle: string;
  needsKey: boolean;
}> = [
  {
    id: "ollama",
    title: "Local Ollama",
    subtitle: "Private on-device models running locally",
    needsKey: false,
  },
  {
    id: "openai",
    title: "OpenAI",
    subtitle: "GPT-4o, GPT-4.1 & OpenAI-compatible endpoints",
    needsKey: true,
  },
  {
    id: "anthropic",
    title: "Anthropic",
    subtitle: "Claude Sonnet & Haiku models",
    needsKey: true,
  },
  {
    id: "gemini",
    title: "Google Gemini",
    subtitle: "Gemini Flash, 4 & Gemma models",
    needsKey: true,
  },
];

export const SettingsView: React.FC<SettingsViewProps> = ({
  routing,
  apiKeys,
  uiPrefs,
  agentGrowth,
  personaDocs,
  initialTab = "ai",
  onSaveRouting,
  onVerifyProvider,
  onDisableProvider,
  onSaveUiPrefs,
  onReplayOnboarding,
  onRunBenchmarks,
}) => {
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [draftRouting, setDraftRouting] = useState<RoutingConfig>(routing);
  const [keyInputs, setKeyInputs] = useState<Record<string, string>>({});
  const [showKeys, setShowKeys] = useState<Record<string, boolean>>({});
  const [confirmRemoveKey, setConfirmRemoveKey] = useState<string | null>(null);
  const [busyProvider, setBusyProvider] = useState<string | null>(null);
  const [providerFeedback, setProviderFeedback] = useState<
    Partial<Record<ProviderId, { kind: "success" | "error"; text: string }>>
  >({});
  const [advancedJsonOpen, setAdvancedJsonOpen] = useState(false);
  const [themeJsonInput, setThemeJsonInput] = useState("");
  const [benchReport, setBenchReport] = useState<BenchmarkReport | null>(null);
  const [benchBusy, setBenchBusy] = useState(false);
  const [benchError, setBenchError] = useState<string | null>(null);
  const [braveKeyInput, setBraveKeyInput] = useState("");
  const [braveStatusHint, setBraveStatusHint] = useState<string | null>(null);
  const [braveConfigured, setBraveConfigured] = useState(false);
  const [showBraveKey, setShowBraveKey] = useState(false);
  const [localStatus, setLocalStatus] = useState<LocalRuntimeStatus | null>(null);
  const [selectedLocalModelId, setSelectedLocalModelId] = useState("qwen3-4b-q4");
  const [localProgress, setLocalProgress] = useState<LocalRuntimeProgress | null>(null);
  const [localBusy, setLocalBusy] = useState(false);
  const [semanticStatus, setSemanticStatus] = useState<SemanticEmbeddingStatus | null>(null);
  const [semanticBusy, setSemanticBusy] = useState(false);
  const [mcpServers, setMcpServers] = useState<McpServerConfig[]>([]);
  const [mcpName, setMcpName] = useState("");
  const [mcpTransport, setMcpTransport] = useState<"stdio" | "http">("stdio");
  const [mcpCommandLine, setMcpCommandLine] = useState("");
  const [mcpUrl, setMcpUrl] = useState("");
  const [mcpBusy, setMcpBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    api.getLocalRuntimeStatus?.().then((st) => {
      setLocalStatus(st);
      setSelectedLocalModelId(st.recommended_model_id || "qwen3-4b-q4");
    }).catch(() => {});
    api.getSemanticEmbeddingStatus?.().then(setSemanticStatus).catch(() => {});
    api.listMcpServers?.().then(setMcpServers).catch(() => {});
    let unlisten: (() => void) | undefined;
    api.onLocalRuntimeProgress?.((ev) => {
      setLocalProgress(ev);
    }).then((fn) => {
      unlisten = fn;
    }).catch(() => {});
    return () => {
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    const b = apiKeys.find((k) => k.provider === "brave");
    setBraveConfigured(Boolean(b?.configured));
    setBraveStatusHint(b?.hint || null);
  }, [apiKeys]);

  useEffect(() => {
    setDraftRouting(routing);
  }, [routing]);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const allThemes: ThemeTokens[] = [...BUILTIN_THEMES, ...uiPrefs.custom_themes];
  const currentTheme = resolveTheme(uiPrefs.active_theme, uiPrefs.custom_themes);
  const activePersonaDoc = personaDocs.find((p) => p.avatar_id === uiPrefs.default_avatar);
  const activeGrowth = agentGrowth.find((g) => g.avatar_id === uiPrefs.default_avatar);

  const verify = async (prov: ProviderId) => {
    setBusyProvider(prov);
    setStatus(null);
    setProviderFeedback((prev) => ({ ...prev, [prov]: undefined }));
    const hadConfiguredKey = Boolean(apiKeys.find((k) => k.provider === prov)?.configured);
    const enteredNewKey = Boolean((keyInputs[prov] ?? "").trim());
    try {
      const baseUrl =
        prov === "ollama"
          ? draftRouting.ollama_url
          : prov === "openai"
            ? draftRouting.openai_base_url
            : undefined;
      const res =
        baseUrl !== undefined
          ? await onVerifyProvider(prov, keyInputs[prov], baseUrl)
          : await onVerifyProvider(prov, keyInputs[prov]);
      setDraftRouting(res.routing);
      setKeyInputs((prev) => ({ ...prev, [prov]: "" }));
      setConfirmRemoveKey(null);
      const okMsg =
        hadConfiguredKey && enteredNewKey
          ? `Replaced saved key & verified ${res.models.length} viable models (${res.selected_model} active).`
          : `${prov} enabled · ${res.models.length} viable models ready.`;
      setProviderFeedback((prev) => ({ ...prev, [prov]: { kind: "success", text: okMsg } }));
      setStatus(okMsg);
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      const errMsg =
        hadConfiguredKey && enteredNewKey
          ? `${rawMsg} Previous saved key was kept unchanged.`
          : rawMsg;
      setProviderFeedback((prev) => ({ ...prev, [prov]: { kind: "error", text: errMsg } }));
      setStatus(errMsg);
    } finally {
      setBusyProvider(null);
    }
  };

  const selectModel = async (prov: ProviderId, model: string) => {
    const next: RoutingConfig = {
      ...draftRouting,
      default_provider: prov,
      default_model: model,
      selected_models: { ...draftRouting.selected_models, [prov]: model },
    };
    setDraftRouting(next);
    await onSaveRouting(next);
    const msg = `Selected ${model} for ${prov}.`;
    setProviderFeedback((prev) => ({ ...prev, [prov]: { kind: "success", text: msg } }));
    setStatus(msg);
  };

  const exportTheme = () => {
    setThemeJsonInput(JSON.stringify(currentTheme, null, 2));
    setStatus("Current theme JSON placed in editor below for copying.");
  };

  const importTheme = async () => {
    try {
      const parsed = validateThemeJson(JSON.parse(themeJsonInput));
      const filtered = uiPrefs.custom_themes.filter((t) => t.id !== parsed.id);
      await onSaveUiPrefs({
        ...uiPrefs,
        custom_themes: [...filtered, parsed],
        active_theme: parsed.id,
      });
      setStatus(`Imported & activated theme "${parsed.name}".`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="bento-grid">
      <div className="bento-card span-12" style={{ gap: "0.75rem" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.75rem" }}>
          <div>
            <h1 className="display-title" style={{ fontSize: "1.45rem" }}>
              Preferences
            </h1>
            <p className="muted-copy" style={{ margin: "0.2rem 0 0", fontSize: "0.84rem" }}>
              Connect AI providers, read friend personas & growth, and customize layout & feel.
            </p>
          </div>
          <div className="segmented-row" role="tablist" aria-label="Settings sections">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "ai"}
              className={`seg-btn ${tab === "ai" ? "active" : ""}`}
              onClick={() => setTab("ai")}
            >
              <Cpu size={14} /> AI & Models
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "friends"}
              className={`seg-btn ${tab === "friends" ? "active" : ""}`}
              onClick={() => setTab("friends")}
            >
              <Users size={16} strokeWidth={1.5} /> Friends & Avatars
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "appearance"}
              className={`seg-btn ${tab === "appearance" ? "active" : ""}`}
              onClick={() => setTab("appearance")}
            >
              <Palette size={14} /> Appearance & General
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "benchmarks"}
              className={`seg-btn ${tab === "benchmarks" ? "active" : ""}`}
              onClick={() => setTab("benchmarks")}
            >
              <Gauge size={14} /> Dev & Benchmarks
            </button>
          </div>
        </div>

        {status && (
          <div className="pill" role="status" style={{ borderRadius: 12, padding: "0.5rem 0.8rem" }}>
            {status}
          </div>
        )}
      </div>

      {tab === "ai" && (
        <>
          <section className="bento-card span-12">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "0.5rem", flexWrap: "wrap" }}>
              <div>
                <h2 className="section-title" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <HardDriveDownload size={15} /> Built-in Local AI (Zero API Key)
                </h2>
                <p className="muted-copy" style={{ margin: "0.2rem 0 0", fontSize: "0.8rem" }}>
                  Run Qwen3 completely offline inside SAKU. {localStatus ? `${localStatus.total_ram_gb} GB RAM detected — recommended tier ready.` : "Auto-detects RAM and downloads the right model."}
                </p>
              </div>
              <span className="pill">
                {localStatus?.running
                  ? `Running (${localStatus.running_model_id})`
                  : localStatus?.binary_installed
                    ? "Engine ready (unloaded when idle)"
                    : "1-click offline setup"}
              </span>
            </div>

            <div style={{ display: "flex", gap: "0.55rem", flexWrap: "wrap", alignItems: "center", marginTop: "0.65rem" }}>
              <select
                className="field-input"
                aria-label="Built-in local AI model"
                style={{ flex: 1, minWidth: 220 }}
                value={selectedLocalModelId}
                onChange={(e) => setSelectedLocalModelId(e.target.value)}
              >
                {(localStatus?.catalog ?? [
                  { id: "qwen3-4b-q4", label: "Qwen3 4B (Fast, 8 GB RAM)", size_label: "~2.6 GB", installed: false },
                ]).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label} · {m.size_label}
                    {m.installed ? " ✓ Installed" : m.id === localStatus?.recommended_model_id ? " ★ Recommended" : ""}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn-primary"
                disabled={localBusy}
                onClick={async () => {
                  setLocalBusy(true);
                  setStatus(null);
                  try {
                    const res = await api.setupLocalModel(selectedLocalModelId);
                    setLocalStatus(res.status);
                    setDraftRouting(res.routing);
                    await onSaveRouting(res.routing);
                    setLocalProgress(null);
                    setStatus(`Built-in Local AI ready (${selectedLocalModelId}).`);
                  } catch (err) {
                    setStatus(err instanceof Error ? err.message : String(err));
                  } finally {
                    setLocalBusy(false);
                  }
                }}
              >
                <HardDriveDownload size={14} />
                {localBusy ? "Installing..." : "Install & Enable Local AI"}
              </button>
              {localStatus?.running && (
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={async () => {
                    const next = await api.stopLocalRuntime();
                    setLocalStatus(next);
                    setStatus("Unloaded Built-in Local AI from memory.");
                  }}
                >
                  Stop Engine
                </button>
              )}
            </div>

            {localBusy && localProgress && (
              <div style={{ marginTop: "0.5rem", fontSize: "0.78rem" }} className="muted-copy">
                {localProgress.message} {localProgress.percent > 0 ? `(${localProgress.percent}%)` : ""}
              </div>
            )}
          </section>

          <section className="bento-card span-12">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
              <div>
                <h2 className="section-title" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <Sparkles size={15} /> Smart Semantic Search
                </h2>
                <p className="muted-copy" style={{ margin: "0.2rem 0 0", fontSize: "0.8rem" }}>
                  Local pure-Rust semantic embeddings ({semanticStatus?.model_name ?? "minishlab/potion-base-8M"}) find synonyms and concepts across your vault offline.
                </p>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                <span className="pill">
                  {semanticStatus?.loaded
                    ? `Active (${semanticStatus.semantic_chunks}/${semanticStatus.total_chunks} chunks)`
                    : "Using fast hash fallback"}
                </span>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={semanticBusy}
                  onClick={async () => {
                    setSemanticBusy(true);
                    try {
                      const next = await api.installSemanticEmbeddings();
                      setSemanticStatus(next);
                      setStatus(`Semantic Search ready (${next.semantic_chunks} chunks indexed).`);
                    } catch (err) {
                      setStatus(err instanceof Error ? err.message : String(err));
                    } finally {
                      setSemanticBusy(false);
                    }
                  }}
                >
                  {semanticBusy
                    ? "Indexing..."
                    : semanticStatus?.installed
                      ? "Re-index Vault"
                      : "Install Semantic Search"}
                </button>
              </div>
            </div>
          </section>

          {PROVIDER_META.map((meta) => {
            const st = apiKeys.find((k) => k.provider === meta.id);
            const enabled = draftRouting.enabled_providers.includes(meta.id);
            const models = draftRouting.provider_models[meta.id] ?? [];
            const selectedModel = draftRouting.selected_models[meta.id] ?? models[0] ?? "";

            return (
              <section key={meta.id} className="bento-card span-6">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "0.5rem" }}>
                  <div>
                    <h2 className="section-title" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <KeyRound size={15} /> {meta.title}
                    </h2>
                    <p className="muted-copy" style={{ margin: "0.2rem 0 0", fontSize: "0.8rem" }}>
                      {meta.subtitle}
                    </p>
                  </div>
                  <span className="pill">
                    {enabled ? (
                      <>
                        <CheckCircle2 size={12} style={{ color: "var(--accent)" }} /> Enabled
                      </>
                    ) : (
                      "Not enabled"
                    )}
                  </span>
                </div>

                {meta.id === "ollama" && (
                  <label style={{ fontSize: "0.82rem", display: "grid", gap: "0.3rem" }}>
                    Ollama URL
                    <input
                      className="field-input"
                      value={draftRouting.ollama_url}
                      onChange={(e) =>
                        setDraftRouting({ ...draftRouting, ollama_url: e.target.value })
                      }
                    />
                  </label>
                )}

                {meta.id === "openai" && (
                  <label style={{ fontSize: "0.82rem", display: "grid", gap: "0.3rem" }}>
                    OpenAI Base URL
                    <input
                      className="field-input"
                      value={draftRouting.openai_base_url}
                      onChange={(e) =>
                        setDraftRouting({ ...draftRouting, openai_base_url: e.target.value })
                      }
                    />
                  </label>
                )}

                {meta.needsKey && (
                  <div className="key-input-wrap">
                    <input
                      type={showKeys[meta.id] ? "text" : "password"}
                      className="field-input"
                      autoComplete="off"
                      spellCheck={false}
                      placeholder={
                        st?.configured
                          ? `Configured (${st.hint}) — paste new key to replace`
                          : `Enter ${meta.id} API key`
                      }
                      value={keyInputs[meta.id] ?? ""}
                      onChange={(e) => setKeyInputs({ ...keyInputs, [meta.id]: e.target.value })}
                    />
                    <button
                      type="button"
                      className="btn-ghost key-toggle-btn"
                      aria-label={`Toggle ${meta.id} API key visibility`}
                      onClick={() =>
                        setShowKeys((prev) => ({ ...prev, [meta.id]: !prev[meta.id] }))
                      }
                    >
                      {showKeys[meta.id] ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                )}

                <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={busyProvider === meta.id}
                    onClick={() => verify(meta.id)}
                  >
                    <RefreshCw size={14} className={busyProvider === meta.id ? "icon-spin" : undefined} />
                    {busyProvider === meta.id
                      ? "Verifying..."
                      : enabled
                        ? `Refresh ${meta.id}`
                        : `Verify & Enable ${meta.id}`}
                  </button>
                  {enabled && (
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={async () => {
                        await onDisableProvider(meta.id, false);
                        const msg = `${meta.title} disabled (saved key kept).`;
                        setProviderFeedback((prev) => ({
                          ...prev,
                          [meta.id]: { kind: "success", text: msg },
                        }));
                        setStatus(msg);
                      }}
                    >
                      Disable
                    </button>
                  )}
                  {meta.needsKey && st?.configured && (
                    <button
                      type="button"
                      className="btn-ghost"
                      onClick={() =>
                        setConfirmRemoveKey((cur) => (cur === meta.id ? null : meta.id))
                      }
                    >
                      <Trash2 size={14} /> Remove Key
                    </button>
                  )}
                </div>

                {confirmRemoveKey === meta.id && (
                  <div className="inline-confirm-bar">
                    <span>Remove saved {meta.title} API key from local vault?</span>
                    <div style={{ display: "flex", gap: "0.35rem" }}>
                      <button
                        type="button"
                        className="btn-primary"
                        style={{ background: "var(--warning)", padding: "0.28rem 0.65rem", fontSize: "0.75rem" }}
                        onClick={async () => {
                          await onDisableProvider(meta.id, true);
                          setConfirmRemoveKey(null);
                          const msg = `Removed ${meta.title} API key.`;
                          setProviderFeedback((prev) => ({
                            ...prev,
                            [meta.id]: { kind: "success", text: msg },
                          }));
                          setStatus(msg);
                        }}
                      >
                        Confirm Remove
                      </button>
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{ padding: "0.28rem 0.65rem", fontSize: "0.75rem" }}
                        onClick={() => setConfirmRemoveKey(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {providerFeedback[meta.id] && (
                  <div
                    role={providerFeedback[meta.id]?.kind === "error" ? "alert" : "status"}
                    className={
                      providerFeedback[meta.id]?.kind === "error"
                        ? "inline-alert-error"
                        : "inline-alert-success"
                    }
                  >
                    {providerFeedback[meta.id]?.kind === "error" ? (
                      <AlertCircle size={14} style={{ flexShrink: 0, marginTop: 2 }} />
                    ) : (
                      <CheckCircle2 size={14} style={{ flexShrink: 0, marginTop: 2, color: "var(--accent)" }} />
                    )}
                    <span>{providerFeedback[meta.id]?.text}</span>
                  </div>
                )}

                {enabled && models.length > 0 && (
                  <div style={{ display: "grid", gap: "0.45rem" }}>
                    <label style={{ fontSize: "0.82rem", display: "grid", gap: "0.3rem" }}>
                      Default {meta.title} Model ({models.length} available)
                      <select
                        className="field-input"
                        aria-label={`Default ${meta.id} model`}
                        value={selectedModel}
                        onChange={(e) => selectModel(meta.id, e.target.value)}
                      >
                        {models.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem", maxHeight: 88, overflowY: "auto" }}>
                      {models.slice(0, 14).map((m) => (
                        <button
                          key={m}
                          type="button"
                          className={m === selectedModel ? "btn-primary" : "pill"}
                          style={{ padding: "0.18rem 0.55rem", fontSize: "0.74rem" }}
                          onClick={() => selectModel(meta.id, m)}
                        >
                          {m}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            );
          })}

          <section className="bento-card span-12">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "0.5rem" }}>
              <div>
                <h2 className="section-title" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <Globe size={15} /> Web Search (Optional Brave API)
                </h2>
                <p className="muted-copy" style={{ margin: "0.2rem 0 0", fontSize: "0.8rem" }}>
                  Free fallback (Open-Meteo weather + DuckDuckGo/Wikipedia) works with zero key. Add a Brave Search key for faster, cleaner results.
                </p>
              </div>
              <span className="pill">
                {braveConfigured ? `Configured (${braveStatusHint || "keychain"})` : "Zero-key fallback"}
              </span>
            </div>
            <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap", marginTop: "0.55rem" }}>
              <div className="key-input-wrap" style={{ flex: 1, minWidth: 220 }}>
                <input
                  type={showBraveKey ? "text" : "password"}
                  className="field-input"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={
                    braveConfigured
                      ? `Configured (${braveStatusHint || "saved"}) — enter new key to replace`
                      : "Enter Brave Search API key (optional)"
                  }
                  value={braveKeyInput}
                  onChange={(e) => setBraveKeyInput(e.target.value)}
                />
                <button
                  type="button"
                  className="btn-ghost key-toggle-btn"
                  aria-label="Toggle Brave Search API key visibility"
                  onClick={() => setShowBraveKey((prev) => !prev)}
                >
                  {showBraveKey ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
              <button
                type="button"
                className="btn-primary"
                disabled={!braveKeyInput.trim()}
                onClick={async () => {
                  try {
                    const updated = await api.saveApiKey("brave", braveKeyInput.trim());
                    const row = updated.find((k) => k.provider === "brave");
                    setBraveConfigured(Boolean(row?.configured));
                    setBraveStatusHint(row?.hint || null);
                    setBraveKeyInput("");
                    setStatus("Saved Brave Search API key securely in OS Keychain.");
                  } catch (err) {
                    setStatus(err instanceof Error ? err.message : String(err));
                  }
                }}
              >
                Save Search Key
              </button>
              {braveConfigured && (
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={async () => {
                    try {
                      await api.saveApiKey("brave", "");
                      setBraveConfigured(false);
                      setBraveStatusHint(null);
                      setStatus("Cleared Brave Search API key (using free web fallback).");
                    } catch (err) {
                      setStatus(err instanceof Error ? err.message : String(err));
                    }
                  }}
                >
                  Clear Key
                </button>
              )}
            </div>
          </section>

          <section className="bento-card span-12">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "0.5rem" }}>
              <div>
                <h2 className="section-title" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <Plug size={15} /> MCP Tool Servers (Schema-Pinned)
                </h2>
                <p className="muted-copy" style={{ margin: "0.2rem 0 0", fontSize: "0.8rem" }}>
                  Connect external MCP tools via local stdio or HTTPS. Tool schemas are SHA-256 pinned and mutating calls require your approval.
                </p>
              </div>
              <span className="pill">{mcpServers.length} configured</span>
            </div>

            {mcpServers.length > 0 && (
              <div style={{ display: "grid", gap: "0.45rem", marginTop: "0.6rem" }}>
                {mcpServers.map((srv) => (
                  <div
                    key={srv.id}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: "0.5rem",
                      flexWrap: "wrap",
                      padding: "0.5rem 0.65rem",
                      borderRadius: 10,
                      background: "var(--bg-card-muted)",
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <strong style={{ fontSize: "0.83rem" }}>{srv.name}</strong>{" "}
                      <span className="pill" style={{ fontSize: "0.7rem" }}>
                        {srv.transport} · {srv.tools.length} tools
                      </span>
                      {srv.schema_drifted && (
                        <span className="pill" style={{ color: "var(--warning)", marginLeft: 6, fontSize: "0.72rem" }}>
                          Schema changed
                        </span>
                      )}
                    </div>
                    <div style={{ display: "flex", gap: "0.35rem" }}>
                      {srv.schema_drifted && (
                        <button
                          type="button"
                          className="btn-primary"
                          style={{ padding: "0.25rem 0.6rem", fontSize: "0.75rem" }}
                          onClick={async () => {
                            const updated = await api.repinMcpServerSchema(srv.id);
                            setMcpServers(updated);
                            setStatus(`Re-pinned tool schema for ${srv.name}.`);
                          }}
                        >
                          Re-pin Schema
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{ padding: "0.25rem 0.6rem", fontSize: "0.75rem" }}
                        onClick={async () => {
                          try {
                            const updated = await api.refreshMcpServerTools(srv.id);
                            setMcpServers(updated);
                          } catch (err) {
                            setStatus(err instanceof Error ? err.message : String(err));
                          }
                        }}
                      >
                        Inspect
                      </button>
                      <button
                        type="button"
                        className="btn-ghost"
                        aria-label={`Remove ${srv.name}`}
                        onClick={async () => {
                          const updated = await api.deleteMcpServer(srv.id);
                          setMcpServers(updated);
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap", marginTop: "0.65rem", alignItems: "center" }}>
              <input
                className="field-input"
                style={{ minWidth: 140, flex: "1 1 140px" }}
                placeholder="Server name (e.g. GitHub)"
                value={mcpName}
                onChange={(e) => setMcpName(e.target.value)}
              />
              <select
                className="field-input"
                aria-label="MCP transport"
                style={{ width: 110 }}
                value={mcpTransport}
                onChange={(e) => setMcpTransport(e.target.value as "stdio" | "http")}
              >
                <option value="stdio">stdio</option>
                <option value="http">http</option>
              </select>
              {mcpTransport === "stdio" ? (
                <input
                  className="field-input"
                  style={{ minWidth: 210, flex: "2 1 210px" }}
                  placeholder="Command (e.g. npx -y @modelcontextprotocol/server-github)"
                  value={mcpCommandLine}
                  onChange={(e) => setMcpCommandLine(e.target.value)}
                />
              ) : (
                <input
                  className="field-input"
                  style={{ minWidth: 210, flex: "2 1 210px" }}
                  placeholder="https://mcp.example.com/mcp"
                  value={mcpUrl}
                  onChange={(e) => setMcpUrl(e.target.value)}
                />
              )}
              <button
                type="button"
                className="btn-secondary"
                disabled={mcpBusy || !mcpName.trim() || (mcpTransport === "stdio" ? !mcpCommandLine.trim() : !mcpUrl.trim())}
                onClick={async () => {
                  setMcpBusy(true);
                  setStatus(null);
                  const parts = mcpCommandLine.trim().split(/\s+/).filter(Boolean);
                  try {
                    const updated = await api.saveMcpServer({
                      name: mcpName.trim(),
                      transport: mcpTransport,
                      command: parts[0] ?? "",
                      args: parts.slice(1),
                      url: mcpUrl.trim(),
                      enabled: true,
                    });
                    setMcpServers(updated);
                    setMcpName("");
                    setMcpCommandLine("");
                    setMcpUrl("");
                    setStatus("MCP server connected & schema pinned.");
                  } catch (err) {
                    setStatus(err instanceof Error ? err.message : String(err));
                  } finally {
                    setMcpBusy(false);
                  }
                }}
              >
                Add MCP Server
              </button>
            </div>
          </section>
        </>
      )}

      {tab === "friends" && (
        <>
          <section className="bento-card span-12">
            <AvatarStudio
              activeFriendId={uiPrefs.default_avatar}
              customizations={uiPrefs.avatar_customizations}
              reducedMotion={uiPrefs.reduced_motion}
              onSelectFriend={(id) => onSaveUiPrefs({ ...uiPrefs, default_avatar: id })}
              onChangeCustomization={(id, next) =>
                onSaveUiPrefs({
                  ...uiPrefs,
                  avatar_customizations: {
                    ...uiPrefs.avatar_customizations,
                    [id]: next,
                  },
                })
              }
            />
          </section>

          <section className="bento-card span-12">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
              <h2 className="section-title" style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <Sprout size={16} /> Personality Markdown (`personas/{uiPrefs.default_avatar}.md`) & Growth
              </h2>
              {activeGrowth && (
                <span className="pill">
                  Lv.{activeGrowth.level} {activeGrowth.level_title} · {activeGrowth.xp} XP · {activeGrowth.tasks_completed} tasks
                </span>
              )}
            </div>
            <pre className="persona-md-preview">
              {activePersonaDoc?.markdown ?? `Open personas/${uiPrefs.default_avatar}.md in the project root to customize or inspect this friend's full persona.`}
            </pre>
          </section>
        </>
      )}

      {tab === "appearance" && (
        <>
          <section className="bento-card span-6">
            <h2 className="section-title" style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <Palette size={16} /> Theme, Layout & Profile
            </h2>

            <label style={{ fontSize: "0.85rem", display: "grid", gap: "0.3rem" }}>
              Display Name
              <input
                className="field-input"
                placeholder="Your name"
                value={uiPrefs.user_name}
                onChange={(e) => onSaveUiPrefs({ ...uiPrefs, user_name: e.target.value })}
              />
            </label>

            <div>
              <div className="studio-label">Workspace Window Menu</div>
              <div className="segmented-row" style={{ width: "100%" }}>
                <button
                  type="button"
                  className={`seg-btn ${uiPrefs.workspace_layout !== "split" ? "active" : ""}`}
                  style={{ flex: 1 }}
                  onClick={() => onSaveUiPrefs({ ...uiPrefs, workspace_layout: "tabs" })}
                >
                  Tabbed Menu (Default)
                </button>
                <button
                  type="button"
                  className={`seg-btn ${uiPrefs.workspace_layout === "split" ? "active" : ""}`}
                  style={{ flex: 1 }}
                  onClick={() => onSaveUiPrefs({ ...uiPrefs, workspace_layout: "split" })}
                >
                  Multi-Window Split Grid
                </button>
              </div>
            </div>

            <div style={{ display: "grid", gap: "0.45rem" }}>
              {allThemes.map((t) => {
                const active = uiPrefs.active_theme === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    className={active ? "btn-primary" : "btn-secondary"}
                    style={{ justifyContent: "space-between" }}
                    onClick={() => onSaveUiPrefs({ ...uiPrefs, active_theme: t.id })}
                  >
                    <span>
                      {t.name}{" "}
                      <span style={{ opacity: 0.65, fontSize: "0.76rem", fontWeight: 400 }}>
                        · {t.appearance === "dark" ? "Dark" : "Light"}
                      </span>
                    </span>
                    <span className="theme-swatch-row">
                      <span className="theme-swatch-dot" style={{ background: t.colors.bgCanvas }} />
                      <span className="theme-swatch-dot" style={{ background: t.colors.bgCard }} />
                      <span className="theme-swatch-dot" style={{ background: t.colors.accent }} />
                      <span className="theme-swatch-dot" style={{ background: t.colors.accentFeature }} />
                    </span>
                  </button>
                );
              })}
            </div>

            <div style={{ display: "flex", justifyContent: "flex-start" }}>
              <button type="button" className="btn-secondary" onClick={onReplayOnboarding}>
                <RotateCcw size={14} /> Replay Onboarding Guide
              </button>
            </div>
          </section>

          <section className="bento-card span-6">
            <h2 className="section-title" style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <Type size={16} /> Typography & Comfort
            </h2>

            <div style={{ display: "grid", gap: "0.4rem" }}>
              {FONT_PRESET_OPTIONS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={uiPrefs.font_preset === f.id ? "btn-primary" : "btn-secondary"}
                  style={{ justifyContent: "space-between" }}
                  onClick={() => onSaveUiPrefs({ ...uiPrefs, font_preset: f.id })}
                >
                  <span>{f.label}</span>
                  <span style={{ opacity: 0.78, fontSize: "0.76rem" }}>{f.sample}</span>
                </button>
              ))}
            </div>

            <div className="switch-list">
              <button
                type="button"
                role="switch"
                aria-checked={uiPrefs.density === "compact"}
                className="switch-row"
                onClick={() =>
                  onSaveUiPrefs({
                    ...uiPrefs,
                    density: uiPrefs.density === "spacious" ? "compact" : "spacious",
                  })
                }
              >
                <span>Compact Density</span>
                <span className={`ios-switch ${uiPrefs.density === "compact" ? "on" : ""}`} />
              </button>

              <button
                type="button"
                role="switch"
                aria-checked={uiPrefs.mode_reactive_accent}
                className="switch-row"
                onClick={() =>
                  onSaveUiPrefs({
                    ...uiPrefs,
                    mode_reactive_accent: !uiPrefs.mode_reactive_accent,
                  })
                }
              >
                <span>Mode-Reactive Accent</span>
                <span className={`ios-switch ${uiPrefs.mode_reactive_accent ? "on" : ""}`} />
              </button>

              <button
                type="button"
                role="switch"
                aria-checked={uiPrefs.reduced_motion}
                className="switch-row"
                onClick={() =>
                  onSaveUiPrefs({ ...uiPrefs, reduced_motion: !uiPrefs.reduced_motion })
                }
              >
                <span>Reduce Avatar & UI Motion</span>
                <span className={`ios-switch ${uiPrefs.reduced_motion ? "on" : ""}`} />
              </button>

              <button
                type="button"
                role="switch"
                aria-checked={uiPrefs.menu_bar_enabled ?? true}
                className="switch-row"
                onClick={() =>
                  onSaveUiPrefs({
                    ...uiPrefs,
                    menu_bar_enabled: !(uiPrefs.menu_bar_enabled ?? true),
                  })
                }
              >
                <span>Menu Bar Quick Access Icon</span>
                <span className={`ios-switch ${(uiPrefs.menu_bar_enabled ?? true) ? "on" : ""}`} />
              </button>

              <button
                type="button"
                role="switch"
                aria-checked={uiPrefs.quick_shortcut_enabled ?? true}
                className="switch-row"
                onClick={() =>
                  onSaveUiPrefs({
                    ...uiPrefs,
                    quick_shortcut_enabled: !(uiPrefs.quick_shortcut_enabled ?? true),
                  })
                }
              >
                <span>Global Quick Hotkey (Option+Space)</span>
                <span className={`ios-switch ${(uiPrefs.quick_shortcut_enabled ?? true) ? "on" : ""}`} />
              </button>

              <button
                type="button"
                role="switch"
                aria-checked={uiPrefs.autonomous_handoffs ?? true}
                className="switch-row"
                onClick={() =>
                  onSaveUiPrefs({
                    ...uiPrefs,
                    autonomous_handoffs: !(uiPrefs.autonomous_handoffs ?? true),
                  })
                }
              >
                <span>Autonomous Friend Handoffs</span>
                <span className={`ios-switch ${(uiPrefs.autonomous_handoffs ?? true) ? "on" : ""}`} />
              </button>

              <button
                type="button"
                role="switch"
                aria-checked={uiPrefs.allow_vault_writes ?? true}
                className="switch-row"
                onClick={() =>
                  onSaveUiPrefs({
                    ...uiPrefs,
                    allow_vault_writes: !(uiPrefs.allow_vault_writes ?? true),
                  })
                }
              >
                <span>Allow Local Vault Auto-Save</span>
                <span className={`ios-switch ${(uiPrefs.allow_vault_writes ?? true) ? "on" : ""}`} />
              </button>
            </div>

            <button
              type="button"
              className="btn-ghost"
              style={{ alignSelf: "flex-start", fontSize: "0.8rem" }}
              onClick={() => setAdvancedJsonOpen((v) => !v)}
            >
              {advancedJsonOpen ? "Hide Custom Theme JSON" : "Custom Theme JSON Import / Export"}
            </button>

            {advancedJsonOpen && (
              <div style={{ display: "grid", gap: "0.5rem" }}>
                <div style={{ display: "flex", gap: "0.5rem" }}>
                  <button type="button" className="btn-secondary" onClick={exportTheme}>
                    <Download size={14} /> Export Theme JSON
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={!themeJsonInput.trim()}
                    onClick={importTheme}
                  >
                    <Upload size={14} /> Import JSON
                  </button>
                </div>
                <textarea
                  className="field-input"
                  rows={5}
                  placeholder="Paste ThemeTokens JSON here to import..."
                  value={themeJsonInput}
                  onChange={(e) => setThemeJsonInput(e.target.value)}
                  style={{ fontFamily: "ui-monospace, SFMono-Regular, monospace", fontSize: "0.78rem" }}
                />
              </div>
            )}
          </section>
        </>
      )}

      {tab === "benchmarks" && (
        <section className="bento-card span-12">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
            <div>
              <h2 className="section-title" style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <Gauge size={16} /> Local Development Benchmarks
              </h2>
              <p className="muted-copy" style={{ margin: "0.2rem 0 0", fontSize: "0.82rem" }}>
                Measure Markdown chunking throughput, SQLite hybrid search latency (p50 / p95), and Auto-Router classification accuracy.
              </p>
            </div>
            <button
              type="button"
              className="btn-primary"
              disabled={benchBusy}
              onClick={async () => {
                setBenchBusy(true);
                setBenchError(null);
                try {
                  const rep = await onRunBenchmarks();
                  setBenchReport(rep);
                } catch (err) {
                  setBenchError(err instanceof Error ? err.message : String(err));
                } finally {
                  setBenchBusy(false);
                }
              }}
            >
              <Gauge size={15} /> {benchBusy ? "Running..." : "Run Benchmarks"}
            </button>
          </div>

          {benchError && (
            <div role="alert" className="pane-error" style={{ marginTop: "0.65rem" }}>
              {benchError}
            </div>
          )}

          {benchReport && (
            <div className="bench-grid">
              <div className="bench-stat">
                <div className="muted-copy" style={{ fontSize: "0.76rem" }}>Chunking Throughput</div>
                <div style={{ fontWeight: 750, fontSize: "1.25rem" }}>
                  {Math.round(benchReport.chunks_per_sec).toLocaleString()} chunks/s
                </div>
              </div>
              <div className="bench-stat">
                <div className="muted-copy" style={{ fontSize: "0.76rem" }}>Hybrid Search Latency</div>
                <div style={{ fontWeight: 750, fontSize: "1.25rem" }}>
                  p50 {benchReport.search_p50_ms.toFixed(2)} ms · p95 {benchReport.search_p95_ms.toFixed(2)} ms
                </div>
              </div>
              <div className="bench-stat">
                <div className="muted-copy" style={{ fontSize: "0.76rem" }}>Auto-Router Accuracy</div>
                <div style={{ fontWeight: 750, fontSize: "1.25rem" }}>
                  {benchReport.router_accuracy_pct.toFixed(0)}% ({benchReport.router_passed}/{benchReport.router_total})
                </div>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
};
