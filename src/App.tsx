import React, { useEffect, useRef, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import { MotionConfig, motion } from "motion/react";
import {
  FolderKanban,
  Home,
  Lock,
  MessageSquare,
  Moon,
  PanelBottomClose,
  PanelBottomOpen,
  Plus,
  Search,
  Settings,
  Sun,
} from "lucide-react";
import { api } from "./bridge";
import {
  FRIENDS_CATALOG,
  applyFriendToBehavior,
  getFriendProfile,
  normalizeAvatarId,
} from "./avatars/friends";
import { CharacterAvatar } from "./components/CharacterAvatar";
import { FluidTabs } from "./components/FluidTabs";
import { HomeBentoView } from "./components/HomeBentoView";
import { OnboardingModal } from "./components/OnboardingModal";
import { SakuLogoMark } from "./components/SakuLogoMark";
import { SettingsView, type SettingsTab } from "./components/SettingsView";
import { SourcesView } from "./components/SourcesView";
import { VaultExplorerView } from "./components/VaultExplorerView";
import { WorkspaceView, type AgentPaneState } from "./components/WorkspaceView";
import { applyThemeCssVars, resolveTheme } from "./themes/presets";
import {
  DEFAULT_AVATAR_CUSTOMIZATIONS,
  DEFAULT_UI_PREFS,
  type AgentGrowth,
  type AgentLearningState,
  type AppView,
  type AvatarId,
  type BehaviorConfig,
  type ChatMessage,
  type Citation,
  type ContextScope,
  type ConversationSummary,
  type DetectedAppSource,
  type DocumentSummary,
  type EmailAccountInput,
  type EmailAccountSummary,
  type IndexStats,
  type PendingToolApproval,
  type PersonaDoc,
  type ProviderAuthStatus,
  type ProviderId,
  type RoutingConfig,
  type SharedNote,
  type StreamEventPayload,
  type UiPrefs,
} from "./types";

const DEFAULT_BEHAVIOR: BehaviorConfig = {
  mode: "think",
  directness: 45,
  proactivity: 55,
  recency_bias: 55,
  rigor: 60,
  model_tier: "reasoning",
  temperature_override: null,
  max_tokens_override: null,
  reasoning_effort: "medium",
  avatar_id: "saku",
  personality_prompt: "",
};

const DEFAULT_ROUTING: RoutingConfig = {
  default_provider: "local",
  default_model: "qwen3-4b-q4",
  ollama_url: "http://127.0.0.1:11434",
  fast_model: "qwen3-4b-q4",
  reasoning_model: "qwen3-4b-q4",
  heavy_model: "qwen3-4b-q4",
  enabled_providers: [],
  provider_models: {},
  selected_models: {},
};

function createPane(
  avatarId: AvatarId,
  baseBehavior: BehaviorConfig,
  routing: RoutingConfig,
  isAuto = false,
  autonomousHandoffs = true,
): AgentPaneState {
  const provider = routing.default_provider;
  const model =
    routing.selected_models[provider] ||
    routing.provider_models[provider]?.[0] ||
    routing.default_model ||
    "";
  return {
    paneId: isAuto ? "auto" : crypto.randomUUID(),
    conversationId: isAuto ? "auto-conv" : crypto.randomUUID(),
    avatarId,
    providerOverride: provider,
    modelOverride: model,
    behavior: applyFriendToBehavior(baseBehavior, avatarId),
    messages: [],
    streamingText: "",
    streamingCitations: [],
    streamingCollabTurns: [],
    activeCollabTags: [],
    assignedAgentId: null,
    assignedReason: null,
    avatarState: "idle",
    sending: false,
    errorMsg: null,
    isAuto,
    autonomousHandoffs,
    verifyPass: false,
    verifying: false,
    webMode: "auto",
    searchingWeb: false,
  };
}

export const App: React.FC = () => {
  const [view, setView] = useState<AppView>("home");
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("ai");
  const [bootLoaded, setBootLoaded] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [pendingApprovals, setPendingApprovals] = useState<PendingToolApproval[]>([]);
  const [approvalBusy, setApprovalBusy] = useState(false);

  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [syncing, setSyncing] = useState(false);

  const [stats, setStats] = useState<IndexStats>({
    doc_count: 0,
    chunk_count: 0,
    watched_folders: [],
    embedding_backend: "local-hash",
  });
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [blocklist, setBlocklist] = useState<string[]>([]);
  const [behavior, setBehavior] = useState<BehaviorConfig>(DEFAULT_BEHAVIOR);
  const [routing, setRouting] = useState<RoutingConfig>(DEFAULT_ROUTING);
  const [providerAuth, setProviderAuth] = useState<ProviderAuthStatus[]>([]);
  const [uiPrefs, setUiPrefs] = useState<UiPrefs>(DEFAULT_UI_PREFS);
  const [agentGrowth, setAgentGrowth] = useState<AgentGrowth[]>([]);
  const [learningStates, setLearningStates] = useState<
    Partial<Record<AvatarId, AgentLearningState>>
  >({});
  const [personaDocs, setPersonaDocs] = useState<PersonaDoc[]>([]);
  const [detectedSources, setDetectedSources] = useState<DetectedAppSource[]>([]);
  const [emailAccounts, setEmailAccounts] = useState<EmailAccountSummary[]>([]);
  const [vaultPath, setVaultPath] = useState("");
  const [vaultInitialCreate, setVaultInitialCreate] = useState(false);

  const [panes, setPanes] = useState<AgentPaneState[]>(() => [
    createPane("saku", DEFAULT_BEHAVIOR, DEFAULT_ROUTING),
  ]);
  const [autoPane, setAutoPane] = useState<AgentPaneState>(() =>
    createPane("saku", DEFAULT_BEHAVIOR, DEFAULT_ROUTING, true),
  );
  const [activeTabId, setActiveTabId] = useState<string>(() => "first");

  const [selectedDocIds, setSelectedDocIds] = useState<number[]>([]);
  const [selectedFolders, setSelectedFolders] = useState<string[]>([]);
  const [sharedNotes, setSharedNotes] = useState<SharedNote[]>([]);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<Citation[]>([]);

  const panesRef = useRef(panes);
  panesRef.current = panes;
  const autoPaneRef = useRef(autoPane);
  autoPaneRef.current = autoPane;
  const routingRef = useRef(routing);
  routingRef.current = routing;
  const viewScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (typeof viewScrollRef.current?.scrollTo === "function") {
      viewScrollRef.current.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
    }
  }, [view]);

  const syncPaneRouting = (
    list: AgentPaneState[],
    next: RoutingConfig,
    switchedProvider?: ProviderId,
    switchedModel?: string,
  ): AgentPaneState[] =>
    list.map((p, idx) => {
      let providerOverride = p.providerOverride;
      let modelOverride = p.modelOverride;

      if (switchedProvider && switchedModel) {
        const singlePane = list.length === 1 && idx === 0;
        const sameProvider = providerOverride === switchedProvider;
        const invalidProvider =
          !providerOverride ||
          (next.enabled_providers.length > 0 &&
            !next.enabled_providers.includes(providerOverride));
        if (singlePane || sameProvider || invalidProvider) {
          providerOverride = switchedProvider;
          modelOverride = switchedModel;
        }
      }

      const effProv = (providerOverride || next.default_provider) as ProviderId;
      const validModels = next.provider_models[effProv] ?? [];
      const providerEnabled =
        next.enabled_providers.length === 0 || next.enabled_providers.includes(effProv);

      if (!providerEnabled && next.enabled_providers.length > 0) {
        const fallbackProv = next.default_provider;
        const fallbackList = next.provider_models[fallbackProv] ?? [];
        return {
          ...p,
          providerOverride: fallbackProv,
          modelOverride:
            next.selected_models[fallbackProv] || fallbackList[0] || next.default_model,
        };
      }

      if (validModels.length > 0 && (!modelOverride || !validModels.includes(modelOverride))) {
        return {
          ...p,
          providerOverride: effProv,
          modelOverride: next.selected_models[effProv] || validModels[0],
        };
      }

      return { ...p, providerOverride, modelOverride };
    });

  const applyRoutingUpdate = (
    next: RoutingConfig,
    switchedProvider?: ProviderId,
    switchedModel?: string,
  ) => {
    routingRef.current = next;
    setRouting(next);
    const updatedPanes = syncPaneRouting(
      panesRef.current,
      next,
      switchedProvider,
      switchedModel,
    );
    panesRef.current = updatedPanes;
    setPanes(updatedPanes);

    const updatedAuto = syncPaneRouting(
      [autoPaneRef.current],
      next,
      switchedProvider,
      switchedModel,
    )[0];
    autoPaneRef.current = updatedAuto;
    setAutoPane(updatedAuto);
  };

  useEffect(() => {
    api
      .getBootstrap()
      .then((boot) => {
        const rawPrefs = (boot.ui_prefs ?? {}) as Partial<UiPrefs> & {
          avatar_customizations?: Record<string, UiPrefs["avatar_customizations"]["saku"]>;
        };
        const rawCustom = (rawPrefs.avatar_customizations ?? {}) as Record<
          string,
          UiPrefs["avatar_customizations"]["saku"]
        >;
        const migratedRen = rawCustom.ren ?? rawCustom.leo;
        const mergedPrefs: UiPrefs = {
          ...DEFAULT_UI_PREFS,
          ...rawPrefs,
          default_avatar: normalizeAvatarId(rawPrefs.default_avatar),
          workspace_layout: rawPrefs.workspace_layout ?? "tabs",
          avatar_customizations: {
            ...DEFAULT_AVATAR_CUSTOMIZATIONS,
            ...rawCustom,
            ...(migratedRen ? { ren: { ...migratedRen, characterId: "ren" } } : {}),
          },
        };
        const mergedRouting: RoutingConfig = {
          ...DEFAULT_ROUTING,
          ...boot.routing,
          enabled_providers: boot.routing.enabled_providers ?? [],
          provider_models: boot.routing.provider_models ?? {},
          selected_models: boot.routing.selected_models ?? {},
        };
        const initialPane = createPane(
          mergedPrefs.default_avatar,
          boot.behavior,
          mergedRouting,
          false,
          mergedPrefs.autonomous_handoffs,
        );
        const initialAuto = createPane(
          mergedPrefs.default_avatar,
          boot.behavior,
          mergedRouting,
          true,
          mergedPrefs.autonomous_handoffs,
        );

        setConversations(boot.conversations);
        setStats(boot.stats);
        setDocuments(boot.documents);
        setBlocklist(boot.blocklist);
        setBehavior(boot.behavior);
        routingRef.current = mergedRouting;
        setRouting(mergedRouting);
        setProviderAuth(boot.provider_auth ?? []);
        setUiPrefs(mergedPrefs);
        setAgentGrowth(boot.agent_growth ?? []);
        for (const f of FRIENDS_CATALOG) {
          if (typeof api.getLearningState === "function") {
            Promise.resolve(api.getLearningState(f.id))
              .then((ls) => {
                if (ls) setLearningStates((prev) => ({ ...prev, [f.id]: ls }));
              })
              .catch(() => {});
          }
        }
        setVaultPath(boot.vault_path ?? "");
        panesRef.current = [initialPane];
        setPanes([initialPane]);
        autoPaneRef.current = initialAuto;
        setAutoPane(initialAuto);
        setActiveTabId(initialPane.paneId);
        setShowOnboarding(!mergedPrefs.onboarding_completed);
        setBootLoaded(true);

        api.getPersonaProfiles().then(setPersonaDocs).catch(() => {});
        api.detectEverydaySources().then(setDetectedSources).catch(() => {});
        if (typeof api.listEmailAccounts === "function") {
          Promise.resolve(api.listEmailAccounts()).then(setEmailAccounts).catch(() => {});
        }
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        setPanes((prev) =>
          prev.map((p, idx) => (idx === 0 ? { ...p, avatarState: "error", errorMsg: msg } : p)),
        );
        setBootLoaded(true);
      });
  }, []);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    api
      .listPendingToolApprovals?.()
      .then((list) => {
        if (!disposed && Array.isArray(list) && list.length > 0) {
          setPendingApprovals(list);
        }
      })
      .catch(() => {});
    api
      .onToolApproval?.((item) => {
        if (disposed) return;
        setPendingApprovals((prev) =>
          prev.some((p) => p.id === item.id) ? prev : [...prev, item],
        );
      })
      .then((fn) => {
        if (disposed) fn?.();
        else unlisten = fn;
      })
      .catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const handleResolveApproval = async (item: PendingToolApproval, approved: boolean) => {
    setApprovalBusy(true);
    try {
      await api.resolveToolApproval(item.id, approved);
      if (approved && item.conversation_id && api.getConversationMessages) {
        try {
          const msgs = await api.getConversationMessages(item.conversation_id);
          setPanes((prev) =>
            prev.map((p) =>
              p.conversationId === item.conversation_id ? { ...p, messages: msgs } : p,
            ),
          );
        } catch {
          // Keep existing pane messages if refresh fails
        }
      }
    } finally {
      setPendingApprovals((prev) => prev.filter((p) => p.id !== item.id));
      setApprovalBusy(false);
    }
  };

  useEffect(() => {
    const theme = resolveTheme(uiPrefs.active_theme, uiPrefs.custom_themes);
    applyThemeCssVars(
      theme,
      uiPrefs.density,
      uiPrefs.mode_reactive_accent,
      behavior.mode,
      uiPrefs.font_preset,
    );
    document.documentElement.dataset.reducedMotion = uiPrefs.reduced_motion ? "true" : "false";
    api.setAppIcon?.(uiPrefs.app_icon ?? "default").catch(() => {});
  }, [uiPrefs, behavior.mode]);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    const applyStreamEvent = (pane: AgentPaneState, ev: StreamEventPayload): AgentPaneState => {
      if (pane.conversationId !== ev.conversation_id) return pane;
      if (ev.state === "assigned" && ev.agent_id) {
        return {
          ...pane,
          assignedAgentId: normalizeAvatarId(ev.agent_id),
          assignedReason: ev.route_reason ?? pane.assignedReason ?? null,
        };
      }
      if (ev.state === "collab_start" && ev.collab_turn) {
        return {
          ...pane,
          activeCollabTags: [...(pane.activeCollabTags ?? []), ev.collab_turn],
        };
      }
      if (ev.state === "collab" && ev.collab_turn) {
        const done = ev.collab_turn;
        return {
          ...pane,
          activeCollabTags: (pane.activeCollabTags ?? []).filter(
            (t) =>
              !(
                t.from_avatar === done.from_avatar &&
                t.to_avatar === done.to_avatar &&
                t.request === done.request
              ),
          ),
          streamingCollabTurns: [...pane.streamingCollabTurns, done],
        };
      }
      if (ev.state === "retrieving") {
        return {
          ...pane,
          avatarState: "retrieving" as const,
          streamingCitations: ev.citations ?? pane.streamingCitations,
        };
      }
      if (ev.state === "searching_web") {
        return {
          ...pane,
          searchingWeb: true,
          avatarState: "retrieving" as const,
        };
      }
      if (ev.state === "verifying") {
        return { ...pane, verifying: true, avatarState: "generating" as const };
      }
      if (ev.state === "generating") {
        return { ...pane, avatarState: "generating" as const };
      }
      if (ev.state === "delta" && ev.delta) {
        return {
          ...pane,
          verifying: false,
          searchingWeb: false,
          avatarState: "generating" as const,
          streamingText: pane.streamingText + ev.delta,
        };
      }
      if (ev.state === "done") {
        return {
          ...pane,
          verifying: false,
          searchingWeb: false,
          activeCollabTags: [],
          avatarState: "idle" as const,
        };
      }
      if (ev.state === "error") {
        return {
          ...pane,
          verifying: false,
          searchingWeb: false,
          activeCollabTags: [],
          avatarState: "error" as const,
          errorMsg: ev.error ?? pane.errorMsg,
        };
      }
      return pane;
    };

    api
      .onChatStream((ev) => {
        if (disposed) return;
        setPanes((prev) => prev.map((pane) => applyStreamEvent(pane, ev)));
        setAutoPane((prev) => applyStreamEvent(prev, ev));
      })
      .then((fn) => {
        if (disposed) {
          fn();
          return;
        }
        unlisten = fn;
      })
      .catch(() => {
        // Ignored outside Tauri webview
      });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    getCurrentWebview()
      .onDragDropEvent(async (event) => {
        if (disposed) return;
        if (event.payload.type === "enter" || event.payload.type === "over") {
          setPanes((prev) => prev.map((p) => ({ ...p, avatarState: "drop_active" })));
        } else if (event.payload.type === "leave") {
          setPanes((prev) =>
            prev.map((p) => (p.avatarState === "drop_active" ? { ...p, avatarState: "idle" } : p)),
          );
        } else if (event.payload.type === "drop") {
          setPanes((prev) => prev.map((p) => ({ ...p, avatarState: "idle" })));
          for (const path of event.payload.paths) {
            try {
              const res = await api.ingestDropboxFile(path);
              setStats(res.stats);
              setDocuments(res.documents);
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              setPanes((prev) =>
                prev.map((p, idx) => (idx === 0 ? { ...p, avatarState: "error", errorMsg: msg } : p)),
              );
            }
          }
        }
      })
      .then((fn) => {
        if (disposed) {
          fn();
          return;
        }
        unlisten = fn;
      })
      .catch(() => {
        // Ignored outside Tauri webview
      });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((v) => !v);
        return;
      }
      if (e.key === "Escape") {
        setSearchOpen(false);
        return;
      }
      if (e.metaKey || e.ctrlKey) {
        const key = e.key.toLowerCase();
        if (key === "0") {
          e.preventDefault();
          setActiveTabId("auto");
          setView("workspace");
          return;
        }
        const numIdx = Number(key);
        if (numIdx >= 1 && numIdx <= FRIENDS_CATALOG.length) {
          e.preventDefault();
          const target = FRIENDS_CATALOG[numIdx - 1];
          if (target) {
            const first = panesRef.current[0];
            if (first) {
              setPanes((prev) =>
                prev.map((p) =>
                  p.paneId === first.paneId
                    ? {
                        ...p,
                        avatarId: target.id,
                        behavior: applyFriendToBehavior(p.behavior, target.id),
                      }
                    : p,
                ),
              );
              setActiveTabId(first.paneId);
            }
            setView("workspace");
          }
          return;
        }
        if (key === "n" && !e.shiftKey) {
          e.preventDefault();
          setView("workspace");
          setPanes((prev) =>
            prev.map((p, idx) =>
              idx === 0
                ? {
                    ...p,
                    conversationId: crypto.randomUUID(),
                    messages: [],
                    streamingText: "",
                    streamingCitations: [],
                    streamingCollabTurns: [],
                    activeCollabTags: [],
                    assignedAgentId: null,
                    assignedReason: null,
                    errorMsg: null,
                  }
                : p,
            ),
          );
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!searchOpen) return;
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setSearchResults([]);
      return;
    }
    const timer = window.setTimeout(() => {
      api
        .globalSearch(trimmed, behavior.recency_bias)
        .then(setSearchResults)
        .catch(() => setSearchResults([]));
    }, 160);
    return () => window.clearTimeout(timer);
  }, [searchQuery, searchOpen, behavior.recency_bias]);

  const saveUiPrefs = async (next: UiPrefs) => {
    let enriched = next;
    if (!next.user_profile?.timezone) {
      try {
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
        if (tz) {
          enriched = {
            ...next,
            user_profile: { ...(next.user_profile ?? {}), timezone: tz },
          };
        }
      } catch {
        // Ignore if runtime lacks Intl timezone support
      }
    }
    setUiPrefs(enriched);
    await api.saveSettings({ uiPrefs: enriched });
    try {
      await api.configureQuickAccess(enriched.menu_bar_enabled, enriched.quick_shortcut_enabled);
    } catch {
      // Ignored in tests or non-desktop webview
    }
  };

  const handleVerifyProvider = async (provider: ProviderId, baseUrl?: string) => {
    const res =
      baseUrl !== undefined
        ? await api.verifyProvider(provider, baseUrl)
        : await api.verifyProvider(provider);
    setProviderAuth(res.provider_auth ?? []);
    applyRoutingUpdate(res.routing);
    return res;
  };

  const handleDisableProvider = async (provider: ProviderId) => {
    const boot = await api.disableProvider(provider);
    const nextRouting: RoutingConfig = {
      ...DEFAULT_ROUTING,
      ...boot.routing,
      enabled_providers: boot.routing.enabled_providers ?? [],
      provider_models: boot.routing.provider_models ?? {},
      selected_models: boot.routing.selected_models ?? {},
    };
    setProviderAuth(boot.provider_auth ?? []);
    applyRoutingUpdate(nextRouting);
  };

  const updateSingleOrMultiPane = (
    paneId: string,
    updater: (pane: AgentPaneState) => AgentPaneState,
  ) => {
    if (paneId === "auto") {
      setAutoPane((prev) => {
        const next = updater(prev);
        autoPaneRef.current = next;
        return next;
      });
    } else {
      setPanes((prev) => {
        const next = prev.map((p) => (p.paneId === paneId ? updater(p) : p));
        panesRef.current = next;
        return next;
      });
    }
  };

  const sendInPane = async (
    paneId: string,
    prompt: string,
    overrides?: { behavior?: BehaviorConfig; avatarId?: AvatarId; docIds?: number[] },
  ) => {
    const isAuto = paneId === "auto";
    const target = isAuto
      ? autoPaneRef.current
      : panesRef.current.find((p) => p.paneId === paneId);
    if (!target || target.sending) return;

    setView("workspace");
    if (uiPrefs.workspace_layout === "tabs") {
      setActiveTabId(paneId);
    }

    const convId = target.conversationId;
    const effectiveBehavior = overrides?.behavior ?? target.behavior;
    const optimisticUser: ChatMessage = {
      id: Date.now() + Math.floor(Math.random() * 1000),
      conversation_id: convId,
      role: "user",
      content: prompt,
      citations: [],
      created_at: Math.floor(Date.now() / 1000),
    };

    updateSingleOrMultiPane(paneId, (p) => ({
      ...p,
      ...(overrides?.avatarId ? { avatarId: overrides.avatarId } : {}),
      ...(overrides?.behavior ? { behavior: overrides.behavior } : {}),
      sending: true,
      verifying: false,
      searchingWeb: false,
      errorMsg: null,
      streamingText: "",
      streamingCitations: [],
      streamingCollabTurns: [],
      activeCollabTags: [],
      assignedAgentId: null,
      assignedReason: null,
      messages: [...p.messages, optimisticUser],
    }));

    const effectiveDocIds = overrides?.docIds ?? selectedDocIds;
    const contextScope: ContextScope = {
      doc_ids: effectiveDocIds.length > 0 ? effectiveDocIds : undefined,
      folders: selectedFolders.length > 0 ? selectedFolders : undefined,
      shared_notes: sharedNotes,
    };

    try {
      const saved = await api.sendChatMessage(convId, prompt, effectiveBehavior, {
        providerOverride: target.providerOverride || routingRef.current.default_provider,
        modelOverride: target.modelOverride || routingRef.current.default_model,
        contextScope,
        autoRoute: isAuto ? true : undefined,
        autonomousHandoffs: target.autonomousHandoffs,
        allowVaultWrites: uiPrefs.allow_vault_writes,
        verifyPass: target.verifyPass,
        webMode: target.webMode ?? "auto",
      });
      updateSingleOrMultiPane(paneId, (p) => {
        if (p.conversationId !== convId) return p;
        return {
          ...p,
          sending: false,
          verifying: false,
          searchingWeb: false,
          avatarState: "idle",
          streamingText: "",
          streamingCitations: [],
          streamingCollabTurns: [],
          activeCollabTags: [],
          assignedAgentId: null,
          assignedReason: null,
          messages: [...p.messages, saved],
        };
      });
      const boot = await api.getBootstrap();
      setConversations(boot.conversations);
      setStats(boot.stats);
      setDocuments(boot.documents);
      if (boot.agent_growth) setAgentGrowth(boot.agent_growth);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      updateSingleOrMultiPane(paneId, (p) => {
        if (p.conversationId !== convId) return p;
        return {
          ...p,
          sending: false,
          verifying: false,
          avatarState: "error",
          errorMsg: msg,
        };
      });
    }
  };

  const handleBroadcastPrompt = (prompt: string) => {
    for (const p of panesRef.current) {
      void sendInPane(p.paneId, prompt);
    }
  };

  const addPane = () => {
    if (panes.length >= 4) return;
    const used = new Set(panes.map((p) => p.avatarId));
    const nextFriend =
      FRIENDS_CATALOG.find((f) => !used.has(f.id))?.id ??
      FRIENDS_CATALOG[panes.length % FRIENDS_CATALOG.length].id;
    const created = createPane(nextFriend, behavior, routingRef.current);
    setPanes((prev) => {
      const next = [...prev, created];
      panesRef.current = next;
      return next;
    });
    setActiveTabId(created.paneId);
  };

  const openFriendChat = (avatarId: AvatarId) => {
    const existing = panesRef.current.find((p) => p.avatarId === avatarId);
    if (existing) {
      setActiveTabId(existing.paneId);
      setView("workspace");
      return;
    }
    if (panesRef.current.length < 4) {
      const created = createPane(avatarId, behavior, routingRef.current);
      setPanes((prev) => {
        const next = [...prev, created];
        panesRef.current = next;
        return next;
      });
      setActiveTabId(created.paneId);
    } else if (panesRef.current[0]) {
      updateSingleOrMultiPane(panesRef.current[0].paneId, (p) => ({
        ...p,
        avatarId,
        behavior: applyFriendToBehavior(p.behavior, avatarId),
      }));
      setActiveTabId(panesRef.current[0].paneId);
    }
    setView("workspace");
  };

  const handleDropTextOrFiles = async (text: string, files: FileList | null) => {
    try {
      if (files && files.length > 0) {
        for (const f of Array.from(files)) {
          const ext = f.name.split(".").pop()?.toLowerCase() ?? "txt";
          if (ext === "pdf") {
            if (f.size > 10 * 1024 * 1024) {
              throw new Error(`${f.name} exceeds the 10 MB upload limit.`);
            }
            const bytes = Array.from(new Uint8Array(await f.arrayBuffer()));
            const res = await api.ingestDropboxBytes(f.name, "pdf", bytes);
            setStats(res.stats);
            setDocuments(res.documents);
          } else {
            const content = await f.text();
            const res = await api.ingestDropboxText(f.name, content);
            setStats(res.stats);
            setDocuments(res.documents);
          }
        }
      } else if (text.trim()) {
        const res = await api.ingestDropboxText("Dropped Snippet", text);
        setStats(res.stats);
        setDocuments(res.documents);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setPanes((prev) =>
        prev.map((p, idx) => (idx === 0 ? { ...p, avatarState: "error", errorMsg: msg } : p)),
      );
    }
  };

  const pickDropFile = async () => {
    try {
      const selected = await open({
        multiple: false,
        filters: [
          {
            name: "Documents",
            extensions: ["md", "markdown", "txt", "pdf", "csv", "json", "eml", "emlx", "mbox"],
          },
        ],
      });
      if (typeof selected === "string") {
        const res = await api.ingestDropboxFile(selected);
        setStats(res.stats);
        setDocuments(res.documents);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setPanes((prev) =>
        prev.map((p, idx) => (idx === 0 ? { ...p, avatarState: "error", errorMsg: msg } : p)),
      );
    }
  };

  const pickFolder = async () => {
    try {
      const selected = await open({ directory: true, multiple: false });
      if (typeof selected === "string") {
        setSyncing(true);
        try {
          const res = await api.addWatchedFolder(selected);
          setStats(res.stats);
          setDocuments(res.documents);
        } finally {
          setSyncing(false);
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setPanes((prev) =>
        prev.map((p, idx) => (idx === 0 ? { ...p, avatarState: "error", errorMsg: msg } : p)),
      );
    }
  };

  const openConversation = async (id: string) => {
    const msgs = await api.getConversationMessages(id);
    if (panesRef.current[0]) {
      updateSingleOrMultiPane(panesRef.current[0].paneId, (p) => ({
        ...p,
        conversationId: id,
        messages: msgs,
        streamingText: "",
        streamingCitations: [],
        errorMsg: null,
      }));
      setActiveTabId(panesRef.current[0].paneId);
    }
    setView("workspace");
  };

  const navItems: Array<{ id: AppView; label: string; icon: React.ReactNode }> = [
    { id: "home", label: "Home", icon: <Home size={16} strokeWidth={1.5} /> },
    { id: "workspace", label: "Workspace", icon: <MessageSquare size={16} strokeWidth={1.5} /> },
    { id: "vault", label: "Vault", icon: <Lock size={16} strokeWidth={1.5} /> },
    { id: "sources", label: "Sources", icon: <FolderKanban size={16} strokeWidth={1.5} /> },
    { id: "settings", label: "Settings", icon: <Settings size={16} strokeWidth={1.5} /> },
  ];

  const resolvedTheme = resolveTheme(uiPrefs.active_theme, uiPrefs.custom_themes);
  const isDarkTheme = resolvedTheme.appearance === "dark";
  const toggleLightDarkTheme = () => {
    const nextTheme = isDarkTheme ? "cupertino-daylight" : "macos-dark-glass";
    void saveUiPrefs({ ...uiPrefs, active_theme: nextTheme });
  };
  const activeFriendInView =
    view === "workspace"
      ? panes.find((p) => p.paneId === activeTabId)?.avatarId ??
        (activeTabId === "auto" ? autoPane.avatarId : panes[0]?.avatarId) ??
        uiPrefs.default_avatar
      : uiPrefs.default_avatar;
  const activeFriendProfile = getFriendProfile(activeFriendInView);
  const activeDragDrop = panes.some((p) => p.avatarState === "drop_active");
  const isTestDom =
    typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent);

  const handleResync = async () => {
    setSyncing(true);
    try {
      const res = await api.resyncSources();
      setStats(res.stats);
      setDocuments(res.documents);
    } finally {
      setSyncing(false);
    }
  };

  return (
    <MotionConfig reducedMotion={uiPrefs.reduced_motion ? "always" : "user"}>
      <div className="app-shell">
        {activeDragDrop && (
          <div className="drop-overlay-banner" role="status" aria-live="polite">
            <Plus size={14} strokeWidth={1.5} /> Drop files anywhere to add them to your Local Vault
          </div>
        )}

        <header className="top-strip">
          <div className="top-strip-left">
            <div className="rail-logo">
              <SakuLogoMark size={18} />
              <span>SAKU</span>
            </div>

            <button
              type="button"
              className="companion-strip-pill"
              style={{ "--friend-tint": activeFriendProfile.accentTint } as React.CSSProperties}
              aria-label="Open Avatar Studio"
              title={`Active friend: ${activeFriendProfile.name} — Open Avatar Studio`}
              onClick={() => {
                setSettingsTab("friends");
                setView("settings");
              }}
            >
              <CharacterAvatar
                avatarId={activeFriendInView}
                customization={uiPrefs.avatar_customizations[activeFriendInView]}
                reducedMotion={true}
                size={24}
              />
              <span>{activeFriendProfile.name}</span>
            </button>
          </div>

          <button
            type="button"
            className="search-trigger"
            onClick={() => setSearchOpen(true)}
          >
            <span style={{ display: "inline-flex", gap: 8, alignItems: "center" }}>
              <Search size={15} strokeWidth={1.5} /> Search or jump
            </span>
            <kbd className="keycap">⌘K</kbd>
          </button>

          <div className="top-strip-right">
            <button
              type="button"
              className="btn-ghost header-stat-btn"
              onClick={() => {
                setSettingsTab("ai");
                setView("settings");
              }}
            >
              {routing.enabled_providers.length > 0
                ? `${routing.enabled_providers.length} AI ${routing.enabled_providers.length === 1 ? "provider" : "providers"}`
                : "Setup AI"}
            </button>
            <span className="muted-copy" aria-hidden="true">·</span>
            <button
              type="button"
              className="btn-ghost header-stat-btn"
              onClick={() => setView("vault")}
            >
              {stats.doc_count} {stats.doc_count === 1 ? "doc" : "docs"}
            </button>
            <button
              type="button"
              className="btn-ghost strip-icon-btn"
              aria-label={isDarkTheme ? "Switch to light theme" : "Switch to dark theme"}
              title={isDarkTheme ? "Switch to Cupertino Light" : "Switch to Graphite Dark"}
              onClick={toggleLightDarkTheme}
            >
              {isDarkTheme ? <Sun size={16} strokeWidth={1.5} /> : <Moon size={16} strokeWidth={1.5} />}
            </button>
            <button
              type="button"
              className="btn-ghost strip-icon-btn"
              aria-label={uiPrefs.rail_expanded ? "Collapse navigation rail" : "Expand navigation rail"}
              title={uiPrefs.rail_expanded ? "Compact bottom dock" : "Expand bottom dock & squad bar"}
              onClick={() =>
                saveUiPrefs({ ...uiPrefs, rail_expanded: !uiPrefs.rail_expanded })
              }
            >
              {uiPrefs.rail_expanded ? (
                <PanelBottomClose size={16} strokeWidth={1.5} />
              ) : (
                <PanelBottomOpen size={16} strokeWidth={1.5} />
              )}
            </button>
          </div>
        </header>

        <main className="main-stage">
          <div ref={viewScrollRef} className="view-scroll">
            <div className="view-transition-stage">
              <motion.div
                key={view}
                className="view-crossfade"
                initial={
                  uiPrefs.reduced_motion || isTestDom
                    ? false
                    : { opacity: 0.01, scale: 0.992 }
                }
                animate={{ opacity: 1, scale: 1 }}
                transition={{
                  duration: isTestDom ? 0 : 0.18,
                  ease: [0.22, 1, 0.36, 1],
                }}
              >
                {view === "home" && (
                <HomeBentoView
                  userName={uiPrefs.user_name}
                  activeFriendId={uiPrefs.default_avatar}
                  avatarCustomizations={uiPrefs.avatar_customizations}
                  agentGrowth={agentGrowth}
                  reducedMotion={uiPrefs.reduced_motion}
                  routing={routing}
                  stats={stats}
                  documents={documents}
                  conversations={conversations}
                  onNewChat={() => setView("workspace")}
                  onQuickAutoAsk={(prompt) => {
                    setActiveTabId("auto");
                    void sendInPane("auto", prompt);
                  }}
                  onQuickFriendAsk={(avatarId, prompt) => {
                    const targetPane = panesRef.current[0] ?? panes[0];
                    if (targetPane) {
                      const nextBehavior = applyFriendToBehavior(targetPane.behavior, avatarId);
                      setActiveTabId(targetPane.paneId);
                      void sendInPane(targetPane.paneId, prompt, {
                        avatarId,
                        behavior: nextBehavior,
                      });
                    }
                  }}
                  onOpenFriendChat={openFriendChat}
                  onOpenConversation={openConversation}
                  onDeleteConversation={async (id) => {
                    const list = await api.deleteConversation(id);
                    setConversations(list);
                  }}
                  onGoSettings={(tab = "ai") => {
                    setSettingsTab(tab);
                    setView("settings");
                  }}
                  onQuickDropNote={() => {
                    setVaultInitialCreate(true);
                    setView("vault");
                  }}
                  onGoVault={() => setView("vault")}
                  onOpenSearch={() => setSearchOpen(true)}
                  onQuickCaptureNoteText={async (text) => {
                    const title = text.split(/\r?\n/)[0].trim().slice(0, 48) || "Quick Note";
                    const res = await api.captureDailyNote(title, text, "inbox");
                    setStats(res.stats);
                    setDocuments(res.documents);
                  }}
                />
            )}

            {view === "workspace" && (
              <WorkspaceView
                layout={uiPrefs.workspace_layout}
                panes={panes}
                autoPane={autoPane}
                activeTabId={activeTabId}
                routing={routing}
                providerAuth={providerAuth}
                stats={stats}
                documents={documents}
                conversations={conversations}
                avatarCustomizations={uiPrefs.avatar_customizations}
                agentGrowth={agentGrowth}
                reducedMotion={uiPrefs.reduced_motion}
                selectedDocIds={selectedDocIds}
                selectedFolders={selectedFolders}
                sharedNotes={sharedNotes}
                onSelectTab={setActiveTabId}
                onToggleLayout={(nextLayout) =>
                  saveUiPrefs({ ...uiPrefs, workspace_layout: nextLayout })
                }
                onAddPane={addPane}
                onClosePane={(paneId) => {
                  if (panes.length <= 1) return;
                  const next = panes.filter((p) => p.paneId !== paneId);
                  panesRef.current = next;
                  setPanes(next);
                  if (activeTabId === paneId && next[0]) {
                    setActiveTabId(next[0].paneId);
                  }
                }}
                onChangePaneFriend={(paneId, avatarId) =>
                  updateSingleOrMultiPane(paneId, (p) => ({ ...p, avatarId }))
                }
                onChangePaneBehavior={(paneId, next) => {
                  setBehavior(next);
                  updateSingleOrMultiPane(paneId, (p) => ({ ...p, behavior: next }));
                  api.saveSettings({ behavior: next }).catch((err) => {
                    const msg = err instanceof Error ? err.message : String(err);
                    updateSingleOrMultiPane(paneId, (p) => ({ ...p, errorMsg: msg }));
                  });
                }}
                onChangePaneModel={(paneId, provider, model, effort) => {
                  updateSingleOrMultiPane(paneId, (p) => ({
                    ...p,
                    providerOverride: provider,
                    modelOverride: model,
                    behavior: effort ? { ...p.behavior, reasoning_effort: effort } : p.behavior,
                  }));

                  if (effort) {
                    const nextBehavior = { ...behavior, reasoning_effort: effort };
                    setBehavior(nextBehavior);
                    api.saveSettings({ behavior: nextBehavior }).catch(() => {});
                  }

                  if (provider && model) {
                    const cur = routingRef.current;
                    const isPrimary =
                      paneId === "auto" ||
                      panesRef.current.length === 1 ||
                      panesRef.current[0]?.paneId === paneId;
                    const nextRouting: RoutingConfig = {
                      ...cur,
                      default_provider: isPrimary ? provider : cur.default_provider,
                      default_model: isPrimary ? model : cur.default_model,
                      selected_models: { ...cur.selected_models, [provider]: model },
                    };
                    routingRef.current = nextRouting;
                    setRouting(nextRouting);
                    api.saveSettings({ routing: nextRouting }).catch((err) => {
                      const msg = err instanceof Error ? err.message : String(err);
                      updateSingleOrMultiPane(paneId, (p) => ({ ...p, errorMsg: msg }));
                    });
                  }
                }}
                onRefreshModels={async () => {
                  const authRows = await api.checkSubscriptionProviders().catch(() => providerAuth);
                  setProviderAuth(authRows);
                  const authMap = new Map(authRows.map((a) => [a.provider, a.authenticated]));
                  const cur = routingRef.current;
                  const nextModels = { ...cur.provider_models };
                  for (const prov of cur.enabled_providers) {
                    if (
                      (prov === "gemini" || prov === "openai" || prov === "anthropic") &&
                      authMap.has(prov) &&
                      !authMap.get(prov)
                    ) {
                      continue;
                    }
                    try {
                      const res = await api.verifyProvider(prov);
                      nextModels[prov] = res.models;
                    } catch {
                      nextModels[prov] = [];
                    }
                  }
                  const nextRouting: RoutingConfig = {
                    ...cur,
                    provider_models: nextModels,
                  };
                  routingRef.current = nextRouting;
                  setRouting(nextRouting);
                  await api.saveSettings({ routing: nextRouting }).catch(() => {});
                }}
                onNewPaneChat={(paneId) =>
                  updateSingleOrMultiPane(paneId, (p) => ({
                    ...p,
                    conversationId: crypto.randomUUID(),
                    sending: false,
                    verifying: false,
                    searchingWeb: false,
                    messages: [],
                    streamingText: "",
                    streamingCitations: [],
                    streamingCollabTurns: [],
                    activeCollabTags: [],
                    assignedAgentId: null,
                    assignedReason: null,
                    errorMsg: null,
                  }))
                }
                onTogglePaneAutonomy={(paneId) =>
                  updateSingleOrMultiPane(paneId, (p) => ({
                    ...p,
                    autonomousHandoffs: !p.autonomousHandoffs,
                  }))
                }
                learningStates={learningStates}
                onTogglePaneVerify={(paneId) =>
                  updateSingleOrMultiPane(paneId, (p) => ({
                    ...p,
                    verifyPass: !p.verifyPass,
                  }))
                }
                onCyclePaneWebMode={(paneId) =>
                  updateSingleOrMultiPane(paneId, (p) => {
                    const cur = p.webMode ?? "auto";
                    const next = cur === "auto" ? "on" : cur === "on" ? "off" : "auto";
                    return { ...p, webMode: next };
                  })
                }
                onLoadConversationInPane={async (paneId, convId) => {
                  const msgs = await api.getConversationMessages(convId);
                  updateSingleOrMultiPane(paneId, (p) => ({
                    ...p,
                    conversationId: convId,
                    sending: false,
                    verifying: false,
                    searchingWeb: false,
                    streamingText: "",
                    streamingCitations: [],
                    streamingCollabTurns: [],
                    activeCollabTags: [],
                    messages: msgs,
                    errorMsg: null,
                  }));
                }}
                onSendInPane={sendInPane}
                onBroadcastPrompt={handleBroadcastPrompt}
                onTypingPulse={(paneId, active) =>
                  updateSingleOrMultiPane(paneId, (p) =>
                    !p.sending ? { ...p, avatarState: active ? "typing" : "idle" } : p,
                  )
                }
                onPinMessage={(avatarId, content) => {
                  const friend = getFriendProfile(avatarId);
                  setSharedNotes((prev) => {
                    if (prev.some((n) => n.content === content)) {
                      return prev.filter((n) => n.content !== content);
                    }
                    return [
                      ...prev,
                      {
                        id: crypto.randomUUID(),
                        author_name: friend.name,
                        avatar_id: avatarId,
                        content,
                      },
                    ];
                  });
                }}
                onTeachMemory={async (avatarId, note) => {
                  const updated = await api.teachFriendMemory(avatarId, note);
                  setAgentGrowth(updated);
                }}
                onDeleteMemory={async (avatarId, memoryId) => {
                  const updated = await api.deleteFriendMemory(avatarId, memoryId);
                  setAgentGrowth(updated);
                }}
                onRateMessage={async (paneId, promptText, responseText, rating, correctionNote) => {
                  const target =
                    paneId === "auto"
                      ? autoPaneRef.current
                      : panesRef.current.find((p) => p.paneId === paneId);
                  const targetMsg = target?.messages.find(
                    (m) => m.role === "assistant" && m.content === responseText,
                  );
                  const avatarId = normalizeAvatarId(
                    targetMsg?.agent_id ?? target?.avatarId ?? "saku",
                  );
                  const modelUsed = target?.modelOverride || routingRef.current.default_model || "";
                  const updated = await api.submitMessageFeedback({
                    avatarId,
                    promptText,
                    responseText,
                    rating,
                    correctionNote,
                    modelUsed,
                  });
                  setLearningStates((prev) => ({ ...prev, [avatarId]: updated }));
                }}
                onDeletePlaybookRule={async (avatarId, ruleId) => {
                  const updated = await api.deletePlaybookRule(avatarId, ruleId);
                  setLearningStates((prev) => ({ ...prev, [avatarId]: updated }));
                }}
                onConsolidatePlaybook={async (avatarId) => {
                  const [report, updated] = await api.consolidateAgentPlaybook(avatarId);
                  setLearningStates((prev) => ({ ...prev, [avatarId]: updated }));
                  return `Merged ${report.merged_count}, pruned ${report.pruned_count} · ${report.active_rules} active rules`;
                }}
                onSummarizeSession={async (paneId) => {
                  const target =
                    paneId === "auto"
                      ? autoPaneRef.current
                      : panesRef.current.find((p) => p.paneId === paneId);
                  if (!target || target.messages.length === 0) return null;
                  const updated = await api.summarizeConversationSession(target.conversationId);
                  setConversations((prev) => [
                    updated,
                    ...prev.filter((c) => c.id !== updated.id),
                  ]);
                  return updated;
                }}
                onToggleDoc={(docId) =>
                  setSelectedDocIds((prev) =>
                    prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId],
                  )
                }
                onToggleFolder={(folder) =>
                  setSelectedFolders((prev) =>
                    prev.includes(folder)
                      ? prev.filter((f) => f !== folder)
                      : [...prev, folder],
                  )
                }
                onSelectAllDocs={() => {
                  setSelectedDocIds([]);
                  setSelectedFolders([]);
                }}
                onAddSharedNote={(content) =>
                  setSharedNotes((prev) => [
                    ...prev,
                    {
                      id: crypto.randomUUID(),
                      author_name: uiPrefs.user_name || "You",
                      avatar_id: uiPrefs.default_avatar,
                      content,
                    },
                  ])
                }
                onRemoveSharedNote={(id) =>
                  setSharedNotes((prev) => prev.filter((n) => n.id !== id))
                }
                onAttachFile={pickDropFile}
                onOpenSettings={(tab = "ai") => {
                  setSettingsTab(tab);
                  setView("settings");
                }}
                onOpenSources={() => setView("sources")}
              />
            )}

            {view === "vault" && (
              <VaultExplorerView
                vaultPath={vaultPath}
                uiPrefs={uiPrefs}
                initialCreateOpen={vaultInitialCreate}
                onConsumeInitialCreate={() => setVaultInitialCreate(false)}
                stats={stats}
                syncing={syncing}
                onResync={handleResync}
                onGoSources={() => setView("sources")}
                onDropTextOrFiles={handleDropTextOrFiles}
                onVaultMutated={async () => {
                  const boot = await api.getBootstrap();
                  setStats(boot.stats);
                  setDocuments(boot.documents);
                }}
              />
            )}

            {view === "sources" && (
              <SourcesView
                stats={stats}
                documents={documents}
                blocklist={blocklist}
                detectedSources={detectedSources}
                vaultPath={vaultPath}
                syncing={syncing}
                emailAccounts={emailAccounts}
                onAddFolderPath={async (path) => {
                  setSyncing(true);
                  try {
                    const res = await api.addWatchedFolder(path);
                    setStats(res.stats);
                    setDocuments(res.documents);
                  } finally {
                    setSyncing(false);
                  }
                }}
                onPickFolder={pickFolder}
                onRemoveFolder={async (path) => {
                  const res = await api.removeWatchedFolder(path);
                  setStats(res.stats);
                  setDocuments(res.documents);
                }}
                onResync={handleResync}
                onDropText={async (title, text, bucket = "inbox") => {
                  const res = await api.captureDailyNote(title, text, bucket);
                  setStats(res.stats);
                  setDocuments(res.documents);
                }}
                onPickDropFile={pickDropFile}
                onDeleteDoc={async (id) => {
                  const res = await api.deleteDocument(id);
                  setStats(res.stats);
                  setDocuments(res.documents);
                }}
                onUpdateBlocklist={async (patterns) => {
                  const next = await api.updateBlocklist(patterns);
                  setBlocklist(next);
                }}
                onConnectWebUrl={async (url) => {
                  const res = await api.connectWebUrl(url);
                  setStats(res.stats);
                  setDocuments(res.documents);
                }}
                onImportAppFile={async (appKind) => {
                  const selected = await open({
                    multiple: false,
                    filters: [
                      {
                        name: "App Exports",
                        extensions: [
                          "ics",
                          "eml",
                          "emlx",
                          "mbox",
                          "txt",
                          "json",
                          "csv",
                          "md",
                          "html",
                          "htm",
                          "pdf",
                        ],
                      },
                    ],
                  });
                  if (typeof selected === "string") {
                    const res = await api.importAppContextFile(appKind, selected);
                    setStats(res.stats);
                    setDocuments(res.documents);
                  }
                }}
                onConnectCodeProject={async () => {
                  const selected = await open({ directory: true, multiple: false });
                  if (typeof selected === "string") {
                    const res = await api.connectCodeProject(selected);
                    setStats(res.stats);
                    setDocuments(res.documents);
                  }
                }}
                onRefreshDetected={async () => {
                  const found = await api.detectEverydaySources();
                  setDetectedSources(found);
                }}
                onSaveEmailAccount={async (account: EmailAccountInput) => {
                  const updated = await api.saveEmailAccount(account);
                  setEmailAccounts(updated);
                  const latest = updated[updated.length - 1];
                  if (latest) {
                    const synced = await api.syncEmailAccount(latest.id);
                    setEmailAccounts(synced.accounts);
                    setStats(synced.sync.stats);
                    setDocuments(synced.sync.documents);
                  }
                }}
                onSyncEmailAccount={async (accountId) => {
                  const synced = await api.syncEmailAccount(accountId);
                  setEmailAccounts(synced.accounts);
                  setStats(synced.sync.stats);
                  setDocuments(synced.sync.documents);
                }}
                onDeleteEmailAccount={async (accountId) => {
                  const next = await api.deleteEmailAccount(accountId);
                  setEmailAccounts(next);
                }}
                onConnectRssFeed={async (url) => {
                  const res = await api.connectRssFeed(url);
                  setStats(res.stats);
                  setDocuments(res.documents);
                }}
              />
            )}

            {view === "settings" && (
              <SettingsView
                routing={routing}
                providerAuth={providerAuth}
                uiPrefs={uiPrefs}
                agentGrowth={agentGrowth}
                personaDocs={personaDocs}
                initialTab={settingsTab}
                onSaveRouting={async (next) => {
                  const prov = next.default_provider;
                  const mod = next.selected_models[prov] || next.default_model;
                  applyRoutingUpdate(next, prov, mod);
                  await api.saveSettings({ routing: next });
                }}
                onVerifyProvider={handleVerifyProvider}
                onDisableProvider={handleDisableProvider}
                onSaveUiPrefs={saveUiPrefs}
                onReplayOnboarding={() => setShowOnboarding(true)}
                onRunBenchmarks={() => api.runBenchmarks()}
              />
            )}
              </motion.div>
            </div>
          </div>
        </main>

        <nav
          className={`studio-dock ${uiPrefs.rail_expanded ? "expanded" : "compact"}`}
          aria-label="Primary navigation"
        >
          <FluidTabs
            asNav
            layoutId="rail-active-pill"
            pillClassName="rail-active-pill"
            className="dock-nav"
            tabClassName="dock-item"
            compact={!uiPrefs.rail_expanded}
            reducedMotion={uiPrefs.reduced_motion}
            ariaLabel="Primary navigation tabs"
            activeId={view}
            onChange={(id) => setView(id as AppView)}
            tabs={navItems}
          />

          {uiPrefs.rail_expanded && (
            <>
              <span className="dock-divider" aria-hidden="true" />
              <div className="dock-squad" role="group" aria-label="Quick launch companions">
                {FRIENDS_CATALOG.map((f, idx) => {
                  const isCurrent = view === "workspace" && activeFriendInView === f.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      className={`dock-friend-btn ${isCurrent ? "active" : ""}`}
                      style={{ "--friend-tint": f.accentTint } as React.CSSProperties}
                      aria-label={`Chat with ${f.name} (${f.role})`}
                      title={`${f.name} · ${f.role} · ⌘${idx + 1}`}
                      onClick={() => openFriendChat(f.id)}
                    >
                      <CharacterAvatar
                        avatarId={f.id}
                        customization={uiPrefs.avatar_customizations[f.id]}
                        reducedMotion={uiPrefs.reduced_motion}
                        size={26}
                      />
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </nav>

        {bootLoaded && showOnboarding && (
          <OnboardingModal
            uiPrefs={uiPrefs}
            routing={routing}
            onVerifyProvider={handleVerifyProvider}
            onRoutingUpdated={(next) => {
              applyRoutingUpdate(
                next,
                next.default_provider,
                next.selected_models?.[next.default_provider] || next.default_model,
              );
            }}
            onSelectProviderModel={async (provider, model) => {
              const cur = routingRef.current;
              const next: RoutingConfig = {
                ...cur,
                default_provider: provider,
                default_model: model,
                selected_models: { ...cur.selected_models, [provider]: model },
              };
              applyRoutingUpdate(next, provider, model);
              await api.saveSettings({ routing: next });
            }}
            onPickFolder={pickFolder}
            onAddStarterNote={async () => {
              const res = await api.ingestDropboxText(
                "SAKU Starter Brief",
                "# Welcome Project Brief\n- Goal: Organize notes and brainstorm with Saku & Friends.\n- Milestone 1: Connect a local folder or drop PDFs.\n- Milestone 2: Pin takeaways to Shared Local Context.",
              );
              setStats(res.stats);
              setDocuments(res.documents);
            }}
            onSaveProfileContext={async (profile, name) => {
              const lines = [`# About ${name}`, ""];
              if (profile.profession) lines.push(`- **Profession:** ${profile.profession}`);
              if (profile.location) lines.push(`- **Location:** ${profile.location}`);
              if (profile.age) lines.push(`- **Age:** ${profile.age}`);
              if (profile.interests) lines.push(`- **Interests:** ${profile.interests}`);
              const res = await api.captureDailyNote("About Me", lines.join("\n"), "knowledge");
              setStats(res.stats);
              setDocuments(res.documents);
            }}
            onComplete={async (nextPrefs) => {
              await saveUiPrefs(nextPrefs);
              setPanes((prev) =>
                prev.map((p, idx) =>
                  idx === 0
                    ? {
                        ...p,
                        avatarId: nextPrefs.default_avatar,
                        behavior: applyFriendToBehavior(p.behavior, nextPrefs.default_avatar),
                      }
                    : p,
                ),
              );
              setShowOnboarding(false);
            }}
          />
        )}

        {pendingApprovals.length > 0 && (
          <div
            className="modal-scrim modal-instant"
            role="dialog"
            aria-modal="true"
            aria-label="Approve Tool Action"
          >
            <div className="modal-card" style={{ maxWidth: 480 }}>
              <h2 className="section-title" style={{ marginTop: 0 }}>
                Approve Tool Action
              </h2>
              <p style={{ margin: "0.35rem 0", fontSize: "0.9rem", fontWeight: 550 }}>
                {pendingApprovals[0].summary}
              </p>
              <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap", marginBottom: "0.5rem" }}>
                <span className="pill">{pendingApprovals[0].tool_name}</span>
                <span className="pill">
                  {pendingApprovals[0].server_id
                    ? `MCP: ${pendingApprovals[0].server_id}`
                    : "Built-in"}
                </span>
                {pendingApprovals[0].tainted && (
                  <span className="pill" style={{ color: "var(--warning)" }}>
                    Untrusted external input
                  </span>
                )}
              </div>
              <pre
                style={{
                  margin: "0 0 0.75rem",
                  padding: "0.55rem 0.7rem",
                  borderRadius: 10,
                  background: "var(--bg-card-muted)",
                  fontSize: "0.75rem",
                  maxHeight: 160,
                  overflow: "auto",
                  whiteSpace: "pre-wrap",
                }}
              >
                {pendingApprovals[0].arguments_json}
              </pre>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.5rem" }}>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={approvalBusy}
                  onClick={() => void handleResolveApproval(pendingApprovals[0], false)}
                >
                  Deny
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={approvalBusy}
                  onClick={() => void handleResolveApproval(pendingApprovals[0], true)}
                >
                  Approve
                </button>
              </div>
            </div>
          </div>
        )}

        {searchOpen && (
          <div
            className="modal-scrim modal-instant"
            role="dialog"
            aria-modal="true"
            aria-label="Global hybrid search"
            onClick={() => setSearchOpen(false)}
          >
            <div className="modal-card" onClick={(e) => e.stopPropagation()}>
              <input
                autoFocus
                className="field-input"
                placeholder="Search notes and vault"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              <div style={{ marginTop: "0.75rem", display: "grid", gap: "0.55rem" }}>
                {!searchQuery.trim() && (
                  <div className="palette-quick-actions" aria-label="Quick Actions">
                    <div className="muted-copy" style={{ fontSize: "0.75rem", marginBottom: "0.15rem" }}>
                      Quick jump &amp; desk shortcuts
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
                      {FRIENDS_CATALOG.map((f, idx) => (
                        <button
                          key={f.id}
                          type="button"
                          className="btn-secondary"
                          style={{ padding: "0.35rem 0.65rem", fontSize: "0.78rem" }}
                          onClick={() => {
                            setSearchOpen(false);
                            openFriendChat(f.id);
                          }}
                        >
                          {f.name} <kbd className="keycap">⌘{idx + 1}</kbd>
                        </button>
                      ))}
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{ padding: "0.35rem 0.65rem", fontSize: "0.78rem" }}
                        onClick={() => {
                          setSearchOpen(false);
                          setVaultInitialCreate(true);
                          setView("vault");
                        }}
                      >
                        New Vault Note
                      </button>
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{ padding: "0.35rem 0.65rem", fontSize: "0.78rem" }}
                        onClick={() => {
                          setSearchOpen(false);
                          toggleLightDarkTheme();
                        }}
                      >
                        Toggle Light / Dark Theme
                      </button>
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{ padding: "0.35rem 0.65rem", fontSize: "0.78rem" }}
                        onClick={() => {
                          setSearchOpen(false);
                          void saveUiPrefs({
                            ...uiPrefs,
                            workspace_layout: uiPrefs.workspace_layout === "tabs" ? "split" : "tabs",
                          });
                          setView("workspace");
                        }}
                      >
                        Switch Workspace {uiPrefs.workspace_layout === "tabs" ? "Split" : "Tabs"}
                      </button>
                    </div>
                  </div>
                )}

                {searchResults.length === 0 ? (
                  <p className="muted-copy" style={{ margin: 0 }}>
                    {searchQuery.trim()
                      ? "No matching snippets found."
                      : "Type to search your local knowledge index."}
                  </p>
                ) : (
                  searchResults.map((r) => (
                    <div
                      key={`${r.doc_id}-${r.start_line}`}
                      style={{
                        padding: "0.65rem 0.75rem",
                        borderRadius: 12,
                        background: "var(--bg-card-muted)",
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.86rem", fontWeight: 600 }}>
                        <span>
                          {r.doc_title} · {r.heading}
                        </span>
                        <span className="muted-copy">
                          L{r.start_line}–{r.end_line}
                        </span>
                      </div>
                      <p className="muted-copy" style={{ margin: "0.3rem 0 0.45rem", fontSize: "0.8rem" }}>
                        {r.snippet.slice(0, 220)}
                        {r.snippet.length > 220 ? "..." : ""}
                      </p>
                      <div style={{ display: "flex", gap: "0.4rem" }}>
                        <button
                          type="button"
                          className="btn-secondary"
                          style={{ padding: "0.25rem 0.6rem", fontSize: "0.75rem" }}
                          onClick={() => {
                            setSearchOpen(false);
                            const nextDocIds = selectedDocIds.includes(r.doc_id)
                              ? selectedDocIds
                              : [...selectedDocIds, r.doc_id];
                            setSelectedDocIds(nextDocIds);
                            const targetPane = panesRef.current[0] ?? panes[0];
                            if (targetPane) {
                              setActiveTabId(targetPane.paneId);
                              void sendInPane(
                                targetPane.paneId,
                                `Summarize "${r.doc_title}" (${r.heading}) and highlight key takeaways.`,
                                { docIds: nextDocIds },
                              );
                            }
                          }}
                        >
                          Ask in Workspace
                        </button>
                        <button
                          type="button"
                          className="btn-ghost"
                          style={{ padding: "0.25rem 0.6rem", fontSize: "0.75rem" }}
                          onClick={() => {
                            setSearchOpen(false);
                            setView("sources");
                          }}
                        >
                          Open Sources
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </MotionConfig>
  );
};
