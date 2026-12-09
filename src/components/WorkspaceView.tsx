import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Check,
  Columns2,
  Copy,
  History,
  Layers,
  LayoutList,
  Paperclip,
  Pin,
  Plus,
  SendHorizontal,
  SlidersHorizontal,
  Sparkles,
  Sprout,
  Trash2,
  Users,
  X,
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
  type WorkspaceLayout,
} from "../types";
import { CharacterAvatar } from "./CharacterAvatar";
import { LocalContextMenu } from "./LocalContextMenu";
import { MarkdownMessage } from "./MarkdownMessage";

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
  const [copiedMsgId, setCopiedMsgId] = useState<number | null>(null);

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
              className={`tab-pill auto-tab ${activeTabId === "auto" ? "active" : ""}`}
              onClick={() => onSelectTab("auto")}
            >
              <Sparkles size={14} /> Auto
              {autoPane.sending && <span className="live-dot" />}
            </button>

            {panes.map((p) => {
              const f = getFriendProfile(p.avatarId);
              const g = growthFor(p.avatarId);
              const isSelected = activeTabId === p.paneId;
              return (
                <div key={p.paneId} className={`tab-pill-wrap ${isSelected ? "active" : ""}`}>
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

          return (
            <section
              key={pane.paneId}
              className="agent-pane"
              aria-label={isAuto ? "Auto agent pane" : `${friend.name} agent pane`}
            >
              <header className="pane-header">
                <div style={{ display: "flex", alignItems: "center", gap: "0.65rem", minWidth: 0, position: "relative" }}>
                  {isAuto ? (
                    <div className="auto-badge-avatar">
                      <Sparkles size={18} />
                    </div>
                  ) : (
                    <CharacterAvatar
                      avatarId={pane.avatarId}
                      customization={custom}
                      state={pane.avatarState}
                      reducedMotion={reducedMotion}
                      size={42}
                      interactive
                      ariaLabel={`${friend.name} avatar controls`}
                      onClick={() =>
                        setOpenFriendMenuPane((cur) => (cur === pane.paneId ? null : pane.paneId))
                      }
                    />
                  )}

                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
                      <strong style={{ fontSize: "0.96rem" }}>
                        {isAuto ? "Auto Crew" : `${friend.name} ${friend.emoji}`}
                      </strong>
                      <span className="muted-copy" style={{ fontSize: "0.75rem" }}>
                        {isAuto ? "Picks the right friend for every task" : friend.role}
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
                        initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: -4 }}
                        animate={reducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
                        exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: -4 }}
                        transition={{ type: "spring", bounce: 0, duration: 0.2 }}
                        className="popover-panel"
                        style={{ top: "calc(100% + 8px)", left: 0 }}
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

                <div style={{ display: "flex", alignItems: "center", gap: "0.3rem", position: "relative" }}>
                  {onTogglePaneAutonomy && (
                    <button
                      type="button"
                      className={pane.autonomousHandoffs !== false ? "btn-primary" : "pill"}
                      title="Allow friends to hand off sub-tasks to other specialists & write vault drafts"
                      aria-label={`Autonomous team handoffs for ${isAuto ? "Auto" : friend.name}`}
                      style={{ cursor: "pointer", padding: "0.22rem 0.55rem", fontSize: "0.72rem" }}
                      onClick={() => onTogglePaneAutonomy(pane.paneId)}
                    >
                      <Users size={12} /> Auto Team
                    </button>
                  )}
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

                  {openGrowthPane === pane.paneId && !isAuto && (
                    <div className="popover-panel" style={{ top: "calc(100% + 8px)", right: 0, width: 320 }}>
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
                            No learned habits yet — say "Remember that..." or teach one below!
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
                    </div>
                  )}

                  {openHistoryPane === pane.paneId && (
                    <div
                      className="popover-panel"
                      style={{ top: "calc(100% + 8px)", right: 0, width: 260 }}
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
                              style={{ justifyContent: "flex-start", fontSize: "0.78rem", padding: "0.4rem 0.65rem" }}
                              onClick={() => {
                                onLoadConversationInPane(pane.paneId, c.id);
                                setOpenHistoryPane(null);
                              }}
                            >
                              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                {c.title}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </header>

              <PaneStream
                pane={pane}
                isAuto={isAuto}
                friend={friend}
                avatarCustomizations={avatarCustomizations}
                reducedMotion={reducedMotion}
                sharedNotes={sharedNotes}
                copiedMsgId={copiedMsgId}
                onCopyMessage={async (m) => {
                  try {
                    await navigator.clipboard?.writeText(m.content);
                  } catch {
                    // Ignore in headless tests
                  }
                  setCopiedMsgId(m.id);
                  window.setTimeout(() => setCopiedMsgId(null), 1500);
                }}
                onPinMessage={(msgAvatar, content) => onPinMessage(msgAvatar, content)}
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
                    <Sparkles size={12} /> Will route to <strong>{getFriendProfile(autoPreview.avatarId).name}</strong> · {autoPreview.reason}
                  </div>
                )}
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
  copiedMsgId: number | null;
  onCopyMessage: (m: ChatMessage) => void;
  onPinMessage: (avatarId: AvatarId, content: string) => void;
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
                <div style={{ fontSize: "0.74rem", fontWeight: 650, marginBottom: "0.2rem" }}>
                  {from.emoji} {from.name} → {to.emoji} {to.name}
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
  copiedMsgId,
  onCopyMessage,
  onPinMessage,
  onSendStarter,
}) => {
  const endRef = useRef<HTMLDivElement | null>(null);
  const smoothText = useSmoothStream(pane.streamingText, pane.sending, reducedMotion);
  const [cycleIdx, setCycleIdx] = useState(0);

  useEffect(() => {
    if (!pane.sending || !isAuto || pane.assignedAgentId) return;
    const timer = window.setInterval(() => {
      setCycleIdx((i) => (i + 1) % FRIENDS_CATALOG.length);
    }, 240);
    return () => window.clearInterval(timer);
  }, [pane.sending, isAuto, pane.assignedAgentId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth" });
  }, [pane.messages.length, smoothText, reducedMotion]);

  return (
    <div className="chat-stream">
      {pane.messages.length === 0 && !pane.streamingText && (
        <div className="chat-empty">
          <h2 className="section-title" style={{ fontSize: "1.22rem" }}>
            {isAuto ? "✨ Just ask — we'll route it!" : `Hang out with ${friend.name} ${friend.emoji}`}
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

      {pane.messages.map((m) => {
        const isPinned =
          m.role === "assistant" && sharedNotes.some((n) => n.content === m.content);
        const msgFriend = getFriendProfile((m.agent_id as AvatarId) || pane.avatarId);
        return (
          <div key={m.id} className={`bubble-row ${m.role}`}>
            {m.role === "assistant" && m.agent_id && isAuto && (
              <span className="pill" style={{ fontSize: "0.72rem", padding: "0.15rem 0.5rem" }}>
                Auto-picked {msgFriend.name} {msgFriend.emoji}
              </span>
            )}
            {m.role === "assistant" && m.collab_turns && m.collab_turns.length > 0 && (
              <CollabThreadView turns={m.collab_turns} />
            )}
            <div className={`bubble ${m.role}`}>
              {m.role === "assistant" ? (
                <MarkdownMessage text={m.content} citations={m.citations} />
              ) : (
                m.content
              )}
            </div>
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
              <div className="bubble-actions">
                <button
                  type="button"
                  className="btn-ghost"
                  style={{ padding: "0.15rem 0.45rem", fontSize: "0.72rem" }}
                  onClick={() => onCopyMessage(m)}
                >
                  {copiedMsgId === m.id ? <Check size={12} /> : <Copy size={12} />}
                  {copiedMsgId === m.id ? "Copied" : "Copy"}
                </button>
                <button
                  type="button"
                  className={isPinned ? "btn-primary" : "btn-ghost"}
                  style={{ padding: "0.15rem 0.45rem", fontSize: "0.72rem" }}
                  onClick={() => onPinMessage(msgFriend.id, m.content)}
                >
                  <Pin size={12} /> {isPinned ? "Pinned ✓" : "Pin to Context"}
                </button>
              </div>
            )}
          </div>
        );
      })}

      {pane.sending && (
        <div className="bubble-row assistant">
          {isAuto && (
            <motion.div
              key={pane.assignedAgentId ?? "picking"}
              initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: 6 }}
              animate={reducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
              transition={{ type: "spring", stiffness: 360, damping: 24 }}
              className="auto-assign-banner"
            >
              {(() => {
                const candidate = pane.assignedAgentId
                  ? getFriendProfile(pane.assignedAgentId)
                  : FRIENDS_CATALOG[cycleIdx];
                return (
                  <>
                    <CharacterAvatar
                      avatarId={candidate.id}
                      customization={avatarCustomizations[candidate.id]}
                      state={pane.assignedAgentId ? "generating" : "retrieving"}
                      reducedMotion={reducedMotion}
                      size={26}
                    />
                    <span>
                      {pane.assignedAgentId ? (
                        <>
                          Assigned to <strong>{candidate.name} {candidate.emoji}</strong>
                          {pane.assignedReason ? ` — ${pane.assignedReason}` : ""}
                        </>
                      ) : (
                        <>Choosing specialist… checking {candidate.name}</>
                      )}
                    </span>
                  </>
                );
              })()}
            </motion.div>
          )}
          {pane.streamingCollabTurns.length > 0 && (
            <CollabThreadView turns={pane.streamingCollabTurns} defaultOpen />
          )}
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
                {pane.avatarState === "retrieving"
                  ? "Checking your local vault..."
                  : isAuto
                    ? "Picking the best friend & thinking..."
                    : friend.thinkingVerb}
              </span>
            )}
          </div>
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
