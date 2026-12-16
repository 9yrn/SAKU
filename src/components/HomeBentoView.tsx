import React, { useState } from "react";
import {
  Compass,
  FolderPlus,
  KeyRound,
  MessageSquarePlus,
  RefreshCw,
  SendHorizontal,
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
  onQuickFriendAsk?: (avatarId: AvatarId, prompt: string) => void;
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
  onQuickFriendAsk,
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
  const [askTarget, setAskTarget] = useState<"auto" | AvatarId>("auto");
  const greeting = greetingForHour(new Date().getHours());
  const friend = getFriendProfile(activeFriendId);
  const targetFriend = askTarget === "auto" ? null : getFriendProfile(askTarget);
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

      {/* Zone 1: Companion Hero Stage */}
      <section className="bento-card desk-hero span-12">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "1rem" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "1rem" }}>
            <CharacterAvatar
              avatarId={activeFriendId}
              customization={avatarCustomizations[activeFriendId]}
              reducedMotion={reducedMotion}
              size={76}
              interactive
              pokeable
              ariaLabel="Customize starter friend"
              onClick={() => onGoSettings("friends")}
            />
            <div>
              <h1 className="display-title">
                {userName ? `${userName}'s Desk` : "SAKU Desk"}
              </h1>
              <p className="muted-copy" style={{ margin: "4px 0 0" }}>
                {greeting} · {friend.name} · {friend.role} ·{" "}
                <span className="meta-stat">
                  {stats.doc_count} docs · {stats.chunk_count} chunks
                </span>
              </p>
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn-primary" onClick={onNewChat}>
              <MessageSquarePlus size={16} strokeWidth={1.5} /> Open Workspace
            </button>
            <button type="button" className="btn-secondary" onClick={onQuickDropNote}>
              <StickyNote size={16} strokeWidth={1.5} /> Quick Capture Note
            </button>
          </div>
        </div>

        {/* Inline Target Selector + Squad Ask Bar */}
        <div className="desk-ask-block">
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
                  size={16}
                />
                <span>{f.name}</span>
              </button>
            ))}
          </div>

          <form
            className="home-auto-ask"
            onSubmit={(e) => {
              e.preventDefault();
              const trimmed = quickPrompt.trim();
              if (!trimmed) return;
              setQuickPrompt("");
              if (askTarget === "auto" || !onQuickFriendAsk) {
                onQuickAutoAsk(trimmed);
              } else {
                onQuickFriendAsk(askTarget, trimmed);
              }
            }}
          >
            <Compass size={16} strokeWidth={1.5} style={{ color: "var(--text-muted)", flexShrink: 0 }} />
            <input
              className="home-auto-input"
              placeholder={
                targetFriend
                  ? `Ask ${targetFriend.name} about your vault`
                  : "Ask across your vault"
              }
              value={quickPrompt}
              onChange={(e) => setQuickPrompt(e.target.value)}
            />
            <button type="submit" className="btn-primary" disabled={!quickPrompt.trim()} style={{ padding: "6px 12px" }}>
              <SendHorizontal size={14} strokeWidth={1.5} />{" "}
              {targetFriend ? `Ask ${targetFriend.name}` : "Ask Auto"}
            </button>
          </form>
        </div>
      </section>

      {/* Zone 2: Tactile Squad Bench */}
      <section className="bento-card span-12">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 className="section-title">The Squad Bench</h2>
          <button type="button" className="btn-ghost" onClick={() => onGoSettings("friends")}>
            Customize &amp; Read Profiles →
          </button>
        </div>
        <div className="squad-grid">
          {FRIENDS_CATALOG.map((f, idx) => {
            const g = agentGrowth.find((x) => x.avatar_id === f.id);
            const lvl = g?.level ?? 1;
            const xp = g?.xp ?? 0;
            const xpPct = Math.max(8, xp % 100);
            return (
              <button
                key={f.id}
                type="button"
                className="squad-card"
                style={{ "--stagger-idx": idx, "--friend-tint": f.accentTint } as React.CSSProperties}
                onClick={() => onOpenFriendChat(f.id)}
              >
                <span className="squad-card-inner">
                  <span className="squad-stage">
                    <CharacterAvatar
                      avatarId={f.id}
                      customization={avatarCustomizations[f.id]}
                      reducedMotion={reducedMotion}
                      size={52}
                    />
                  </span>
                  <div style={{ textAlign: "left", minWidth: 0, width: "100%" }}>
                    <div style={{ fontWeight: 500, fontSize: "0.92rem" }}>
                      {f.name}
                    </div>
                    <div className="muted-copy" style={{ fontSize: "0.74rem" }}>
                      {f.role}
                    </div>
                    <div className="meta-stat" style={{ marginTop: 4 }}>
                      Lv.{lvl} · {xp} XP
                    </div>
                    <div className="xp-bar-track" aria-hidden="true">
                      <span className="xp-bar-fill" style={{ width: `${xpPct}%` }} />
                    </div>
                  </div>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Zone 3: 2-Column Desk Split — Recent Chats & Unified Context Tray */}
      <section className="bento-card span-7">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 className="section-title">Recent Conversations</h2>
          <span className="meta-stat">{conversations.length} total</span>
        </div>
        {conversations.length === 0 ? (
          <p className="muted-copy" style={{ margin: 0 }}>
            No conversations yet — ask above or pick a companion
          </p>
        ) : (
          <div style={{ display: "grid", gap: "0.45rem" }}>
            {conversations.slice(0, 6).map((c) => (
              <div
                key={c.id}
                className="recent-conv-row"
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
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <h2 className="section-title">Local Context Tray</h2>
          <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
            <button type="button" className="btn-ghost" onClick={onResync} disabled={syncing}>
              <RefreshCw
                size={14}
                strokeWidth={1.5}
                className={syncing ? "icon-spin" : undefined}
              />{" "}
              {syncing ? "Syncing" : "Resync Vault"}
            </button>
            <button type="button" className="btn-ghost" onClick={onGoSources}>
              Manage
            </button>
          </div>
        </div>
        <p className="muted-copy" style={{ margin: 0, fontSize: "0.82rem" }}>
          Drop `.md`, `.txt`, `.pdf`, `.csv`, or `.json` files anywhere onto SAKU to index them into your local vault.
        </p>
        <button type="button" className="btn-secondary" onClick={onQuickDropNote}>
          <StickyNote size={15} strokeWidth={1.5} /> Paste Text or Pick File
        </button>

        <hr className="hairline-sep" />

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ fontWeight: 500, fontSize: "0.82rem" }}>Watched Folders</span>
          <span className="meta-stat">{stats.watched_folders.length} linked</span>
        </div>
        {stats.watched_folders.length === 0 ? (
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}>
            <span className="muted-copy" style={{ fontSize: "0.78rem" }}>
              No Markdown or Obsidian folders linked yet.
            </span>
            <button type="button" className="btn-secondary" style={{ padding: "0.35rem 0.65rem", fontSize: "0.78rem" }} onClick={onGoSources}>
              <FolderPlus size={14} /> Add Folder
            </button>
          </div>
        ) : (
          <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: "0.38rem" }}>
            {stats.watched_folders.slice(0, 4).map((folder) => (
              <li
                key={folder}
                style={{
                  padding: "0.42rem 0.65rem",
                  borderRadius: 8,
                  background: "var(--bg-card-muted)",
                  fontSize: "0.8rem",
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
    </div>
  );
};
