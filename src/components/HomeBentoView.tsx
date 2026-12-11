import React, { useState } from "react";
import {
  FolderPlus,
  KeyRound,
  MessageSquarePlus,
  RefreshCw,
  SendHorizontal,
  Sparkles,
  Sprout,
  StickyNote,
  Trash2,
} from "lucide-react";
import { FRIENDS_CATALOG, getFriendProfile } from "../avatars/friends";
import type {
  AgentGrowth,
  AvatarCustomization,
  AvatarId,
  ConversationSummary,
  IndexStats,
  RoutingConfig,
} from "../types";
import { CharacterAvatar } from "./CharacterAvatar";

interface HomeBentoViewProps {
  userName: string;
  activeFriendId: AvatarId;
  avatarCustomizations: Record<AvatarId, AvatarCustomization>;
  agentGrowth: AgentGrowth[];
  reducedMotion: boolean;
  routing: RoutingConfig;
  stats: IndexStats;
  conversations: ConversationSummary[];
  onNewChat: () => void;
  onQuickAutoAsk: (prompt: string) => void;
  onOpenFriendChat: (avatarId: AvatarId) => void;
  onOpenConversation: (id: string) => void;
  onDeleteConversation: (id: string) => void;
  onGoSources: () => void;
  onGoSettings: (tab?: "ai" | "friends" | "appearance" | "benchmarks") => void;
  onResync: () => void;
  onQuickDropNote: () => void;
  onDropTextOrFiles: (text: string, files: FileList | null) => void;
  syncing: boolean;
}

function greetingForHour(hour: number): string {
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

export const HomeBentoView: React.FC<HomeBentoViewProps> = ({
  userName,
  activeFriendId,
  avatarCustomizations,
  agentGrowth,
  reducedMotion,
  routing,
  stats,
  conversations,
  onNewChat,
  onQuickAutoAsk,
  onOpenFriendChat,
  onOpenConversation,
  onDeleteConversation,
  onGoSources,
  onGoSettings,
  onResync,
  onQuickDropNote,
  onDropTextOrFiles,
  syncing,
}) => {
  const [dropActive, setDropActive] = useState(false);
  const [quickPrompt, setQuickPrompt] = useState("");
  const greeting = greetingForHour(new Date().getHours());
  const friend = getFriendProfile(activeFriendId);
  const hasEnabledProvider = routing.enabled_providers.length > 0;

  return (
    <div className="bento-grid">
      {!hasEnabledProvider && (
        <section className="bento-card span-12" style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "0.65rem" }}>
            <KeyRound size={18} style={{ color: "var(--accent)" }} />
            <div>
              <strong>No AI provider connected yet</strong>
              <div className="muted-copy" style={{ fontSize: "0.82rem" }}>
                Enable Local Ollama or paste an OpenAI, Anthropic, or Gemini key to chat with Saku & Friends.
              </div>
            </div>
          </div>
          <button type="button" className="btn-primary" onClick={() => onGoSettings("ai")}>
            Connect AI Provider
          </button>
        </section>
      )}

      <section className="bento-card hero">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "1rem" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "1rem" }}>
            <CharacterAvatar
              avatarId={activeFriendId}
              customization={avatarCustomizations[activeFriendId]}
              reducedMotion={reducedMotion}
              size={66}
              interactive
              pokeable
              ariaLabel="Customize starter friend"
              onClick={() => onGoSettings("friends")}
            />
            <div>
              <span className="pill" style={{ marginBottom: "0.45rem" }}>
                <Sparkles size={12} /> Cosmic Local Vault · {friend.name} ({friend.role})
              </span>
              <h1 className="display-title">
                {greeting}, {userName || "Friend"}!
              </h1>
              <p className="muted-copy" style={{ margin: "0.3rem 0 0" }}>
                {stats.doc_count} local docs indexed across {stats.chunk_count} chunks — ready for the crew.
              </p>
            </div>
          </div>

          <div style={{ display: "flex", gap: "0.55rem", flexWrap: "wrap" }}>
            <button type="button" className="btn-primary" onClick={onNewChat}>
              <MessageSquarePlus size={16} /> Open Workspace
            </button>
            <button type="button" className="btn-secondary" onClick={onResync} disabled={syncing}>
              <RefreshCw size={15} className={syncing ? "icon-spin" : undefined} />{" "}
              {syncing ? "Syncing..." : "Resync Vault"}
            </button>
          </div>
        </div>

        {/* Friendless Auto-Ask Bar right on Home */}
        <form
          className="home-auto-ask"
          onSubmit={(e) => {
            e.preventDefault();
            const trimmed = quickPrompt.trim();
            if (!trimmed) return;
            setQuickPrompt("");
            onQuickAutoAsk(trimmed);
          }}
        >
          <Sparkles size={16} style={{ color: "var(--accent)", flexShrink: 0 }} />
          <input
            className="home-auto-input"
            placeholder="Ask anything — SAKU will auto-pick the right friend for the task..."
            value={quickPrompt}
            onChange={(e) => setQuickPrompt(e.target.value)}
          />
          <button type="submit" className="btn-primary" disabled={!quickPrompt.trim()} style={{ padding: "0.42rem 0.8rem" }}>
            <SendHorizontal size={14} /> Ask Auto
          </button>
        </form>
      </section>

      {/* Playful Friend Squad Showcase */}
      <section className="bento-card span-12">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 className="section-title">Saku & Friends Crew</h2>
          <button type="button" className="btn-ghost" onClick={() => onGoSettings("friends")}>
            Customize & Read Profiles →
          </button>
        </div>
        <div className="squad-grid">
          {FRIENDS_CATALOG.map((f, idx) => {
            const g = agentGrowth.find((x) => x.avatar_id === f.id);
            const lvl = g?.level ?? 1;
            const xp = g?.xp ?? 0;
            return (
              <button
                key={f.id}
                type="button"
                className="squad-card"
                style={{ "--stagger-idx": idx } as React.CSSProperties}
                onClick={() => onOpenFriendChat(f.id)}
              >
                <span className="squad-card-inner">
                  <CharacterAvatar
                    avatarId={f.id}
                    customization={avatarCustomizations[f.id]}
                    reducedMotion={reducedMotion}
                    size={48}
                  />
                  <div style={{ textAlign: "left", minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: "0.9rem" }}>
                      {f.name} {f.emoji}
                    </div>
                    <div className="muted-copy" style={{ fontSize: "0.75rem" }}>
                      {f.role}
                    </div>
                    <div style={{ marginTop: "0.25rem", display: "inline-flex", alignItems: "center", gap: 4, fontSize: "0.72rem", color: "var(--accent)", fontWeight: 600 }}>
                      <Sprout size={12} /> Lv.{lvl} · {xp} XP
                    </div>
                  </div>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="bento-card span-7">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 className="section-title">Quick Actions</h2>
          <span className="muted-copy">Local-first & private</span>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "0.65rem" }}>
          <button type="button" className="btn-secondary" style={{ justifyContent: "flex-start", padding: "0.75rem" }} onClick={onNewChat}>
            <MessageSquarePlus size={16} /> Open Tabbed Chat
          </button>
          <button type="button" className="btn-secondary" style={{ justifyContent: "flex-start", padding: "0.75rem" }} onClick={onGoSources}>
            <FolderPlus size={16} /> Connect Apps & Folders
          </button>
          <button type="button" className="btn-secondary" style={{ justifyContent: "flex-start", padding: "0.75rem" }} onClick={() => onGoSettings("friends")}>
            <Sparkles size={16} /> Avatar Studio
          </button>
          <button type="button" className="btn-secondary" style={{ justifyContent: "flex-start", padding: "0.75rem" }} onClick={onQuickDropNote}>
            <StickyNote size={16} /> Quick Capture Note
          </button>
        </div>
      </section>

      <section className="bento-card span-5">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 className="section-title">Watched Folders</h2>
          <button type="button" className="btn-ghost" onClick={onGoSources}>
            Manage
          </button>
        </div>
        {stats.watched_folders.length === 0 ? (
          <div className="drop-card" style={{ borderRadius: 14, padding: "0.9rem" }}>
            <p className="muted-copy" style={{ margin: "0 0 0.5rem" }}>
              No Markdown or Obsidian folders linked yet.
            </p>
            <button type="button" className="btn-secondary" onClick={onGoSources}>
              <FolderPlus size={15} /> Add Folder
            </button>
          </div>
        ) : (
          <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: "0.45rem" }}>
            {stats.watched_folders.map((folder) => (
              <li
                key={folder}
                style={{
                  padding: "0.5rem 0.7rem",
                  borderRadius: 10,
                  background: "var(--bg-card-muted)",
                  fontSize: "0.82rem",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
                title={folder}
              >
                {folder}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="bento-card span-7">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 className="section-title">Recent Conversations</h2>
          <span className="muted-copy">{conversations.length} total</span>
        </div>
        {conversations.length === 0 ? (
          <p className="muted-copy" style={{ margin: 0 }}>
            No conversations yet. Ask anything above or open a friend tab to get started!
          </p>
        ) : (
          <div style={{ display: "grid", gap: "0.45rem" }}>
            {conversations.slice(0, 6).map((c) => (
              <div
                key={c.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "0.5rem",
                  padding: "0.5rem 0.75rem",
                  borderRadius: 12,
                  background: "var(--bg-card-muted)",
                }}
              >
                <button
                  type="button"
                  className="btn-ghost"
                  style={{ flex: 1, justifyContent: "flex-start", padding: 0, color: "var(--text-primary)" }}
                  onClick={() => onOpenConversation(c.id)}
                >
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {c.title}
                  </span>
                </button>
                <span className="pill">/{c.mode}</span>
                <button
                  type="button"
                  className="btn-ghost"
                  aria-label={`Delete ${c.title}`}
                  onClick={() => onDeleteConversation(c.id)}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <section
        className={`bento-card span-5 drop-card ${dropActive ? "active" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDropActive(true);
        }}
        onDragLeave={() => setDropActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDropActive(false);
          const text = e.dataTransfer.getData("text/plain");
          onDropTextOrFiles(text, e.dataTransfer.files);
        }}
      >
        <h2 className="section-title">+ Context Drop Box</h2>
        <p className="muted-copy" style={{ margin: 0 }}>
          Drag and drop `.md`, `.txt`, `.pdf`, `.csv`, or `.json` files anywhere onto this window to index them into your local vault.
        </p>
        <button type="button" className="btn-secondary" onClick={onQuickDropNote}>
          <StickyNote size={15} /> Paste Text or Pick File
        </button>
      </section>
    </div>
  );
};
