import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Brain,
  Check,
  Columns2,
  Compass,
  FileText,
  Ghost,
  Globe,
  History,
  Layers,
  LayoutList,
  Paperclip,
  Pin,
  Plus,
  RefreshCw,
  SendHorizontal,
  ShieldCheck,
  SlidersHorizontal,
  Sprout,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Users,
  X,
  Zap,
} from "lucide-react";
import {
  FRIENDS_CATALOG,
  applyFriendToBehavior,
  classifyTaskAgent,
  getFriendProfile,
  normalizeAvatarId,
} from "../avatars/friends";
import { useSmoothStream } from "../hooks/useSmoothStream";
import {
  SLASH_MODE_PRESETS,
  type AgentGrowth,
  type AgentLearningState,
  type AvatarCustomization,
  type AvatarId,
  type AvatarState,
  type BehaviorConfig,
  type ChatMessage,
  type Citation,
  type CollaborationTurn,
  type ConversationSummary,
  type DocumentSummary,
  type IndexStats,
  type ProviderId,
  type RoutingConfig,
  type SharedNote,
  type SlashMode,
  type WebAccessMode,
  type WorkspaceLayout,
} from "../types";
import { CharacterAvatar } from "./CharacterAvatar";
import { CopyConfirmButton } from "./CopyConfirmButton";
import { LocalContextMenu } from "./LocalContextMenu";
import { MarkdownMessage } from "./MarkdownMessage";
import { QuickSwitcher } from "./QuickSwitcher";

export interface AgentPaneState {
  paneId: string;
  conversationId: string;
  avatarId: AvatarId;
  providerOverride: ProviderId | "";
  modelOverride: string;
  behavior: BehaviorConfig;
  messages: ChatMessage[];
  streamingText: string;
  streamingCitations: Citation[];
  streamingCollabTurns: CollaborationTurn[];
  assignedAgentId?: AvatarId | null;
  assignedReason?: string | null;
  avatarState: AvatarState;
  sending: boolean;
  errorMsg: string | null;
  isAuto?: boolean;
  autonomousHandoffs?: boolean;
  verifyPass?: boolean;
  verifying?: boolean;
  webMode?: WebAccessMode;
  searchingWeb?: boolean;
}

interface WorkspaceViewProps {
  layout: WorkspaceLayout;
  panes: AgentPaneState[];
  autoPane: AgentPaneState;
  activeTabId: string;
  routing: RoutingConfig;
  stats: IndexStats;
  documents: DocumentSummary[];
  conversations: ConversationSummary[];
  avatarCustomizations: Record<AvatarId, AvatarCustomization>;
  agentGrowth: AgentGrowth[];
  reducedMotion: boolean;
  selectedDocIds: number[];
  selectedFolders: string[];
  sharedNotes: SharedNote[];
  onSelectTab: (tabId: string) => void;
  onToggleLayout: (next: WorkspaceLayout) => void;
  onAddPane: () => void;
  onClosePane: (paneId: string) => void;
  onChangePaneFriend: (paneId: string, avatarId: AvatarId) => void;
  onChangePaneBehavior: (paneId: string, next: BehaviorConfig) => void;
  onChangePaneModel: (paneId: string, provider: ProviderId | "", model: string) => void;
  onNewPaneChat: (paneId: string) => void;
  onTogglePaneAutonomy?: (paneId: string) => void;
  onLoadConversationInPane: (paneId: string, conversationId: string) => void;
  onSendInPane: (paneId: string, prompt: string) => void;
  onBroadcastPrompt: (prompt: string) => void;
  onTypingPulse: (paneId: string, active: boolean) => void;
  onPinMessage: (avatarId: AvatarId, content: string) => void;
  onTeachMemory: (avatarId: AvatarId, note: string) => Promise<void>;
  onDeleteMemory: (avatarId: AvatarId, memoryId: string) => Promise<void>;
  learningStates?: Partial<Record<AvatarId, AgentLearningState>>;
  onTogglePaneVerify?: (paneId: string) => void;
  onCyclePaneWebMode?: (paneId: string) => void;
  onRateMessage?: (
    paneId: string,
    promptText: string,
    responseText: string,
    rating: number,
    correctionNote?: string,
  ) => Promise<void>;
  onDeletePlaybookRule?: (avatarId: AvatarId, ruleId: string) => Promise<void>;
  onConsolidatePlaybook?: (avatarId: AvatarId) => Promise<string | void>;
  onSummarizeSession?: (paneId: string) => Promise<ConversationSummary | null> | void;
  onToggleDoc: (docId: number) => void;
  onToggleFolder: (folder: string) => void;
  onSelectAllDocs: () => void;
  onAddSharedNote: (content: string) => void;
  onRemoveSharedNote: (id: string) => void;
  onAttachFile: () => void;
  onOpenSettings: (tab?: "ai" | "friends" | "appearance" | "benchmarks") => void;
  onOpenSources: () => void;
}

export const WorkspaceView: React.FC<WorkspaceViewProps> = ({
  layout,
  panes,
  autoPane,
  activeTabId,
  routing,
  stats,
  documents,
  conversations,
  avatarCustomizations,
  agentGrowth,
  reducedMotion,
  selectedDocIds,
  selectedFolders,
  sharedNotes,
  onSelectTab,
  onToggleLayout,
  onAddPane,
  onClosePane,
  onChangePaneFriend,
  onChangePaneBehavior,
  onChangePaneModel,
  onNewPaneChat,
  onTogglePaneAutonomy,
  onLoadConversationInPane,
  onSendInPane,
  onBroadcastPrompt,
  onTypingPulse,
  onPinMessage,
  onTeachMemory,
  onDeleteMemory,
  learningStates,
  onTogglePaneVerify,
  onCyclePaneWebMode,
  onRateMessage,
  onDeletePlaybookRule,
  onConsolidatePlaybook,
  onSummarizeSession,
  onToggleDoc,
  onToggleFolder,
  onSelectAllDocs,
  onAddSharedNote,
  onRemoveSharedNote,
  onAttachFile,
  onOpenSettings,
  onOpenSources,
}) => {
  const [contextMenuOpen, setContextMenuOpen] = useState(false);
  const [broadcastInput, setBroadcastInput] = useState("");
  const [openFriendMenuPane, setOpenFriendMenuPane] = useState<string | null>(null);
  const [openHistoryPane, setOpenHistoryPane] = useState<string | null>(null);
  const [openGrowthPane, setOpenGrowthPane] = useState<string | null>(null);
  const [tuneOpenPane, setTuneOpenPane] = useState<string | null>(null);
  const [paneInputs, setPaneInputs] = useState<Record<string, string>>({});
  const [teachInput, setTeachInput] = useState("");
  const [consolidatingAgent, setConsolidatingAgent] = useState<AvatarId | null>(null);
  const [consolidateNote, setConsolidateNote] = useState<string | null>(null);
  const [summarizingPane, setSummarizingPane] = useState<string | null>(null);
  const [summarizedPane, setSummarizedPane] = useState<string | null>(null);
  const summarizeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (summarizeTimerRef.current !== null) {
        window.clearTimeout(summarizeTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!openFriendMenuPane && !openHistoryPane && !openGrowthPane) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (target?.closest("[data-popover-root]")) return;
      setOpenFriendMenuPane(null);
      setTuneOpenPane(null);
      setOpenHistoryPane(null);
      setOpenGrowthPane(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpenFriendMenuPane(null);
        setTuneOpenPane(null);
        setOpenHistoryPane(null);
        setOpenGrowthPane(null);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [openFriendMenuPane, openHistoryPane, openGrowthPane]);

  const modelOptions = useMemo(() => {
    const list: Array<{ provider: ProviderId; model: string; label: string }> = [];
    for (const provider of routing.enabled_providers) {
      const models = routing.provider_models[provider] ?? [];
      for (const m of models) {
        list.push({ provider, model: m, label: `${provider} · ${m}` });
      }
    }
    if (list.length === 0 && routing.default_model) {
      list.push({
        provider: routing.default_provider,
        model: routing.default_model,
        label: `${routing.default_provider} · ${routing.default_model}`,
      });
    }
    return list;
  }, [routing]);

  const activeScopeCount =
    selectedDocIds.length + selectedFolders.length + sharedNotes.length;

  const visiblePanes =
    layout === "split"
      ? panes
      : [activeTabId === "auto" ? autoPane : panes.find((p) => p.paneId === activeTabId) ?? panes[0]];

  const growthFor = (avatarId: AvatarId): AgentGrowth =>
    agentGrowth.find((g) => g.avatar_id === avatarId) ?? {
      avatar_id: avatarId,
      xp: 0,
      level: 1,
      level_title: "Sprout",
      tasks_completed: 0,
      memories: [],
    };

  return (
    <div className="workspace-wrap">
      {/* Workspace Toolbar: Playful Tab Strip (default) + Shared Context + Layout Switch */}
      <div className="workspace-toolbar">
        {layout === "tabs" ? (
          <div className="tab-strip" role="tablist" aria-label="Workspace tabs">
            <button
              type="button"
              role="tab"
              aria-selected={activeTabId === "auto"}
              className={`tab-pill auto-tab fluid-tab-btn ${activeTabId === "auto" ? "active" : ""}`}
              onClick={() => onSelectTab("auto")}
            >
              {activeTabId === "auto" && (
                <motion.span
                  layoutId="workspace-fluid-tab"
                  data-fluid-tab-pill="true"
                  className="fluid-tab-pill"
                  transition={
                    reducedMotion
                      ? { duration: 0 }
                      : { type: "spring", stiffness: 500, damping: 35, mass: 0.85 }
                  }
                  aria-hidden="true"
                />
              )}
              <Compass size={14} strokeWidth={1.5} /> Auto
              {autoPane.sending && <span className="live-dot" />}
            </button>

            {panes.map((p) => {
              const f = getFriendProfile(p.avatarId);
              const g = growthFor(p.avatarId);
              const isSelected = activeTabId === p.paneId;
              return (
                <div
                  key={p.paneId}
                  className={`tab-pill-wrap ${isSelected ? "active" : ""}`}
                  style={{ "--friend-tint": f.accentTint } as React.CSSProperties}
                >
                  {isSelected && (
                    <motion.span
                      layoutId="workspace-fluid-tab"
                      data-fluid-tab-pill="true"
                      className="fluid-tab-pill"
                      transition={
                        reducedMotion
                          ? { duration: 0 }
                          : { type: "spring", stiffness: 500, damping: 35, mass: 0.85 }
                      }
                      aria-hidden="true"
                    />
                  )}
                  <button
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    className={`tab-pill ${isSelected ? "active" : ""}`}
                    onClick={() => onSelectTab(p.paneId)}
                  >
                    <CharacterAvatar
                      avatarId={p.avatarId}
                      customization={avatarCustomizations[p.avatarId]}
                      reducedMotion={true}
                      size={20}
                    />
                    <span>{f.name}</span>
                    <span className="tab-lv">Lv.{g.level}</span>
                    {p.sending && <span className="live-dot" />}
                  </button>
                  {panes.length > 1 && (
                    <button
                      type="button"
                      className="tab-close-btn"
                      aria-label={`Close ${f.name} tab`}
                      onClick={() => onClosePane(p.paneId)}
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
              );
            })}

            {panes.length < 4 && (
              <button
                type="button"
                className="btn-secondary"
                style={{ padding: "0.34rem 0.72rem", fontSize: "0.8rem" }}
                onClick={onAddPane}
              >
                <Plus size={14} /> Add Friend
              </button>
            )}
          </div>
        ) : (
          <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
            <span className="pill">{panes.length}/4 Split Panes</span>
            {panes.length < 4 && (
              <button
                type="button"
                className="btn-secondary"
                style={{ padding: "0.38rem 0.8rem", fontSize: "0.82rem" }}
                onClick={onAddPane}
              >
                <Plus size={14} /> Add Friend Pane
              </button>
            )}
          </div>
        )}

        <div style={{ position: "relative", display: "flex", alignItems: "center", gap: "0.45rem" }}>
          <button
            type="button"
            className="btn-ghost"
            title={layout === "tabs" ? "Switch to Split Grid" : "Switch to Tabbed View"}
            aria-label={layout === "tabs" ? "Switch to Split Grid" : "Switch to Tabbed View"}
            style={{ padding: "0.36rem 0.6rem", fontSize: "0.78rem" }}
            onClick={() => onToggleLayout(layout === "tabs" ? "split" : "tabs")}
          >
            {layout === "tabs" ? <Columns2 size={14} /> : <LayoutList size={14} />}
            {layout === "tabs" ? "Split" : "Tabs"}
          </button>

          <button
            type="button"
            className={contextMenuOpen || activeScopeCount > 0 ? "btn-primary" : "btn-secondary"}
            style={{ padding: "0.38rem 0.8rem", fontSize: "0.82rem" }}
            onClick={() => setContextMenuOpen((v) => !v)}
          >
            <Layers size={14} /> Local Context
            {activeScopeCount > 0 ? ` (${activeScopeCount})` : ""}
          </button>

          {contextMenuOpen && (
            <LocalContextMenu
              stats={stats}
              documents={documents}
              selectedDocIds={selectedDocIds}
              selectedFolders={selectedFolders}
              sharedNotes={sharedNotes}
              onToggleDoc={onToggleDoc}
              onToggleFolder={onToggleFolder}
              onSelectAll={onSelectAllDocs}
              onAddSharedNote={onAddSharedNote}
              onRemoveSharedNote={onRemoveSharedNote}
              onGoSources={() => {
                setContextMenuOpen(false);
                onOpenSources();
              }}
              onClose={() => setContextMenuOpen(false)}
            />
          )}
        </div>
      </div>

      {/* Active Chat Canvas (1 Spacious Tab or 1–4 Split Panes) */}
      <div className={`panes-grid count-${layout === "tabs" ? 1 : panes.length}`}>
        {visiblePanes.map((pane) => {
          const isAuto = Boolean(pane.isAuto);
          const friend = getFriendProfile(pane.avatarId);
          const growth = growthFor(pane.avatarId);
          const custom = avatarCustomizations[pane.avatarId] ?? friend.defaultCustomization;
          const effectiveProvider = pane.providerOverride || routing.default_provider;
          const effectiveModel =
            pane.modelOverride ||
            routing.selected_models[effectiveProvider] ||
            routing.default_model;
          const selectValue = `${effectiveProvider}::${effectiveModel}`;
          const inputVal = paneInputs[pane.paneId] ?? "";
          const autoPreview =
            isAuto && inputVal.trim().length > 2
              ? classifyTaskAgent(inputVal)
              : null;

          const assignedFriend =
            isAuto && pane.assignedAgentId
              ? getFriendProfile(pane.assignedAgentId)
              : null;

          return (
            <section
              key={pane.paneId}
              className="agent-pane"
              style={{ "--friend-tint": isAuto ? (assignedFriend?.accentTint ?? "var(--accent)") : friend.accentTint } as React.CSSProperties}
              aria-label={isAuto ? "Auto agent pane" : `${friend.name} agent pane`}
            >
              <header className="pane-header">
                <div
                  data-popover-root
                  style={{ display: "flex", alignItems: "center", gap: "0.65rem", minWidth: 0, position: "relative" }}
                >
                  {isAuto ? (
                    assignedFriend ? (
                      <CharacterAvatar
                        avatarId={assignedFriend.id}
                        customization={avatarCustomizations[assignedFriend.id] ?? assignedFriend.defaultCustomization}
                        state={pane.avatarState}
                        talking={pane.sending && Boolean(pane.streamingText.trim())}
                        reducedMotion={reducedMotion}
                        size={38}
                      />
                    ) : (
                      <div className="auto-badge-avatar">
                        <Compass size={18} strokeWidth={1.5} />
                      </div>
                    )
                  ) : (
                    <CharacterAvatar
                      avatarId={pane.avatarId}
                      customization={custom}
                      state={pane.avatarState}
                      talking={pane.sending && Boolean(pane.streamingText.trim())}
                      reducedMotion={reducedMotion}
                      size={42}
                      interactive
                      ariaLabel={`${friend.name} avatar controls`}
                      onClick={() => {
                        setOpenHistoryPane(null);
                        setOpenGrowthPane(null);
                        setOpenFriendMenuPane((cur) => (cur === pane.paneId ? null : pane.paneId));
                      }}
                    />
                  )}

                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <strong style={{ fontSize: "0.96rem", fontWeight: 550 }}>
                        {isAuto ? "Auto-Routed" : friend.name}
                      </strong>
                      {isAuto && pane.sending && (
                        <AnimatePresence mode="popLayout" initial={false}>
                          <motion.span
                            key={assignedFriend?.id ?? "picking"}
                            initial={reducedMotion ? false : { opacity: 0, scale: 0.9 }}
                            animate={{ opacity: 1, scale: 1 }}
                            exit={reducedMotion ? undefined : { opacity: 0, scale: 0.9 }}
                            transition={{ duration: 0.14 }}
                            className="pill auto-assign-banner"
                          >
                            {assignedFriend ? (
                              <>
                                Assigned to <strong>{assignedFriend.name}</strong>
                              </>
                            ) : (
                              "Routing..."
                            )}
                          </motion.span>
                        </AnimatePresence>
                      )}
                      <span className="muted-copy" style={{ fontSize: "0.75rem" }}>
                        {isAuto
                          ? assignedFriend
                            ? assignedFriend.role
                            : "Matches prompts to the right companion"
                          : friend.role}
                      </span>
                    </div>

                    {routing.enabled_providers.length === 0 && modelOptions.length <= 1 ? (
                      <button
                        type="button"
                        className="btn-ghost"
                        style={{ padding: "0.1rem 0.4rem", fontSize: "0.74rem" }}
                        onClick={() => onOpenSettings("ai")}
                      >
                        Connect AI Provider →
                      </button>
                    ) : (
                      <select
                        aria-label={`Model for ${isAuto ? "Auto" : friend.name}`}
                        className="pane-model-select"
                        value={
                          modelOptions.some((o) => `${o.provider}::${o.model}` === selectValue)
                            ? selectValue
                            : modelOptions[0]
                              ? `${modelOptions[0].provider}::${modelOptions[0].model}`
                              : selectValue
                        }
                        onChange={(e) => {
                          const [prov, ...rest] = e.target.value.split("::");
                          onChangePaneModel(pane.paneId, prov as ProviderId, rest.join("::"));
                        }}
                      >
                        {modelOptions.map((opt) => (
                          <option
                            key={`${opt.provider}::${opt.model}`}
                            value={`${opt.provider}::${opt.model}`}
                          >
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>

                  {/* Friend & Personality Popover */}
                  <AnimatePresence>
                    {!isAuto && openFriendMenuPane === pane.paneId && (
                      <motion.div
                        key={`friend-menu-${pane.paneId}`}
                        initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: -4 }}
                        animate={reducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
                        exit={
                          reducedMotion
                            ? { opacity: 0, transition: { duration: 0.14 } }
                            : { opacity: 0, scale: 0.96, y: -3, transition: { duration: 0.14 } }
                        }
                        transition={{ type: "spring", bounce: 0, duration: 0.2 }}
                        className="popover-panel popover-origin-tl"
                        style={{ top: "calc(100% + 8px)", left: 0, transformOrigin: "top left" }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.55rem" }}>
                          <strong style={{ fontSize: "0.88rem" }}>Switch Friend</strong>
                          <button
                            type="button"
                            className="btn-ghost"
                            style={{ fontSize: "0.76rem" }}
                            onClick={() => {
                              setOpenFriendMenuPane(null);
                              onOpenSettings("friends");
                            }}
                          >
                            Customize Look
                          </button>
                        </div>

                        <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: "0.35rem", marginBottom: "0.7rem" }}>
                          {FRIENDS_CATALOG.map((f) => (
                            <button
                              key={f.id}
                              type="button"
                              aria-label={`Assign ${f.name}`}
                              className={`studio-friend-tile ${pane.avatarId === f.id ? "selected" : ""}`}
                              style={{ padding: "0.35rem 0.2rem" }}
                              onClick={() => {
                                onChangePaneFriend(pane.paneId, f.id);
                                onChangePaneBehavior(
                                  pane.paneId,
                                  applyFriendToBehavior(pane.behavior, f.id),
                                );
                                setOpenFriendMenuPane(null);
                                setTuneOpenPane(null);
                              }}
                            >
                              <CharacterAvatar
                                avatarId={f.id}
                                customization={avatarCustomizations[f.id]}
                                reducedMotion={true}
                                size={30}
                              />
                              <span style={{ fontSize: "0.7rem" }}>{f.name}</span>
                            </button>
                          ))}
                        </div>

                        <button
                          type="button"
                          className="btn-ghost"
                          style={{ width: "100%", justifyContent: "space-between", fontSize: "0.78rem" }}
                          onClick={() =>
                            setTuneOpenPane((cur) => (cur === pane.paneId ? null : pane.paneId))
                          }
                        >
                          <span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                            <SlidersHorizontal size={13} /> Tune Behavior ({pane.behavior.mode})
                          </span>
                          <span>{tuneOpenPane === pane.paneId ? "Hide" : "Show"}</span>
                        </button>

                        {tuneOpenPane === pane.paneId && (
                          <div style={{ display: "grid", gap: "0.45rem", marginTop: "0.55rem" }}>
                            <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: "0.3rem" }}>
                              {(Object.keys(SLASH_MODE_PRESETS) as SlashMode[]).map((m) => (
                                <button
                                  key={m}
                                  type="button"
                                  className={pane.behavior.mode === m ? "btn-primary" : "btn-secondary"}
                                  style={{ padding: "0.25rem 0.35rem", fontSize: "0.72rem" }}
                                  onClick={() => {
                                    const p = SLASH_MODE_PRESETS[m];
                                    onChangePaneBehavior(pane.paneId, {
                                      ...pane.behavior,
                                      mode: m,
                                      directness: p.directness,
                                      proactivity: p.proactivity,
                                      recency_bias: p.recency_bias,
                                      rigor: p.rigor,
                                      model_tier: p.model_tier,
                                    });
                                  }}
                                >
                                  /{m}
                                </button>
                              ))}
                            </div>
                            {(
                              [
                                ["directness", "Directness"],
                                ["proactivity", "Proactivity"],
                                ["recency_bias", "Recency"],
                                ["rigor", "Rigor"],
                              ] as const
                            ).map(([k, label]) => (
                              <label key={k} style={{ fontSize: "0.76rem", display: "grid", gap: 2 }}>
                                <div style={{ display: "flex", justifyContent: "space-between" }}>
                                  <span>{label}</span>
                                  <span className="muted-copy">{pane.behavior[k]}</span>
                                </div>
                                <input
                                  type="range"
                                  min={0}
                                  max={100}
                                  value={pane.behavior[k]}
                                  style={{ accentColor: "var(--accent)" }}
                                  onChange={(e) =>
                                    onChangePaneBehavior(pane.paneId, {
                                      ...pane.behavior,
                                      [k]: Number(e.target.value),
                                    })
                                  }
                                />
                              </label>
                            ))}
                          </div>
                        )}

                        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "0.55rem" }}>
                          <button
                            type="button"
                            className="btn-ghost"
                            style={{ fontSize: "0.76rem" }}
                            onClick={() => setOpenFriendMenuPane(null)}
                          >
                            Done
                          </button>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                <div data-popover-root style={{ display: "flex", alignItems: "center", gap: "0.3rem", position: "relative" }}>
                  {!isAuto && (
                    <button
                      type="button"
                      className="pill"
                      aria-label={`Growth & Memory for ${friend.name}`}
                      style={{ cursor: "pointer", padding: "0.22rem 0.55rem" }}
                      onClick={() =>
                        setOpenGrowthPane((cur) => (cur === pane.paneId ? null : pane.paneId))
                      }
                    >
                      <Sprout size={13} /> Lv.{growth.level} {growth.level_title}
                    </button>
                  )}
                  {onSummarizeSession && (
                    <button
                      type="button"
                      className="btn-ghost"
                      title="Summarize this session"
                      aria-label={`Summarize session for ${isAuto ? "Auto" : friend.name}`}
                      disabled={
                        pane.sending ||
                        pane.messages.length === 0 ||
                        summarizingPane === pane.paneId
                      }
                      onClick={async () => {
                        setSummarizingPane(pane.paneId);
                        try {
                          await onSummarizeSession(pane.paneId);
                          setSummarizedPane(pane.paneId);
                          if (summarizeTimerRef.current !== null) {
                            window.clearTimeout(summarizeTimerRef.current);
                          }
                          summarizeTimerRef.current = window.setTimeout(() => {
                            setSummarizedPane((cur) => (cur === pane.paneId ? null : cur));
                          }, 1800);
                        } finally {
                          setSummarizingPane(null);
                        }
                      }}
                      style={{ padding: "0.28rem 0.5rem", fontSize: "0.74rem", gap: "0.3rem" }}
                    >
                      {summarizedPane === pane.paneId ? (
                        <>
                          <Check size={13} /> Summarized
                        </>
                      ) : (
                        <>
                          <FileText size={13} /> Summarize Session
                        </>
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-ghost"
                    title="Conversation history"
                    aria-label={`History for ${isAuto ? "Auto" : friend.name}`}
                    onClick={() =>
                      setOpenHistoryPane((cur) => (cur === pane.paneId ? null : pane.paneId))
                    }
                    style={{ padding: "0.35rem" }}
                  >
                    <History size={15} />
                  </button>
                  <button
                    type="button"
                    className="btn-ghost"
                    title="New chat in this pane"
                    aria-label={`New chat for ${isAuto ? "Auto" : friend.name}`}
                    onClick={() => onNewPaneChat(pane.paneId)}
                    style={{ padding: "0.35rem" }}
                  >
                    <Plus size={15} />
                  </button>
                  {layout === "split" && panes.length > 1 && !isAuto && (
                    <button
                      type="button"
                      className="btn-ghost"
                      title="Close pane"
                      aria-label={`Close ${friend.name} pane`}
                      onClick={() => onClosePane(pane.paneId)}
                      style={{ padding: "0.35rem" }}
                    >
                      <X size={15} />
                    </button>
                  )}

                  <AnimatePresence>
                    {openGrowthPane === pane.paneId && !isAuto && (
                      <motion.div
                        key={`growth-menu-${pane.paneId}`}
                        initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: -4 }}
                        animate={reducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
                        exit={
                          reducedMotion
                            ? { opacity: 0, transition: { duration: 0.12 } }
                            : { opacity: 0, scale: 0.96, y: -3, transition: { duration: 0.12 } }
                        }
                        transition={{ type: "spring", bounce: 0, duration: 0.18 }}
                        className="popover-panel"
                        style={{ top: "calc(100% + 8px)", right: 0, width: 320, transformOrigin: "top right" }}
                      >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.45rem" }}>
                        <strong style={{ fontSize: "0.86rem" }}>
                          {friend.name}'s Growth · Lv.{growth.level}
                        </strong>
                        <span className="pill">{growth.xp} XP · {growth.tasks_completed} tasks</span>
                      </div>
                      <p className="muted-copy" style={{ margin: "0 0 0.55rem", fontSize: "0.76rem" }}>
                        {friend.name} keeps their core voice from <code>personas/{friend.id}.md</code> while learning your habits locally.
                      </p>
                      <div style={{ display: "grid", gap: "0.35rem", maxHeight: 150, overflowY: "auto", marginBottom: "0.55rem" }}>
                        {growth.memories.length === 0 ? (
                          <p className="muted-copy" style={{ margin: 0, fontSize: "0.76rem" }}>
                            No learned habits yet — teach a preference below
                          </p>
                        ) : (
                          growth.memories.map((m) => (
                            <div key={m.id} className="shared-note-row">
                              <span style={{ fontSize: "0.76rem", flex: 1 }}>{m.note}</span>
                              <button
                                type="button"
                                className="btn-ghost"
                                aria-label="Remove memory"
                                style={{ padding: "0.15rem" }}
                                onClick={() => onDeleteMemory(friend.id, m.id)}
                              >
                                <Trash2 size={12} />
                              </button>
                            </div>
                          ))
                        )}
                      </div>
                      <div style={{ display: "flex", gap: "0.4rem" }}>
                        <input
                          className="field-input"
                          style={{ fontSize: "0.78rem", padding: "0.38rem 0.6rem" }}
                          placeholder={`Teach ${friend.name} a preference...`}
                          value={teachInput}
                          onChange={(e) => setTeachInput(e.target.value)}
                        />
                        <button
                          type="button"
                          className="btn-primary"
                          style={{ padding: "0.35rem 0.7rem", fontSize: "0.78rem" }}
                          disabled={!teachInput.trim()}
                          onClick={async () => {
                            await onTeachMemory(friend.id, teachInput.trim());
                            setTeachInput("");
                          }}
                        >
                          Teach
                        </button>
                      </div>
                      <div className="playbook-section" style={{ marginTop: "0.65rem", paddingTop: "0.55rem", borderTop: "1px solid var(--border-subtle)" }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                          <strong style={{ fontSize: "0.78rem", fontWeight: 550 }}>ACE Playbook Rules</strong>
                          <span className="meta-stat">
                            {learningStates?.[friend.id]?.exemplar_count ?? 0} exemplars
                          </span>
                        </div>
                        <div style={{ display: "grid", gap: "0.3rem", maxHeight: 120, overflowY: "auto", marginBottom: "0.45rem" }}>
                          {(learningStates?.[friend.id]?.rules.length ?? 0) === 0 ? (
                            <p className="muted-copy" style={{ margin: 0, fontSize: "0.74rem" }}>
                              Rate replies with 👍 or 👎 to evolve {friend.name}'s local playbook.
                            </p>
                          ) : (
                            learningStates?.[friend.id]?.rules.map((rule) => (
                              <div key={rule.id} className="playbook-rule-row">
                                <span style={{ fontSize: "0.74rem", flex: 1 }}>{rule.rule_text}</span>
                                <span className="muted-copy" style={{ fontSize: "0.68rem" }}>
                                  +{rule.helpful_count}/-{rule.harmful_count}
                                </span>
                                {onDeletePlaybookRule && (
                                  <button
                                    type="button"
                                    className="btn-ghost"
                                    aria-label={`Remove rule ${rule.rule_text}`}
                                    style={{ padding: "0.12rem" }}
                                    onClick={() => onDeletePlaybookRule(friend.id, rule.id)}
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                )}
                              </div>
                            ))
                          )}
                        </div>
                        {onConsolidatePlaybook && (
                          <button
                            type="button"
                            className="btn-secondary"
                            style={{ width: "100%", fontSize: "0.75rem", padding: "0.32rem 0.6rem" }}
                            disabled={consolidatingAgent === friend.id}
                            onClick={async () => {
                              setConsolidatingAgent(friend.id);
                              try {
                                const msg = await onConsolidatePlaybook(friend.id);
                                if (typeof msg === "string" && msg) {
                                  setConsolidateNote(msg);
                                }
                              } finally {
                                setConsolidatingAgent(null);
                              }
                            }}
                          >
                            <RefreshCw
                              size={12}
                              className={consolidatingAgent === friend.id ? "icon-spin" : undefined}
                            />{" "}
                            Consolidate Playbook
                          </button>
                        )}
                        {consolidateNote && (
                          <p className="muted-copy" style={{ margin: "0.3rem 0 0", fontSize: "0.72rem" }}>
                            {consolidateNote}
                          </p>
                        )}
                      </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <AnimatePresence>
                    {openHistoryPane === pane.paneId && (
                      <motion.div
                        key={`history-menu-${pane.paneId}`}
                        initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: -4 }}
                        animate={reducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
                        exit={
                          reducedMotion
                            ? { opacity: 0, transition: { duration: 0.12 } }
                            : { opacity: 0, scale: 0.96, y: -3, transition: { duration: 0.12 } }
                        }
                        transition={{ type: "spring", bounce: 0, duration: 0.18 }}
                        className="popover-panel"
                        style={{ top: "calc(100% + 8px)", right: 0, width: 260, transformOrigin: "top right" }}
                      >
                      <div style={{ fontWeight: 650, fontSize: "0.84rem", marginBottom: "0.45rem" }}>
                        Recent Chats
                      </div>
                      {conversations.length === 0 ? (
                        <p className="muted-copy" style={{ margin: 0, fontSize: "0.78rem" }}>
                          No saved chats yet.
                        </p>
                      ) : (
                        <div style={{ display: "grid", gap: "0.3rem", maxHeight: 200, overflowY: "auto" }}>
                          {conversations.slice(0, 10).map((c) => (
                            <button
                              key={c.id}
                              type="button"
                              className="btn-secondary"
                              style={{
                                justifyContent: "flex-start",
                                fontSize: "0.78rem",
                                padding: "0.4rem 0.65rem",
                                display: "grid",
                                gap: "2px",
                                textAlign: "left",
                              }}
                              onClick={() => {
                                onLoadConversationInPane(pane.paneId, c.id);
                                setOpenHistoryPane(null);
                              }}
                            >
                              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: 500 }}>
                                {c.title}
                              </span>
                              {c.summary && (
                                <span className="muted-copy" style={{ fontSize: "0.7rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                  {c.summary}
                                </span>
                              )}
                            </button>
                          ))}
                        </div>
                      )}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </header>

              <PaneStream
                pane={pane}
                isAuto={isAuto}
                friend={friend}
                avatarCustomizations={avatarCustomizations}
                reducedMotion={reducedMotion}
                sharedNotes={sharedNotes}
                onPinMessage={(msgAvatar, content) => onPinMessage(msgAvatar, content)}
                onRateMessage={onRateMessage}
                onSendStarter={(s) => onSendInPane(pane.paneId, s)}
              />

              <form
                className="composer-wrap"
                onSubmit={(e) => {
                  e.preventDefault();
                  const trimmed = inputVal.trim();
                  if (!trimmed || pane.sending) return;
                  setPaneInputs((prev) => ({ ...prev, [pane.paneId]: "" }));
                  onTypingPulse(pane.paneId, false);
                  onSendInPane(pane.paneId, trimmed);
                }}
              >
                {autoPreview && (
                  <div className="auto-preview-pill">
                    <Compass size={12} strokeWidth={1.5} /> Will route to <strong>{getFriendProfile(autoPreview.avatarId).name}</strong> · {autoPreview.reason}
                  </div>
                )}
                <div className="composer-controls">
                  <QuickSwitcher
                    variant="compact"
                    ariaLabel={`Slash mode for ${isAuto ? "Auto" : friend.name}`}
                    title="Cycle companion slash mode"
                    reducedMotion={reducedMotion}
                    modeId={pane.behavior.mode}
                    onCycle={(nextId) => {
                      const nextMode = nextId as SlashMode;
                      const preset = SLASH_MODE_PRESETS[nextMode];
                      onChangePaneBehavior(pane.paneId, {
                        ...pane.behavior,
                        mode: nextMode,
                        directness: preset.directness,
                        proactivity: preset.proactivity,
                        recency_bias: preset.recency_bias,
                        rigor: preset.rigor,
                        model_tier: preset.model_tier,
                      });
                    }}
                    modes={[
                      { id: "think", label: "/think", icon: <Brain size={13} strokeWidth={1.6} /> },
                      { id: "brief", label: "/brief", icon: <Zap size={13} strokeWidth={1.6} /> },
                      { id: "deep", label: "/deep", icon: <Layers size={13} strokeWidth={1.6} /> },
                      { id: "ghost", label: "/ghost", icon: <Ghost size={13} strokeWidth={1.6} /> },
                    ]}
                  />
                  {onTogglePaneAutonomy && (
                    <button
                      type="button"
                      className={`toggle-chip ${pane.autonomousHandoffs !== false ? "active" : ""}`}
                      title="Allow friends to hand off sub-tasks to other specialists & write vault drafts"
                      aria-label={`Autonomous team handoffs for ${isAuto ? "Auto" : friend.name}`}
                      onClick={() => onTogglePaneAutonomy(pane.paneId)}
                    >
                      <Users size={13} strokeWidth={1.5} /> Auto Team
                    </button>
                  )}
                  {onTogglePaneVerify && (
                    <button
                      type="button"
                      className={`toggle-chip ${pane.verifyPass ? "active" : ""}`}
                      title="Run 1-pass Critique & Revise self-check before final answer (great for small local LLMs)"
                      aria-label={`Verify pass for ${isAuto ? "Auto" : friend.name}`}
                      onClick={() => onTogglePaneVerify(pane.paneId)}
                    >
                      <ShieldCheck size={13} strokeWidth={1.5} /> Verify
                    </button>
                  )}
                  {onCyclePaneWebMode && (
                    <QuickSwitcher
                      variant="compact"
                      ariaLabel={`Web access mode for ${isAuto ? "Auto" : friend.name}`}
                      title="Web context mode: Auto (weather, URLs, live queries), On (always search web), Off (local only)"
                      active={(pane.webMode ?? "auto") !== "off"}
                      reducedMotion={reducedMotion}
                      modeId={pane.webMode ?? "auto"}
                      onCycle={() => onCyclePaneWebMode(pane.paneId)}
                      modes={[
                        { id: "auto", label: "Web: Auto", icon: <Globe size={13} strokeWidth={1.5} /> },
                        { id: "on", label: "Web: On", icon: <Globe size={13} strokeWidth={1.5} /> },
                        { id: "off", label: "Web: Off", icon: <Globe size={13} strokeWidth={1.5} /> },
                      ]}
                    />
                  )}
                </div>
                <div className="composer-pill">
                  <button
                    type="button"
                    className="btn-ghost"
                    aria-label="Drop file into Context Drop Box"
                    onClick={onAttachFile}
                    style={{ padding: "0.3rem" }}
                  >
                    <Paperclip size={16} />
                  </button>
                  <textarea
                    className="composer-textarea"
                    rows={1}
                    placeholder={
                      isAuto
                        ? "Ask anything — SAKU picks the best friend for the job..."
                        : `Message ${friend.name}...`
                    }
                    value={inputVal}
                    onChange={(e) => {
                      const val = e.target.value;
                      setPaneInputs((prev) => ({ ...prev, [pane.paneId]: val }));
                      onTypingPulse(pane.paneId, val.trim().length > 0);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        const trimmed = inputVal.trim();
                        if (!trimmed || pane.sending) return;
                        setPaneInputs((prev) => ({ ...prev, [pane.paneId]: "" }));
                        onTypingPulse(pane.paneId, false);
                        onSendInPane(pane.paneId, trimmed);
                      }
                    }}
                  />
                  <button
                    type="submit"
                    className="btn-primary"
                    aria-label={isAuto ? "Send to Auto Crew" : `Send to ${friend.name}`}
                    disabled={pane.sending || !inputVal.trim()}
                    style={{ padding: "0.42rem 0.65rem" }}
                  >
                    <SendHorizontal size={16} />
                  </button>
                </div>
              </form>
            </section>
          );
        })}
      </div>

      {/* Ask All Broadcast Bar only in Split mode when 2+ panes are visible */}
      {layout === "split" && panes.length >= 2 && (
        <form
          className="broadcast-bar"
          onSubmit={(e) => {
            e.preventDefault();
            const trimmed = broadcastInput.trim();
            if (!trimmed) return;
            setBroadcastInput("");
            onBroadcastPrompt(trimmed);
          }}
        >
          <input
            className="field-input"
            placeholder={`Ask all ${panes.length} friends together (shared context active)...`}
            value={broadcastInput}
            onChange={(e) => setBroadcastInput(e.target.value)}
          />
          <button type="submit" className="btn-primary" disabled={!broadcastInput.trim()}>
            <SendHorizontal size={15} /> Ask All
          </button>
        </form>
      )}
    </div>
  );
};

interface PaneStreamProps {
  pane: AgentPaneState;
  isAuto: boolean;
  friend: ReturnType<typeof getFriendProfile>;
  avatarCustomizations: Record<AvatarId, AvatarCustomization>;
  reducedMotion: boolean;
  sharedNotes: SharedNote[];
  onPinMessage: (avatarId: AvatarId, content: string) => void;
  onRateMessage?: (
    paneId: string,
    promptText: string,
    responseText: string,
    rating: number,
    correctionNote?: string,
  ) => Promise<void>;
  onSendStarter: (prompt: string) => void;
}

const AUTO_STARTERS = [
  "Write a structured research report comparing my project notes.",
  "Brainstorm 5 playful naming ideas and a creative pitch.",
  "Turn my latest notes into a prioritized checklist with deadlines.",
];

const CollabThreadView: React.FC<{ turns: CollaborationTurn[]; defaultOpen?: boolean }> = ({
  turns,
  defaultOpen = false,
}) => {
  const [open, setOpen] = useState(defaultOpen);
  if (!turns || turns.length === 0) return null;
  return (
    <div className="collab-thread">
      <button
        type="button"
        className="btn-ghost"
        style={{ padding: "0.2rem 0.35rem", fontSize: "0.75rem", width: "100%", justifyContent: "space-between" }}
        onClick={() => setOpen((v) => !v)}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 600 }}>
          <Users size={13} /> Autonomous Team Chat ({turns.length} handoff{turns.length > 1 ? "s" : ""})
        </span>
        <span>{open ? "Hide" : "Show"}</span>
      </button>
      {open && (
        <div style={{ display: "grid", gap: "0.4rem", marginTop: "0.4rem" }}>
          {turns.map((turn, idx) => {
            const from = getFriendProfile(normalizeAvatarId(turn.from_avatar));
            const to = getFriendProfile(normalizeAvatarId(turn.to_avatar));
            return (
              <div key={idx} className="collab-turn-row">
                <div style={{ fontSize: "0.74rem", fontWeight: 550, marginBottom: "0.2rem" }}>
                  {from.name} → {to.name}
                </div>
                <div style={{ fontSize: "0.78rem" }}>
                  <MarkdownMessage text={turn.response} citations={[]} />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

const PaneStream: React.FC<PaneStreamProps> = ({
  pane,
  isAuto,
  friend,
  avatarCustomizations,
  reducedMotion,
  sharedNotes,
  onPinMessage,
  onRateMessage,
  onSendStarter,
}) => {
  const streamRef = useRef<HTMLDivElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const smoothText = useSmoothStream(pane.streamingText, pane.sending, reducedMotion);
  const [cycleIdx, setCycleIdx] = useState(0);
  const [feedbackStatus, setFeedbackStatus] = useState<Record<number, "up" | "down">>({});
  const [correctingMsgId, setCorrectingMsgId] = useState<number | null>(null);
  const [correctionText, setCorrectionText] = useState("");
  const [submittingFeedbackId, setSubmittingFeedbackId] = useState<number | null>(null);

  useEffect(() => {
    if (!pane.sending || !isAuto || pane.assignedAgentId) return;
    const timer = window.setInterval(() => {
      setCycleIdx((i) => (i + 1) % FRIENDS_CATALOG.length);
    }, 240);
    return () => window.clearInterval(timer);
  }, [pane.sending, isAuto, pane.assignedAgentId]);

  useEffect(() => {
    const el = streamRef.current;
    const nearBottom = !el || el.scrollHeight - el.scrollTop - el.clientHeight < 140;
    if (nearBottom && typeof endRef.current?.scrollIntoView === "function") {
      endRef.current.scrollIntoView({ behavior: pane.sending || reducedMotion ? "auto" : "smooth" });
    }
  }, [pane.messages.length, smoothText, pane.sending, reducedMotion]);

  return (
    <div ref={streamRef} className="chat-stream">
      {pane.messages.length === 0 && !pane.streamingText && (
        <div className="chat-empty">
          {!isAuto && (
            <div style={{ display: "flex", justifyContent: "center", marginBottom: "0.2rem" }}>
              <CharacterAvatar
                avatarId={pane.avatarId}
                customization={avatarCustomizations[pane.avatarId] ?? friend.defaultCustomization}
                state={pane.avatarState}
                reducedMotion={reducedMotion}
                size={68}
                interactive
                pokeable
                ariaLabel={`Nudge ${friend.name}`}
              />
            </div>
          )}
          <h2 className="section-title" style={{ fontSize: "1.18rem" }}>
            {isAuto ? "Auto-routed workspace" : friend.name}
          </h2>
          <p className="muted-copy" style={{ margin: 0, fontSize: "0.86rem" }}>
            {isAuto
              ? "Prompt without choosing a friend. SAKU assigns Ren for creative work, Nori for research & reports, Mika for planning, Kumo for quick answers, or Saku for everyday help."
              : friend.tagline}
          </p>
          <div className="starter-grid">
            {(isAuto ? AUTO_STARTERS : friend.starters).map((s) => (
              <button
                key={s}
                type="button"
                className="btn-secondary"
                style={{ fontSize: "0.8rem", padding: "0.45rem 0.8rem" }}
                onClick={() => onSendStarter(s)}
                disabled={pane.sending}
              >
                {s}
              </button>
            ))}
          </div>
        </div>
      )}

      {pane.messages.map((m, idx) => {
        const isPinned =
          m.role === "assistant" && sharedNotes.some((n) => n.content === m.content);
        const msgFriend = getFriendProfile((m.agent_id as AvatarId) || pane.avatarId);
        const prevUserMsg = [...pane.messages.slice(0, idx)]
          .reverse()
          .find((item) => item.role === "user");
        const promptText = prevUserMsg?.content ?? "";
        return (
          <div key={m.id} className={`bubble-row ${m.role}`}>
            {m.role === "assistant" && m.agent_id && isAuto && (
              <span className="pill">
                Auto-picked {msgFriend.name}
              </span>
            )}
            {m.role === "assistant" && m.collab_turns && m.collab_turns.length > 0 && (
              <CollabThreadView turns={m.collab_turns} />
            )}
            {m.role === "assistant" ? (
              <div
                className="assistant-msg-wrap"
                style={{ "--friend-tint": msgFriend.accentTint } as React.CSSProperties}
              >
                <div className="assistant-msg-avatar">
                  <CharacterAvatar
                    avatarId={msgFriend.id}
                    customization={avatarCustomizations[msgFriend.id] ?? msgFriend.defaultCustomization}
                    reducedMotion={true}
                    size={26}
                  />
                </div>
                <div className="bubble assistant">
                  <MarkdownMessage text={m.content} citations={m.citations} />
                </div>
              </div>
            ) : (
              <div className={`bubble ${m.role}`}>
                {m.content}
              </div>
            )}
            {m.role === "assistant" && m.vault_actions && m.vault_actions.length > 0 && (
              <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
                {m.vault_actions.map((va, idx) => (
                  <span key={idx} className="vault-action-chip">
                    Saved to context-vault/{va.bucket}: {va.title}
                  </span>
                ))}
              </div>
            )}
            {m.role === "assistant" && (
              <>
                <div className="bubble-actions">
                  <CopyConfirmButton
                    value={m.content}
                    copyText="Copy"
                    copiedText="Copied"
                    ariaLabel="Copy assistant reply"
                    reducedMotion={reducedMotion}
                    className="btn-ghost copy-confirm-btn"
                    style={{ padding: "0.15rem 0.45rem", fontSize: "0.72rem" }}
                  />
                  <button
                    type="button"
                    className={isPinned ? "btn-primary" : "btn-ghost"}
                    style={{ padding: "0.15rem 0.45rem", fontSize: "0.72rem" }}
                    onClick={() => onPinMessage(msgFriend.id, m.content)}
                  >
                    <Pin size={12} /> {isPinned ? "Pinned ✓" : "Pin to Context"}
                  </button>
                  {onRateMessage && (
                    <>
                      <button
                        type="button"
                        className={feedbackStatus[m.id] === "up" ? "btn-primary" : "btn-ghost"}
                        aria-label="Helpful reply"
                        style={{ padding: "0.15rem 0.45rem", fontSize: "0.72rem" }}
                        disabled={submittingFeedbackId === m.id}
                        onClick={async () => {
                          setSubmittingFeedbackId(m.id);
                          try {
                            await onRateMessage(pane.paneId, promptText, m.content, 1);
                            setFeedbackStatus((prev) => ({ ...prev, [m.id]: "up" }));
                            if (correctingMsgId === m.id) setCorrectingMsgId(null);
                          } finally {
                            setSubmittingFeedbackId(null);
                          }
                        }}
                      >
                        <ThumbsUp size={12} />
                      </button>
                      <button
                        type="button"
                        className={
                          feedbackStatus[m.id] === "down" || correctingMsgId === m.id
                            ? "btn-secondary"
                            : "btn-ghost"
                        }
                        aria-label="Improve reply"
                        style={{ padding: "0.15rem 0.45rem", fontSize: "0.72rem" }}
                        onClick={() => {
                          setCorrectingMsgId((cur) => (cur === m.id ? null : m.id));
                          setCorrectionText("");
                        }}
                      >
                        <ThumbsDown size={12} />
                      </button>
                    </>
                  )}
                </div>
                {correctingMsgId === m.id && onRateMessage && (
                  <div className="feedback-correction-bar">
                    <input
                      className="field-input"
                      style={{ fontSize: "0.76rem", padding: "0.3rem 0.55rem", flex: 1 }}
                      placeholder={`What should ${msgFriend.name} do differently?`}
                      value={correctionText}
                      onChange={(e) => setCorrectionText(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn-primary"
                      style={{ fontSize: "0.74rem", padding: "0.28rem 0.6rem" }}
                      disabled={submittingFeedbackId === m.id}
                      onClick={async () => {
                        setSubmittingFeedbackId(m.id);
                        try {
                          await onRateMessage(
                            pane.paneId,
                            promptText,
                            m.content,
                            -1,
                            correctionText.trim() || undefined,
                          );
                          setFeedbackStatus((prev) => ({ ...prev, [m.id]: "down" }));
                          setCorrectingMsgId(null);
                          setCorrectionText("");
                        } finally {
                          setSubmittingFeedbackId(null);
                        }
                      }}
                    >
                      Teach Rule
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        );
      })}

      {pane.sending && (
        <div className="bubble-row assistant">
          {pane.streamingCollabTurns.length > 0 && (
            <CollabThreadView turns={pane.streamingCollabTurns} defaultOpen />
          )}
          {(() => {
            const streamingFriend = isAuto
              ? pane.assignedAgentId
                ? getFriendProfile(pane.assignedAgentId)
                : FRIENDS_CATALOG[cycleIdx]
              : friend;
            const isSpeaking = pane.sending && Boolean(smoothText.trim());
            return (
              <>
                {isAuto && (
                  <span className="muted-copy" style={{ fontSize: "0.72rem", marginLeft: 34 }}>
                    {pane.assignedAgentId
                      ? streamingFriend.name
                      : `Routing · checking ${streamingFriend.name}...`}
                  </span>
                )}
                <div
                  className="assistant-msg-wrap"
                  style={{ "--friend-tint": streamingFriend.accentTint } as React.CSSProperties}
                >
                  <div className="assistant-msg-avatar">
                    <CharacterAvatar
                      avatarId={streamingFriend.id}
                      customization={
                        avatarCustomizations[streamingFriend.id] ?? streamingFriend.defaultCustomization
                      }
                      state={pane.avatarState}
                      talking={isSpeaking}
                      reducedMotion={reducedMotion}
                      size={26}
                    />
                  </div>
                  <div className="bubble assistant streaming-bubble">
                    {smoothText ? (
                      <div>
                        <MarkdownMessage text={smoothText} citations={pane.streamingCitations} />
                        <span className="md-stream-caret" aria-hidden="true" />
                      </div>
                    ) : (
                      <span className="muted-copy" style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem" }}>
                        <span className="typing-dots" aria-hidden="true">
                          <span />
                          <span />
                          <span />
                        </span>
                        {pane.searchingWeb
                          ? "Searching live web..."
                          : pane.verifying
                            ? "Running 1-pass self-critique & verify..."
                            : pane.avatarState === "retrieving"
                              ? "Checking your local vault..."
                              : isAuto && !pane.assignedAgentId
                                ? "Routing to the best companion..."
                                : streamingFriend.thinkingVerb}
                      </span>
                    )}
                  </div>
                </div>
              </>
            );
          })()}
        </div>
      )}

      {pane.errorMsg && (
        <div role="alert" className="pane-error">
          {pane.errorMsg}
        </div>
      )}

      <div ref={endRef} />
    </div>
  );
};
