import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  Cpu,
  Download,
  Gauge,
  Globe,
  HardDriveDownload,
  Palette,
  Plug,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Sprout,
  Terminal,
  Trash2,
  Upload,
  Users,
  X,
} from "lucide-react";
import { api } from "../bridge";
import {
  BUILTIN_THEMES,
  FONT_PRESET_OPTIONS,
  resolveTheme,
  validateThemeJson,
} from "../themes/presets";
import {
  isNonMacDesktop,
  type AgentGrowth,
  BenchmarkReport,
  LocalRuntimeProgress,
  LocalRuntimeStatus,
  McpAppPreset,
  McpBenchmarkResult,
  McpServerConfig,
  PersonaDoc,
  ProviderAuthStatus,
  ProviderId,
  RoutingConfig,
  SemanticEmbeddingStatus,
  ThemeTokens,
  UiPrefs,
  VerifyProviderResult,
} from "../types";
import { AppIconPicker } from "./AppIconPicker";
import { AvatarStudio } from "./AvatarStudio";
import { CopyConfirmButton } from "./CopyConfirmButton";
import { FluidTabs } from "./FluidTabs";

export type SettingsTab = "ai" | "friends" | "appearance" | "benchmarks";

interface SettingsViewProps {
  routing: RoutingConfig;
  providerAuth: ProviderAuthStatus[];
  uiPrefs: UiPrefs;
  agentGrowth: AgentGrowth[];
  personaDocs: PersonaDoc[];
  initialTab?: SettingsTab;
  onSaveRouting: (next: RoutingConfig) => Promise<void>;
  onVerifyProvider: (provider: ProviderId, baseUrl?: string) => Promise<VerifyProviderResult>;
  onDisableProvider: (provider: ProviderId) => Promise<void>;
  onSaveUiPrefs: (next: UiPrefs) => Promise<void>;
  onReplayOnboarding: () => void;
  onRunBenchmarks: () => Promise<BenchmarkReport>;
}

const PROVIDER_META: Array<{
  id: ProviderId;
  title: string;
  subtitle: string;
  isSubscription: boolean;
}> = [
  {
    id: "ollama",
    title: "Local Ollama",
    subtitle: "Private on-device models running locally via Ollama",
    isSubscription: false,
  },
  {
    id: "gemini",
    title: "Google Gemini & Claude (agy)",
    subtitle: "Personal Google Free, AI Pro, or AI Ultra subscription",
    isSubscription: true,
  },
  {
    id: "openai",
    title: "OpenAI ChatGPT (codex)",
    subtitle: "ChatGPT Plus or Pro subscription via Codex CLI",
    isSubscription: true,
  },
  {
    id: "anthropic",
    title: "Anthropic Claude (claude)",
    subtitle: "Claude Pro or Max subscription via Claude CLI",
    isSubscription: true,
  },
];

export function splitCommandLine(input: string): string[] {
  const args: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  let escaping = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (escaping) {
      current += ch;
      escaping = false;
      continue;
    }
    if (ch === "\\" && quote !== "'") {
      escaping = true;
      continue;
    }
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        args.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (current.length > 0) {
    args.push(current);
  }
  return args;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  routing,
  providerAuth,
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
  const [liveAuth, setLiveAuth] = useState<ProviderAuthStatus[]>(providerAuth);
  const [confirmDisconnect, setConfirmDisconnect] = useState<string | null>(null);
  const [expandedCli, setExpandedCli] = useState<Record<string, boolean>>({});
  const [busyProvider, setBusyProvider] = useState<string | null>(null);
  const [providerFeedback, setProviderFeedback] = useState<
    Partial<Record<ProviderId, { kind: "success" | "error"; text: string }>>
  >({});
  const [personaOpen, setPersonaOpen] = useState(false);
  const [advancedJsonOpen, setAdvancedJsonOpen] = useState(false);
  const [themeJsonInput, setThemeJsonInput] = useState("");
  const [benchReport, setBenchReport] = useState<BenchmarkReport | null>(null);
  const [benchBusy, setBenchBusy] = useState(false);
  const [benchError, setBenchError] = useState<string | null>(null);
  const [localStatus, setLocalStatus] = useState<LocalRuntimeStatus | null>(null);
  const [selectedLocalModelId, setSelectedLocalModelId] = useState("qwen3-4b-q4");
  const [localProgress, setLocalProgress] = useState<LocalRuntimeProgress | null>(null);
  const [localBusy, setLocalBusy] = useState(false);
  const [semanticStatus, setSemanticStatus] = useState<SemanticEmbeddingStatus | null>(null);
  const [semanticBusy, setSemanticBusy] = useState(false);
  const [mcpServers, setMcpServers] = useState<McpServerConfig[]>([]);
  const [mcpPresets, setMcpPresets] = useState<McpAppPreset[]>([]);
  const [mcpBenchmarks, setMcpBenchmarks] = useState<Record<string, McpBenchmarkResult>>({});
  const [benchmarkingId, setBenchmarkingId] = useState<string | null>(null);
  const [mcpName, setMcpName] = useState("");
  const [mcpTransport, setMcpTransport] = useState<"stdio" | "http">("stdio");
  const [mcpCommandLine, setMcpCommandLine] = useState("");
  const [mcpUrl, setMcpUrl] = useState("");
  const [mcpToken, setMcpToken] = useState("");
  const [mcpBusy, setMcpBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    api.getLocalRuntimeStatus?.().then((st) => {
      setLocalStatus(st);
      setSelectedLocalModelId(st.recommended_model_id || "qwen3-4b-q4");
    }).catch(() => {});
    api.getSemanticEmbeddingStatus?.().then(setSemanticStatus).catch(() => {});
    api.listMcpServers?.().then(setMcpServers).catch(() => {});
    api.detectMcpAppPresets?.().then((rows) => {
      if (Array.isArray(rows)) setMcpPresets(rows);
    }).catch(() => {});
    api.checkSubscriptionProviders?.().then((rows) => {
      if (Array.isArray(rows)) setLiveAuth(rows);
    }).catch(() => {});
    let disposed = false;
    let unlisten: (() => void) | undefined;
    api.onLocalRuntimeProgress?.((ev) => {
      if (!disposed) setLocalProgress(ev);
    }).then((fn) => {
      if (disposed) {
        fn();
      } else {
        unlisten = fn;
      }
    }).catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!status) return;
    const timer = window.setTimeout(() => setStatus(null), 5000);
    return () => window.clearTimeout(timer);
  }, [status]);

  useEffect(() => {
    setLiveAuth(providerAuth);
  }, [providerAuth]);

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
    try {
      const baseUrl = prov === "ollama" ? draftRouting.ollama_url : undefined;
      const res =
        baseUrl !== undefined
          ? await onVerifyProvider(prov, baseUrl)
          : await onVerifyProvider(prov);
      setDraftRouting(res.routing);
      if (res.provider_auth) setLiveAuth(res.provider_auth);
      setConfirmDisconnect(null);
      const okMsg = `${prov} enabled · ${res.models.length} viable models ready.`;
      setProviderFeedback((prev) => ({ ...prev, [prov]: { kind: "success", text: okMsg } }));
      setStatus(okMsg);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      setProviderFeedback((prev) => ({ ...prev, [prov]: { kind: "error", text: errMsg } }));
      setStatus(errMsg);
    } finally {
      setBusyProvider(null);
    }
  };

  const openLoginTerminal = async (prov: ProviderId) => {
    setStatus(null);
    try {
      const msg = await api.launchSubscriptionLogin(prov);
      setProviderFeedback((prev) => ({ ...prev, [prov]: { kind: "success", text: msg } }));
      setStatus(msg);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      setProviderFeedback((prev) => ({ ...prev, [prov]: { kind: "error", text: errMsg } }));
      setStatus(errMsg);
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
    <div className="settings-shell">
      <header className="settings-header">
        <div className="settings-title-block">
          <h1 className="settings-title">Preferences</h1>
          <p className="settings-subtitle">
            Manage local &amp; subscription AI, companions, and interface comfort.
          </p>
        </div>
        <FluidTabs
          layoutId="settings-fluid-tab"
          ariaLabel="Settings sections"
          className="segmented-row fluid-tabs"
          tabClassName="seg-btn fluid-tab-btn"
          reducedMotion={uiPrefs.reduced_motion}
          activeId={tab}
          onChange={(nextId) => setTab(nextId as SettingsTab)}
          tabs={[
            { id: "ai", label: "AI & Models", icon: <Cpu size={14} /> },
            { id: "friends", label: "Friends & Avatars", icon: <Users size={15} strokeWidth={1.5} /> },
            { id: "appearance", label: "Appearance & General", icon: <Palette size={14} /> },
            { id: "benchmarks", label: "Dev & Benchmarks", icon: <Gauge size={14} /> },
          ]}
        />
      </header>

      {tab === "ai" && (
        <>
          <div className="settings-section-group">
            <div className="settings-group-label">Local &amp; Offline Capabilities</div>
            <div className="settings-pair-grid">
              <section className="settings-card span-6">
                <div className="provider-card-head">
                  <div className="settings-row-copy">
                    <h2 className="section-title" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <HardDriveDownload size={15} /> Built-in Local AI (Zero API Key)
                    </h2>
                    <p className="settings-row-desc">
                      Run Qwen3 offline inside SAKU.{" "}
                      {localStatus
                        ? `${localStatus.total_ram_gb} GB RAM detected.`
                        : "Auto-sizes model to system RAM."}
                    </p>
                  </div>
                  <span className="pill">
                    <span className={`status-dot ${localStatus?.running || localStatus?.binary_installed ? "connected" : ""}`} />
                    {localStatus?.running
                      ? `Running (${localStatus.running_model_id})`
                      : localStatus?.binary_installed
                        ? "Ready"
                        : "Not installed"}
                  </span>
                </div>

                <div className="provider-card-actions">
                  <select
                    className="field-input provider-model-select"
                    aria-label="Built-in local AI model"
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
                  <div className="settings-row-desc">
                    {localProgress.message} {localProgress.percent > 0 ? `(${localProgress.percent}%)` : ""}
                  </div>
                )}
              </section>

              <section className="settings-card span-6">
                <div className="provider-card-head">
                  <div className="settings-row-copy">
                    <h2 className="section-title" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <Sparkles size={15} /> Smart Semantic Search
                    </h2>
                    <p className="settings-row-desc">
                      Pure-Rust embeddings ({semanticStatus?.model_name ?? "minishlab/potion-base-8M"}) for offline concept &amp; synonym search.
                    </p>
                  </div>
                  <span className="pill">
                    <span className={`status-dot ${semanticStatus?.loaded ? "connected" : ""}`} />
                    {semanticStatus?.loaded
                      ? `${semanticStatus.semantic_chunks}/${semanticStatus.total_chunks} chunks`
                      : "Hash fallback"}
                  </span>
                </div>

                <div className="provider-card-actions">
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
              </section>
            </div>
          </div>

          <div className="settings-section-group">
            <div className="settings-group-label">Connected Providers (Zero API Keys)</div>
            <div className="settings-inset-group">
              {PROVIDER_META.map((meta) => {
                const st = liveAuth.find((k) => k.provider === meta.id);
                const enabled = draftRouting.enabled_providers.includes(meta.id);
                const models = draftRouting.provider_models[meta.id] ?? [];
                const selectedModel = draftRouting.selected_models[meta.id] ?? models[0] ?? "";
                const showCliStrip = meta.isSubscription && st && (!enabled || expandedCli[meta.id]);
                const badgeText = enabled
                  ? "Enabled"
                  : meta.isSubscription
                    ? st?.cli_installed
                      ? "CLI Ready"
                      : "Install CLI"
                    : "Not enabled";

                return (
                  <section key={meta.id} className="provider-card">
                    <div className="provider-card-head">
                      <div className="settings-row-copy">
                        <h2 className="section-title" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                          <Terminal size={14} /> {meta.title}
                        </h2>
                        <p className="settings-row-desc">{meta.subtitle}</p>
                      </div>
                      <span className="pill">
                        <span
                          className={`status-dot ${
                            enabled ? "connected" : st?.cli_installed ? "ready" : ""
                          }`}
                        />
                        {badgeText}
                      </span>
                    </div>

                    {meta.id === "ollama" && (
                      <div className="provider-card-actions">
                        <label className="settings-row-desc" htmlFor="ollama-url-input">
                          Endpoint
                        </label>
                        <input
                          id="ollama-url-input"
                          className="field-input provider-model-select"
                          value={draftRouting.ollama_url}
                          onChange={(e) =>
                            setDraftRouting({ ...draftRouting, ollama_url: e.target.value })
                          }
                        />
                      </div>
                    )}

                    {showCliStrip && (
                      <div className="provider-cli-strip">
                        <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
                          {st.status_label && (
                            <span className="settings-row-desc">{st.status_label}</span>
                          )}
                          <code className="md-inline-code" style={{ fontSize: "0.74rem" }}>
                            {st.cli_installed ? st.login_command : st.install_hint}
                          </code>
                        </div>
                        <CopyConfirmButton
                          value={st.cli_installed ? st.login_command : st.install_hint}
                          copyText="Copy Command"
                          copiedText="Copied"
                          ariaLabel={`Copy command for ${meta.id}`}
                        />
                      </div>
                    )}

                    <div className="provider-card-actions">
                      {enabled && models.length > 0 && (
                        <select
                          className="field-input provider-model-select"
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
                      )}
                      <button
                        type="button"
                        className={enabled ? "btn-secondary" : "btn-primary"}
                        disabled={busyProvider === meta.id}
                        onClick={() => verify(meta.id)}
                      >
                        <RefreshCw size={14} className={busyProvider === meta.id ? "icon-spin" : undefined} />
                        {busyProvider === meta.id
                          ? "Checking..."
                          : enabled
                            ? `Refresh ${meta.id}`
                            : meta.isSubscription
                              ? "Connect & Load Models"
                              : `Verify & Enable ${meta.id}`}
                      </button>
                      {meta.isSubscription && (
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={() => openLoginTerminal(meta.id)}
                        >
                          <Terminal size={14} /> Sign In via Terminal
                        </button>
                      )}
                      {meta.isSubscription && enabled && st && (
                        <button
                          type="button"
                          className="btn-ghost"
                          onClick={() =>
                            setExpandedCli((prev) => ({ ...prev, [meta.id]: !prev[meta.id] }))
                          }
                        >
                          {expandedCli[meta.id] ? "Hide CLI" : "CLI"}
                        </button>
                      )}
                      {enabled && (
                        <button
                          type="button"
                          className="btn-ghost"
                          onClick={() =>
                            setConfirmDisconnect((cur) => (cur === meta.id ? null : meta.id))
                          }
                        >
                          <Trash2 size={14} /> Disconnect
                        </button>
                      )}
                    </div>

                    {confirmDisconnect === meta.id && (
                      <div className="inline-confirm-bar">
                        <span>Disconnect {meta.title} from SAKU? (Your CLI login stays intact.)</span>
                        <div style={{ display: "flex", gap: "0.35rem" }}>
                          <button
                            type="button"
                            className="btn-primary"
                            style={{ background: "var(--warning)", padding: "0.28rem 0.65rem", fontSize: "0.75rem" }}
                            onClick={async () => {
                              try {
                                await onDisableProvider(meta.id);
                                setConfirmDisconnect(null);
                                const msg = `Disconnected ${meta.title}.`;
                                setProviderFeedback((prev) => ({
                                  ...prev,
                                  [meta.id]: { kind: "success", text: msg },
                                }));
                                setStatus(msg);
                              } catch (err) {
                                setStatus(err instanceof Error ? err.message : String(err));
                              }
                            }}
                          >
                            Confirm Disconnect
                          </button>
                          <button
                            type="button"
                            className="btn-secondary"
                            style={{ padding: "0.28rem 0.65rem", fontSize: "0.75rem" }}
                            onClick={() => setConfirmDisconnect(null)}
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
                  </section>
                );
              })}
            </div>
          </div>

          <div className="settings-section-group">
            <div className="settings-group-label">Web &amp; External Tools</div>
            <div className="settings-inset-group">
              <div className="settings-row">
                <div className="settings-row-copy">
                  <h2 className="section-title" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <Globe size={15} /> Web Search (Zero Key)
                  </h2>
                  <p className="settings-row-desc">
                    Live weather (Open-Meteo), web search (DuckDuckGo), and Wikipedia work automatically without API keys.
                  </p>
                </div>
                <span className="pill">
                  <span className="status-dot connected" /> Active · Zero key
                </span>
              </div>

              <div className="settings-row">
                <div className="settings-row-copy">
                  <h2 className="section-title" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <Plug size={15} /> MCP Tool Servers (Schema-Pinned)
                  </h2>
                  <p className="settings-row-desc">
                    Local stdio or HTTPS MCP tools. Schemas are SHA-256 pinned; mutating calls require approval.
                  </p>
                </div>
                <span className="pill">{mcpServers.length} configured</span>
              </div>

              {mcpServers.map((srv) => {
                const bench = mcpBenchmarks[srv.id];
                return (
                <div key={srv.id} className="mcp-server-row" style={{ flexWrap: "wrap", rowGap: 6 }}>
                  <div style={{ minWidth: 0 }}>
                    <strong style={{ fontSize: "0.84rem" }}>{srv.name}</strong>{" "}
                    <span className="pill" style={{ fontSize: "0.7rem" }}>
                      {srv.transport} · {srv.tools.length} tools
                    </span>
                    {srv.schema_drifted && (
                      <span className="pill" style={{ color: "var(--warning)", marginLeft: 6, fontSize: "0.72rem" }}>
                        Schema changed
                      </span>
                    )}
                    {bench && (
                      <span
                        className="pill"
                        style={{
                          marginLeft: 6,
                          fontSize: "0.7rem",
                          color: bench.connected ? "var(--text-secondary)" : "var(--warning)",
                        }}
                      >
                        {bench.connected
                          ? `init+list ${bench.init_and_list_ms.toFixed(1)} ms${
                              bench.single_session_p50_ms != null
                                ? ` · p50 ${bench.single_session_p50_ms.toFixed(1)} ms`
                                : ""
                            }`
                          : bench.error || "Offline"}
                      </span>
                    )}
                  </div>
                  <div className="vault-toolbar-inline">
                    {srv.schema_drifted && (
                      <button
                        type="button"
                        className="btn-primary"
                        style={{ padding: "0.28rem 0.65rem", fontSize: "0.75rem" }}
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
                      style={{ padding: "0.28rem 0.65rem", fontSize: "0.75rem" }}
                      disabled={benchmarkingId === srv.id}
                      onClick={async () => {
                        setBenchmarkingId(srv.id);
                        try {
                          const res = await api.benchmarkMcpServer(srv.id);
                          setMcpBenchmarks((prev) => ({ ...prev, [srv.id]: res }));
                        } catch (err) {
                          setStatus(err instanceof Error ? err.message : String(err));
                        } finally {
                          setBenchmarkingId(null);
                        }
                      }}
                    >
                      {benchmarkingId === srv.id ? "Testing..." : "Benchmark"}
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ padding: "0.28rem 0.65rem", fontSize: "0.75rem" }}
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
                );
              })}

              {mcpPresets.length > 0 && (
                <div
                  className="settings-row"
                  style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}
                >
                  <div className="settings-row-desc" style={{ fontSize: "0.75rem" }}>
                    Detected App MCPs
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                    {mcpPresets.map((preset) => (
                      <div
                        key={preset.id}
                        className="pill"
                        style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "4px 8px" }}
                        title={`${preset.description} (${preset.runtime_hint})`}
                      >
                        <span style={{ fontSize: "0.74rem" }}>{preset.label}</span>
                        <button
                          type="button"
                          className="btn-secondary"
                          aria-label={`Connect ${preset.label}`}
                          style={{ padding: "0.15rem 0.5rem", fontSize: "0.7rem" }}
                          disabled={mcpBusy || !preset.runtime_ready}
                          onClick={async () => {
                            setMcpBusy(true);
                            setStatus(null);
                            try {
                              const updated = await api.saveMcpServer({
                                name: preset.label,
                                transport: preset.transport,
                                command: preset.command,
                                args: preset.args,
                                url: preset.url,
                                enabled: true,
                              });
                              setMcpServers(updated);
                              setStatus(`${preset.label} connected & schema pinned.`);
                            } catch (err) {
                              setStatus(err instanceof Error ? err.message : String(err));
                            } finally {
                              setMcpBusy(false);
                            }
                          }}
                        >
                          Connect
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="mcp-add-bar">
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
                  style={{ width: 100 }}
                  value={mcpTransport}
                  onChange={(e) => setMcpTransport(e.target.value as "stdio" | "http")}
                >
                  <option value="stdio">stdio</option>
                  <option value="http">http</option>
                </select>
                {mcpTransport === "stdio" ? (
                  <input
                    className="field-input"
                    style={{ minWidth: 200, flex: "2 1 200px" }}
                    placeholder="Command (e.g. npx -y @modelcontextprotocol/server-github)"
                    value={mcpCommandLine}
                    onChange={(e) => setMcpCommandLine(e.target.value)}
                  />
                ) : (
                  <>
                    <input
                      className="field-input"
                      style={{ minWidth: 200, flex: "2 1 200px" }}
                      placeholder="https://mcp.example.com/mcp"
                      value={mcpUrl}
                      onChange={(e) => setMcpUrl(e.target.value)}
                    />
                    <input
                      className="field-input"
                      type="password"
                      style={{ minWidth: 150, flex: "1 1 150px" }}
                      placeholder="Bearer token (optional)"
                      value={mcpToken}
                      onChange={(e) => setMcpToken(e.target.value)}
                    />
                  </>
                )}
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={mcpBusy || !mcpName.trim() || (mcpTransport === "stdio" ? !mcpCommandLine.trim() : !mcpUrl.trim())}
                  onClick={async () => {
                    setMcpBusy(true);
                    setStatus(null);
                    const parts = splitCommandLine(mcpCommandLine.trim());
                    try {
                      const updated = await api.saveMcpServer({
                        name: mcpName.trim(),
                        transport: mcpTransport,
                        command: parts[0] ?? "",
                        args: parts.slice(1),
                        url: mcpUrl.trim(),
                        auth_token: mcpTransport === "http" && mcpToken.trim() ? mcpToken.trim() : undefined,
                        enabled: true,
                      });
                      setMcpServers(updated);
                      setMcpName("");
                      setMcpCommandLine("");
                      setMcpUrl("");
                      setMcpToken("");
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
            </div>
          </div>
        </>
      )}

      {tab === "friends" && (
        <>
          <section className="settings-avatar-wrap">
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

          <div className="settings-section-group">
            <div className="settings-group-label">Companion Growth &amp; Voice Constitution</div>
            <div className="settings-inset-group">
              <div className="settings-row">
                <div className="settings-row-copy">
                  <span className="settings-row-title">
                    <Sprout size={15} /> {uiPrefs.default_avatar} · personas/{uiPrefs.default_avatar}.md
                  </span>
                  <span className="settings-row-desc">
                    Immutable Voice Constitution defining tone, structure, and guardrails.
                  </span>
                </div>
                <div className="settings-row-control">
                  {activeGrowth && (
                    <span className="pill">
                      Lv.{activeGrowth.level} {activeGrowth.level_title} · {activeGrowth.xp} XP · {activeGrowth.tasks_completed} tasks
                    </span>
                  )}
                  <button
                    type="button"
                    className="btn-secondary"
                    aria-expanded={personaOpen}
                    onClick={() => setPersonaOpen((v) => !v)}
                  >
                    {personaOpen ? "Hide" : "Inspect"}
                    <ChevronDown
                      size={14}
                      style={{
                        transform: personaOpen ? "rotate(180deg)" : "rotate(0deg)",
                        transition: "transform 160ms var(--ease-out)",
                      }}
                    />
                  </button>
                </div>
              </div>

              {personaOpen && (
                <div className="settings-disclosure-body">
                  <pre className="persona-md-preview" style={{ margin: 0 }}>
                    {activePersonaDoc?.markdown ??
                      `Open personas/${uiPrefs.default_avatar}.md in the project root to customize or inspect this friend's full persona.`}
                  </pre>
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {tab === "appearance" && (
        <>
          <div className="settings-section-group">
            <div className="settings-group-label">Profile</div>
            <div className="settings-inset-group">
              <div className="settings-row">
                <div className="settings-row-copy">
                  <label className="settings-row-title" htmlFor="settings-display-name">
                    Display Name
                  </label>
                  <span id="settings-display-name-desc" className="settings-row-desc">
                    Used by companions in greetings and notes.
                  </span>
                </div>
                <div className="settings-row-control settings-row-input">
                  <input
                    id="settings-display-name"
                    aria-describedby="settings-display-name-desc"
                    className="field-input"
                    placeholder="Your name"
                    value={uiPrefs.user_name}
                    onChange={(e) => onSaveUiPrefs({ ...uiPrefs, user_name: e.target.value })}
                  />
                </div>
              </div>

              <div className="settings-row">
                <div className="settings-row-copy">
                  <label className="settings-row-title" htmlFor="settings-location">
                    Location
                  </label>
                  <span id="settings-location-desc" className="settings-row-desc">
                    Overrides system timezone for weather &amp; local context.
                  </span>
                </div>
                <div className="settings-row-control settings-row-input">
                  <input
                    id="settings-location"
                    aria-describedby="settings-location-desc"
                    className="field-input"
                    placeholder="Auto (from system timezone)"
                    value={uiPrefs.user_profile?.location ?? ""}
                    onChange={(e) =>
                      onSaveUiPrefs({
                        ...uiPrefs,
                        user_profile: {
                          ...(uiPrefs.user_profile ?? {}),
                          location: e.target.value,
                        },
                      })
                    }
                  />
                </div>
              </div>

              <div className="settings-row">
                <div className="settings-row-copy">
                  <span className="settings-row-title">Onboarding Guide</span>
                  <span className="settings-row-desc">Revisit the quick setup tour anytime.</span>
                </div>
                <button type="button" className="btn-secondary" onClick={onReplayOnboarding}>
                  <RotateCcw size={14} /> Replay Onboarding Guide
                </button>
              </div>
            </div>
          </div>

          <div className="settings-section-group">
            <div className="settings-group-label">App Icon</div>
            <div className="settings-inset-group" style={{ padding: "0.85rem" }}>
              <AppIconPicker
                value={uiPrefs.app_icon ?? "default"}
                onChange={(nextIcon) => {
                  void onSaveUiPrefs({ ...uiPrefs, app_icon: nextIcon });
                  api.setAppIcon?.(nextIcon).catch(() => {});
                }}
              />
            </div>
          </div>

          <div className="settings-section-group">
            <div className="settings-group-label">Appearance &amp; Typography</div>
            <div className="settings-inset-group">
              <div className="theme-swatch-grid">
                {allThemes.map((t) => {
                  const active = uiPrefs.active_theme === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      className={`theme-tile ${active ? "active" : ""}`}
                      onClick={() => onSaveUiPrefs({ ...uiPrefs, active_theme: t.id })}
                    >
                      <div className="theme-tile-preview" style={{ background: t.colors.bgCanvas }}>
                        <div className="theme-tile-card" style={{ background: t.colors.bgCard }}>
                          <span className="theme-tile-dot" style={{ background: t.colors.accent }} />
                          <span className="theme-tile-dot" style={{ background: t.colors.accentFeature }} />
                        </div>
                      </div>
                      <div className="theme-tile-meta">
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                          {active && <Check size={12} style={{ color: "var(--accent)" }} />}
                          {t.name}
                        </span>
                        <span className="theme-tile-mode">
                          {t.appearance === "dark" ? "Dark" : "Light"}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="settings-inset-divider font-specimen-grid">
                {FONT_PRESET_OPTIONS.map((f) => {
                  const active = uiPrefs.font_preset === f.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      className={`font-specimen-tile ${active ? "active" : ""}`}
                      onClick={() => onSaveUiPrefs({ ...uiPrefs, font_preset: f.id })}
                    >
                      <span className="font-specimen-sample">{f.sample}</span>
                      <span className="font-specimen-label">{f.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="settings-row">
                <div className="settings-row-copy">
                  <span className="settings-row-title">Custom Theme JSON</span>
                  <span className="settings-row-desc">Import or export a ThemeTokens palette.</span>
                </div>
                <button
                  type="button"
                  className="btn-ghost"
                  aria-expanded={advancedJsonOpen}
                  onClick={() => setAdvancedJsonOpen((v) => !v)}
                >
                  {advancedJsonOpen ? "Hide Custom Theme JSON" : "Custom Theme JSON Import / Export"}
                </button>
              </div>

              {advancedJsonOpen && (
                <div className="settings-disclosure-body" style={{ display: "grid", gap: "0.55rem" }}>
                  <div className="vault-toolbar-inline">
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
                    style={{ fontFamily: "var(--font-mono)", fontSize: "0.78rem" }}
                  />
                </div>
              )}
            </div>
          </div>

          <div className="settings-section-group">
            <div className="settings-group-label">Workspace &amp; Quick Access</div>
            <div className="settings-inset-group">
              <div className="settings-row">
                <div className="settings-row-copy">
                  <span className="settings-row-title">Workspace Window Menu</span>
                  <span className="settings-row-desc">Switch between tabbed chats or side-by-side split panes.</span>
                </div>
                <div className="segmented-row">
                  <button
                    type="button"
                    className={`seg-btn ${uiPrefs.workspace_layout !== "split" ? "active" : ""}`}
                    onClick={() => onSaveUiPrefs({ ...uiPrefs, workspace_layout: "tabs" })}
                  >
                    Tabbed Menu (Default)
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${uiPrefs.workspace_layout === "split" ? "active" : ""}`}
                    onClick={() => onSaveUiPrefs({ ...uiPrefs, workspace_layout: "split" })}
                  >
                    Multi-Window Split Grid
                  </button>
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={uiPrefs.density === "compact"}
                className="settings-switch-row"
                onClick={() =>
                  onSaveUiPrefs({
                    ...uiPrefs,
                    density: uiPrefs.density === "spacious" ? "compact" : "spacious",
                  })
                }
              >
                <span className="settings-switch-copy">
                  <span>Compact Density</span>
                  <span className="settings-switch-sub">Tighter spacing across cards and chat streams.</span>
                </span>
                <span className={`ios-switch ${uiPrefs.density === "compact" ? "on" : ""}`} />
              </button>

              <button
                type="button"
                role="switch"
                aria-checked={uiPrefs.mode_reactive_accent}
                className="settings-switch-row"
                onClick={() =>
                  onSaveUiPrefs({
                    ...uiPrefs,
                    mode_reactive_accent: !uiPrefs.mode_reactive_accent,
                  })
                }
              >
                <span className="settings-switch-copy">
                  <span>Mode-Reactive Accent</span>
                  <span className="settings-switch-sub">Shift accent color subtly with /brief, /think, and /deep.</span>
                </span>
                <span className={`ios-switch ${uiPrefs.mode_reactive_accent ? "on" : ""}`} />
              </button>

              <button
                type="button"
                role="switch"
                aria-checked={uiPrefs.reduced_motion}
                className="settings-switch-row"
                onClick={() =>
                  onSaveUiPrefs({ ...uiPrefs, reduced_motion: !uiPrefs.reduced_motion })
                }
              >
                <span className="settings-switch-copy">
                  <span>Reduce Avatar &amp; UI Motion</span>
                  <span className="settings-switch-sub">Replace hops and springs with calm cross-fades.</span>
                </span>
                <span className={`ios-switch ${uiPrefs.reduced_motion ? "on" : ""}`} />
              </button>

              <button
                type="button"
                role="switch"
                aria-checked={uiPrefs.menu_bar_enabled ?? true}
                className="settings-switch-row"
                onClick={() =>
                  onSaveUiPrefs({
                    ...uiPrefs,
                    menu_bar_enabled: !(uiPrefs.menu_bar_enabled ?? true),
                  })
                }
              >
                <span className="settings-switch-copy">
                  <span>{isNonMacDesktop() ? "System Tray Quick Access Icon" : "Menu Bar Quick Access Icon"}</span>
                  <span className="settings-switch-sub">
                    {isNonMacDesktop()
                      ? "Pin Quick SAKU to the system tray."
                      : "Pin Quick SAKU to the macOS menu bar."}
                  </span>
                </span>
                <span className={`ios-switch ${(uiPrefs.menu_bar_enabled ?? true) ? "on" : ""}`} />
              </button>

              <button
                type="button"
                role="switch"
                aria-checked={uiPrefs.quick_shortcut_enabled ?? true}
                className="settings-switch-row"
                onClick={() =>
                  onSaveUiPrefs({
                    ...uiPrefs,
                    quick_shortcut_enabled: !(uiPrefs.quick_shortcut_enabled ?? true),
                  })
                }
              >
                <span className="settings-switch-copy">
                  <span>Global Quick Hotkey ({isNonMacDesktop() ? "Alt+Space" : "Option+Space"})</span>
                  <span className="settings-switch-sub">Summon Quick SAKU over any app.</span>
                </span>
                <span className={`ios-switch ${(uiPrefs.quick_shortcut_enabled ?? true) ? "on" : ""}`} />
              </button>
            </div>
          </div>

          <div className="settings-section-group">
            <div className="settings-group-label">Agent Autonomy</div>
            <div className="settings-inset-group">
              <button
                type="button"
                role="switch"
                aria-checked={uiPrefs.autonomous_handoffs ?? true}
                className="settings-switch-row"
                onClick={() =>
                  onSaveUiPrefs({
                    ...uiPrefs,
                    autonomous_handoffs: !(uiPrefs.autonomous_handoffs ?? true),
                  })
                }
              >
                <span className="settings-switch-copy">
                  <span>Autonomous Friend Handoffs</span>
                  <span className="settings-switch-sub">Allow companions to tag teammates automatically on multi-skill tasks.</span>
                </span>
                <span className={`ios-switch ${(uiPrefs.autonomous_handoffs ?? true) ? "on" : ""}`} />
              </button>

              <button
                type="button"
                role="switch"
                aria-checked={uiPrefs.allow_vault_writes ?? true}
                className="settings-switch-row"
                onClick={() =>
                  onSaveUiPrefs({
                    ...uiPrefs,
                    allow_vault_writes: !(uiPrefs.allow_vault_writes ?? true),
                  })
                }
              >
                <span className="settings-switch-copy">
                  <span>Allow Local Vault Auto-Save</span>
                  <span className="settings-switch-sub">Save requested drafts into your context vault folders.</span>
                </span>
                <span className={`ios-switch ${(uiPrefs.allow_vault_writes ?? true) ? "on" : ""}`} />
              </button>
            </div>
          </div>
        </>
      )}

      {tab === "benchmarks" && (
        <div className="settings-section-group">
          <div className="settings-group-label">Diagnostics</div>
          <div className="settings-inset-group">
            <div className="settings-row">
              <div className="settings-row-copy">
                <h2 className="section-title" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <Gauge size={16} /> Local Development Benchmarks
                </h2>
                <p className="settings-row-desc">
                  Measure Markdown chunking throughput, SQLite hybrid search latency (p50 / p95), and Auto-Router accuracy.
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
              <div className="settings-disclosure-body">
                <div role="alert" className="pane-error">
                  {benchError}
                </div>
              </div>
            )}

            {benchReport && (
              <div className="settings-bench-grid">
                <div className="settings-bench-cell">
                  <span className="settings-row-desc">Chunking Throughput</span>
                  <span className="settings-metric-value">
                    {Math.round(benchReport.chunks_per_sec).toLocaleString()} chunks/s
                  </span>
                </div>
                <div className="settings-bench-cell">
                  <span className="settings-row-desc">Hybrid Search Latency</span>
                  <span className="settings-metric-value">
                    p50 {benchReport.search_p50_ms.toFixed(2)} ms · p95 {benchReport.search_p95_ms.toFixed(2)} ms
                  </span>
                </div>
                <div className="settings-bench-cell">
                  <span className="settings-row-desc">Auto-Router Accuracy</span>
                  <span className="settings-metric-value">
                    {benchReport.router_accuracy_pct.toFixed(0)}% ({benchReport.router_passed}/{benchReport.router_total})
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {status && (
        <div className="settings-toast" role="status" aria-live="polite">
          <CheckCircle2 size={15} style={{ color: "var(--accent)", flexShrink: 0 }} />
          <span>{status}</span>
          <button
            type="button"
            className="btn-ghost settings-toast-close"
            aria-label="Dismiss status"
            onClick={() => setStatus(null)}
          >
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  );
};
