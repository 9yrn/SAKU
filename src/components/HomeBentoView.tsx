import React, { useMemo, useState } from "react";
import {
  ArrowUpDown,
  Command,
  Compass,
  FolderOpen,
  KeyRound,
  MessageSquarePlus,
  Search,
  StickyNote,
  Trash2,
} from "lucide-react";
import { FRIENDS_CATALOG, getFriendProfile } from "../avatars/friends";
import {
  SLASH_MODE_PRESETS,
  type AgentGrowth,
  type AvatarCustomization,
  type AvatarId,
  type ConversationSummary,
  type DocumentSummary,
  type IndexStats,
  type ProviderId,
  type RoutingConfig,
} from "../types";
import { CharacterAvatar } from "./CharacterAvatar";
import { QuickSwitcher } from "./QuickSwitcher";

interface HomeBentoViewProps {
  userName: string;
  activeFriendId: AvatarId;
  avatarCustomizations: Record<AvatarId, AvatarCustomization>;
  agentGrowth: AgentGrowth[];
  reducedMotion: boolean;
  routing: RoutingConfig;
  stats: IndexStats;
  documents?: DocumentSummary[];
  conversations: ConversationSummary[];
  onNewChat: () => void;
  onQuickAutoAsk: (prompt: string) => void;
  onQuickFriendAsk?: (avatarId: AvatarId, prompt: string) => void;
  onOpenFriendChat: (avatarId: AvatarId) => void;
  onOpenConversation: (id: string) => void;
  onDeleteConversation: (id: string) => void;
  onGoSettings: (tab?: "ai" | "friends" | "appearance" | "benchmarks") => void;
  onQuickDropNote: () => void;
  onGoVault?: () => void;
  onOpenSearch?: () => void;
  onQuickCaptureNoteText?: (text: string) => Promise<void>;
}

type SessionBucketLabel = "Today" | "Yesterday" | "This Week" | "Earlier";

const PROVIDER_CARDS: Array<{ id: ProviderId; label: string }> = [
  { id: "local", label: "Built-in AI" },
  { id: "ollama", label: "Ollama" },
  { id: "gemini", label: "Google (agy)" },
  { id: "openai", label: "ChatGPT (codex)" },
  { id: "anthropic", label: "Claude (claude)" },
];

function normalizeTimestampMs(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return Date.now();
  return raw < 1e12 ? raw * 1000 : raw;
}

function startOfLocalDayMs(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function formatSessionTime(updatedAt: number): string {
  const ms = normalizeTimestampMs(updatedAt);
  const d = new Date(ms);
  const todayStart = startOfLocalDayMs(new Date());
  if (ms >= todayStart) {
    return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
}

function groupSessionsByTime(
  conversations: ConversationSummary[],
): Array<{ label: SessionBucketLabel; items: ConversationSummary[] }> {
  const now = new Date();
  const todayStart = startOfLocalDayMs(now);
  const yesterdayStart = todayStart - 86_400_000;
  const weekStart = todayStart - 6 * 86_400_000;

  const buckets: Record<SessionBucketLabel, ConversationSummary[]> = {
    Today: [],
    Yesterday: [],
    "This Week": [],
    Earlier: [],
  };

  for (const conv of conversations.slice(0, 18)) {
    const ts = normalizeTimestampMs(conv.updated_at);
    if (ts >= todayStart) {
      buckets.Today.push(conv);
    } else if (ts >= yesterdayStart) {
      buckets.Yesterday.push(conv);
    } else if (ts >= weekStart) {
      buckets["This Week"].push(conv);
    } else {
      buckets.Earlier.push(conv);
    }
  }

  return (["Today", "Yesterday", "This Week", "Earlier"] as SessionBucketLabel[])
    .filter((label) => buckets[label].length > 0)
    .map((label) => ({ label, items: buckets[label] }));
}

function greetingForHour(hour: number): string {
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

const TRIVIAL_GREETING_RE =
  /^(hi+|hey+|hello+|yo+|sup+|test|testing|ok|okay|thanks|thank you|new chat|new session)(\s+(saku+|mika+|ren+|nori+|kumo+))?[!?.…]*$/i;

function isSubstantiveSession(conv: ConversationSummary): boolean {
  const title = conv.title.trim();
  const summary = conv.summary?.trim() ?? "";
  if (!title || TRIVIAL_GREETING_RE.test(title)) {
    return false;
  }
  if (conv.message_count !== undefined) {
    if (conv.message_count < 2) return false;
    if (conv.message_count < 4 && title.length < 12 && summary.length < 36) {
      return false;
    }
  }
  return true;
}

export const HomeBentoView: React.FC<HomeBentoViewProps> = ({
  userName,
  activeFriendId,
  avatarCustomizations,
  agentGrowth,
  reducedMotion,
  routing,
  stats,
  documents = [],
  conversations,
  onNewChat,
  onQuickAutoAsk,
  onQuickFriendAsk,
  onOpenFriendChat,
  onOpenConversation,
  onDeleteConversation,
  onGoSettings,
  onQuickDropNote,
  onGoVault,
  onOpenSearch,
  onQuickCaptureNoteText,
}) => {
  const [askTarget, setAskTarget] = useState<"auto" | AvatarId>("auto");
  const [barMode, setBarMode] = useState<"ask" | "note">("ask");
  const [sessionFilter, setSessionFilter] = useState("");
  const [sessionSort, setSessionSort] = useState<"recent" | "active">("recent");
  const [captureNotice, setCaptureNotice] = useState<string | null>(null);

  const greeting = greetingForHour(new Date().getHours());
  const friend = getFriendProfile(activeFriendId);
  const targetFriend = askTarget === "auto" ? null : getFriendProfile(askTarget);
  const hasEnabledProvider = routing.enabled_providers.length > 0;

  const meaningfulSessions = useMemo(
    () => conversations.filter(isSubstantiveSession),
    [conversations],
  );

  const filteredSessions = useMemo(() => {
    const q = sessionFilter.trim().toLowerCase();
    const list = q
      ? meaningfulSessions.filter(
          (c) =>
            c.title.toLowerCase().includes(q) ||
            (c.summary ?? "").toLowerCase().includes(q),
        )
      : meaningfulSessions;
    if (sessionSort === "active") {
      return [...list].sort(
        (a, b) => (b.message_count ?? 0) - (a.message_count ?? 0) || b.updated_at - a.updated_at,
      );
    }
    return list;
  }, [meaningfulSessions, sessionFilter, sessionSort]);

  const sessionGroups = useMemo(
    () => groupSessionsByTime(filteredSessions),
    [filteredSessions],
  );

  const askPlaceholder = targetFriend
    ? `Ask ${targetFriend.name} about your vault`
    : "Ask across your vault...";

  return (
    <div className="home-studio-grid">
      {/* Left Rail: The Squad Bench + Quick Actions */}
      <aside className="home-left-rail" aria-label="Companions and quick actions">
        <section className="bento-card studio-rail-card">
          <div className="studio-rail-head">
            <span className="studio-section-label">The Squad Bench</span>
            <button
              type="button"
              className="btn-ghost"
              style={{ fontSize: "0.75rem", padding: "2px 6px" }}
              onClick={() => onGoSettings("friends")}
            >
              + Customize
            </button>
          </div>
          <div className="squad-bench-list">
            {FRIENDS_CATALOG.map((f) => {
              const g = agentGrowth.find((x) => x.avatar_id === f.id);
              const lvl = g?.level ?? 1;
              const isSelected = f.id === activeFriendId;
              return (
                <button
                  key={f.id}
                  type="button"
                  className={`squad-bench-row ${isSelected ? "active" : ""}`}
                  style={{ "--friend-tint": f.accentTint } as React.CSSProperties}
                  onClick={() => onOpenFriendChat(f.id)}
                >
                  <CharacterAvatar
                    avatarId={f.id}
                    customization={avatarCustomizations[f.id]}
                    reducedMotion={reducedMotion}
                    size={36}
                  />
                  <div className="squad-bench-meta">
                    <div className="squad-bench-name">
                      <span>{f.name}</span>
                      {isSelected && <span className="meta-stat squad-active-tag">Active</span>}
                    </div>
                    <div className="muted-copy squad-bench-role">
                      Lv. {lvl} · {f.role}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        <section className="bento-card studio-rail-card">
          <span className="studio-section-label">Quick Actions</span>
          <div className="quick-actions-list">
            <button type="button" className="btn-primary quick-action-btn" onClick={onNewChat}>
              <MessageSquarePlus size={15} strokeWidth={1.6} /> Open Workspace
            </button>
            <button type="button" className="btn-secondary quick-action-btn" onClick={onQuickDropNote}>
              <StickyNote size={15} strokeWidth={1.6} /> Quick Capture Note
            </button>
            <button
              type="button"
              className="btn-ghost quick-action-link"
              onClick={onGoVault ?? onQuickDropNote}
            >
              <FolderOpen size={14} strokeWidth={1.6} /> Browse Vault ({stats.doc_count} Docs)
            </button>
            <button
              type="button"
              className="btn-ghost quick-action-link"
              onClick={onOpenSearch ?? onNewChat}
            >
              <Command size={14} strokeWidth={1.6} /> Command Center
            </button>
          </div>
        </section>
      </aside>

      {/* Center Stage: Greeting Hero + QuickSwitcher Ask Bar + Recent Sessions */}
      <div className="home-center-stage">
        {!hasEnabledProvider && (
          <section className="desk-alert-banner">
            <div style={{ display: "flex", alignItems: "center", gap: "0.65rem" }}>
              <KeyRound size={17} style={{ color: "var(--accent)", flexShrink: 0 }} />
              <div>
                <strong>No AI provider connected yet</strong>
                <div className="muted-copy" style={{ fontSize: "0.8rem" }}>
                  Enable Built-in Local AI, Ollama, or connect your AI subscription in Settings.
                </div>
              </div>
            </div>
            <button type="button" className="btn-primary" onClick={() => onGoSettings("ai")}>
              Connect AI Provider
            </button>
          </section>
        )}

        <header className="bento-card desk-hero-card">
          <div className="desk-hero-row">
            <CharacterAvatar
              avatarId={activeFriendId}
              customization={avatarCustomizations[activeFriendId]}
              reducedMotion={reducedMotion}
              size={58}
              interactive
              pokeable
              ariaLabel="Customize starter friend"
              onClick={() => onGoSettings("friends")}
            />
            <div style={{ minWidth: 0 }}>
              <h1 className="display-title">
                {greeting}, {userName || "there"}
              </h1>
              <p className="desk-hero-meta">
                {userName ? `${userName}'s Desk` : "SAKU Desk"} · {friend.name} ({friend.role}) ·{" "}
                <span className="meta-stat">
                  {stats.doc_count} docs · {stats.chunk_count} chunks
                </span>
              </p>
            </div>
          </div>
        </header>

        <section className="desk-ask-surface">
          <QuickSwitcher
            variant="bar"
            reducedMotion={reducedMotion}
            modeId={barMode}
            onModeChange={(nextId) => setBarMode(nextId as "ask" | "note")}
            submitLabelForMode={(id) =>
              id === "note"
                ? "Save Note"
                : targetFriend
                  ? `Ask ${targetFriend.name}`
                  : "Ask Auto"
            }
            modes={[
              {
                id: "ask",
                label: "Ask Vault",
                icon: <Compass size={16} strokeWidth={1.6} />,
                placeholder: askPlaceholder,
              },
              {
                id: "note",
                label: "Quick Note",
                icon: <StickyNote size={16} strokeWidth={1.6} />,
                placeholder: "Capture a quick note directly into your inbox...",
              },
            ]}
            onSubmit={async (modeId, text) => {
              if (modeId === "note" && onQuickCaptureNoteText) {
                await onQuickCaptureNoteText(text);
                setCaptureNotice("Saved note to your Vault inbox.");
                return;
              }
              if (askTarget === "auto" || !onQuickFriendAsk) {
                onQuickAutoAsk(text);
              } else {
                onQuickFriendAsk(askTarget, text);
              }
            }}
          />

          {barMode === "ask" && (
            <div className="desk-target-strip" role="group" aria-label="Choose who answers">
              <button
                type="button"
                className={`desk-target-chip ${askTarget === "auto" ? "active" : ""}`}
                aria-pressed={askTarget === "auto"}
                onClick={() => setAskTarget("auto")}
              >
                <Compass size={14} strokeWidth={1.5} /> Auto
              </button>
              {FRIENDS_CATALOG.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={`desk-target-chip ${askTarget === f.id ? "active" : ""}`}
                  style={{ "--friend-tint": f.accentTint } as React.CSSProperties}
                  aria-pressed={askTarget === f.id}
                  onClick={() => setAskTarget(f.id)}
                >
                  <CharacterAvatar
                    avatarId={f.id}
                    customization={avatarCustomizations[f.id]}
                    reducedMotion={true}
                    size={14}
                  />
                  <span>{f.name}</span>
                </button>
              ))}
            </div>
          )}

          {captureNotice && (
            <div className="muted-copy" style={{ padding: "6px 14px", fontSize: "0.78rem" }} role="status">
              {captureNotice}
            </div>
          )}
        </section>

        <section className="desk-sessions" aria-label="Recent Sessions">
          <div className="desk-sessions-head">
            <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
              <h2 className="section-title">Recent Sessions</h2>
              <span className="meta-stat">({filteredSessions.length})</span>
            </div>
            <div className="session-toolbar">
              <div className="session-search-wrap">
                <Search size={13} strokeWidth={1.6} aria-hidden="true" />
                <input
                  type="search"
                  className="session-search-input"
                  placeholder="Search sessions..."
                  aria-label="Search sessions"
                  value={sessionFilter}
                  onChange={(e) => setSessionFilter(e.target.value)}
                />
              </div>
              <button
                type="button"
                className="btn-secondary session-sort-btn"
                onClick={() =>
                  setSessionSort((s) => (s === "recent" ? "active" : "recent"))
                }
              >
                <ArrowUpDown size={13} /> {sessionSort === "recent" ? "Newest" : "Most active"}
              </button>
            </div>
          </div>

          {sessionGroups.length === 0 ? (
            <p className="desk-sessions-empty">
              {sessionFilter.trim()
                ? "No matching sessions found."
                : "No saved sessions yet. Meaningful conversations appear here once you get going."}
            </p>
          ) : (
            sessionGroups.map((group) => (
              <div key={group.label} className="session-group">
                <div className="session-group-label">{group.label}</div>
                <div className="session-list">
                  {group.items.map((c) => {
                    const summaryText =
                      c.summary?.trim() ||
                      `${SLASH_MODE_PRESETS[c.mode]?.label ?? c.mode} · ${formatSessionTime(c.updated_at)}`;
                    const msgCountLabel =
                      c.message_count && c.message_count > 0 ? ` · ${c.message_count} msgs` : "";
                    const convFriend = c.agent_id
                      ? getFriendProfile(c.agent_id as AvatarId)
                      : null;
                    return (
                      <div key={c.id} className="session-row">
                        <button
                          type="button"
                          className="btn-ghost session-row-main"
                          onClick={() => onOpenConversation(c.id)}
                        >
                          <span className="session-title">{c.title}</span>
                          <span className="session-summary">{summaryText}</span>
                        </button>
                        <div className="session-row-meta">
                          {convFriend && (
                            <span className="pill session-agent-pill">{convFriend.name}</span>
                          )}
                          <span className="meta-stat">
                            /{c.mode}
                            {msgCountLabel}
                          </span>
                          <button
                            type="button"
                            className="btn-ghost session-delete-btn"
                            aria-label={`Delete ${c.title}`}
                            onClick={() => onDeleteConversation(c.id)}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </section>
      </div>

      {/* Right Rail: Real Vault Overview + Connected Providers */}
      <aside className="home-right-rail" aria-label="Vault overview and providers">
        <section className="bento-card studio-rail-card">
          <span className="studio-section-label">Vault Overview</span>
          <div className="vault-overview-metrics">
            <div className="vault-metric-tile">
              <strong className="tabular-stat">{stats.doc_count}</strong>
              <span className="muted-copy">Documents</span>
            </div>
            <div className="vault-metric-tile">
              <strong className="tabular-stat">{stats.chunk_count}</strong>
              <span className="muted-copy">Chunks</span>
            </div>
            <div className="vault-metric-tile">
              <strong className="tabular-stat" style={{ color: "#22c55e" }}>Online</strong>
              <span className="muted-copy">Local Index</span>
            </div>
          </div>

          <span className="studio-section-label" style={{ marginTop: 4 }}>Recent Files</span>
          {(() => {
            const userDocs = documents.filter(
              (d) =>
                !/^index(\.md)?$/i.test(d.title.trim()) &&
                !d.path_or_ref.toLowerCase().includes("/personas/") &&
                !d.path_or_ref.toLowerCase().includes("/05-agents/"),
            );
            const recentDocs = (userDocs.length > 0 ? userDocs : documents).slice(0, 4);
            if (recentDocs.length === 0) {
              return (
                <p className="muted-copy" style={{ margin: 0, fontSize: "0.78rem" }}>
                  No files indexed yet. Drop notes in Vault or Sources.
                </p>
              );
            }
            return (
              <div className="recent-files-list">
                {recentDocs.map((doc) => (
                  <button
                    key={doc.id}
                    type="button"
                    className="btn-ghost recent-file-row"
                    onClick={onGoVault ?? onQuickDropNote}
                  >
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {doc.title}
                    </span>
                  </button>
                ))}
              </div>
            );
          })()}
        </section>

        <section className="bento-card studio-rail-card">
          <span className="studio-section-label">Connected Providers</span>
          <div className="provider-pill-grid">
            {PROVIDER_CARDS.map((p) => {
              const active = routing.enabled_providers.includes(p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  className={`provider-status-tile ${active ? "active" : ""}`}
                  onClick={() => onGoSettings("ai")}
                >
                  <span>{p.label}</span>
                  <span className="meta-stat">{active ? "Active" : "Off"}</span>
                </button>
              );
            })}
          </div>
        </section>
      </aside>
    </div>
  );
};
