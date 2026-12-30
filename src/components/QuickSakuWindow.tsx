import React, { useEffect, useRef, useState } from "react";
import { MotionConfig } from "motion/react";
import { ArrowUpRight, ClipboardPaste, Compass, FolderPlus, SendHorizontal, X } from "lucide-react";
import { api } from "../bridge";
import {
  FRIENDS_CATALOG,
  applyFriendToBehavior,
  getFriendProfile,
  normalizeAvatarId,
} from "../avatars/friends";
import { useSmoothStream } from "../hooks/useSmoothStream";
import { applyThemeCssVars, resolveTheme } from "../themes/presets";
import {
  DEFAULT_AVATAR_CUSTOMIZATIONS,
  DEFAULT_UI_PREFS,
  isNonMacDesktop,
  type AvatarId,
  type BehaviorConfig,
  type ChatMessage,
  type CollaborationTurn,
  type RoutingConfig,
  type UiPrefs,
} from "../types";
import { CharacterAvatar } from "./CharacterAvatar";
import { MarkdownMessage } from "./MarkdownMessage";
import { SakuLogoMark } from "./SakuLogoMark";
import { SquadTagStage } from "./SquadTagStage";

const QUICK_BEHAVIOR: BehaviorConfig = {
  mode: "think",
  directness: 55,
  proactivity: 70,
  recency_bias: 60,
  rigor: 60,
  model_tier: "reasoning",
  temperature_override: null,
  max_tokens_override: null,
  reasoning_effort: "medium",
  avatar_id: "saku",
  personality_prompt: "",
};

export const QuickSakuWindow: React.FC = () => {
  const [uiPrefs, setUiPrefs] = useState<UiPrefs>(DEFAULT_UI_PREFS);
  const [behavior, setBehavior] = useState<BehaviorConfig>(QUICK_BEHAVIOR);
  const [routing, setRouting] = useState<RoutingConfig | null>(null);
  const [targetMode, setTargetMode] = useState<"auto" | AvatarId>("auto");
  const [prompt, setPrompt] = useState("");
  const [sending, setSending] = useState(false);
  const [streamText, setStreamText] = useState("");
  const [assignedId, setAssignedId] = useState<AvatarId | null>(null);
  const [searchingWeb, setSearchingWeb] = useState(false);
  const [activeCollabTags, setActiveCollabTags] = useState<CollaborationTurn[]>([]);
  const [collabTurns, setCollabTurns] = useState<CollaborationTurn[]>([]);
  const [lastMessage, setLastMessage] = useState<ChatMessage | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [clipboardText, setClipboardText] = useState<string | null>(null);
  const [clipboardMeta, setClipboardMeta] = useState<{ redacted: number; truncated: boolean } | null>(null);
  const convIdRef = useRef(`quick-${crypto.randomUUID()}`);

  useEffect(() => {
    api
      .getBootstrap()
      .then((boot) => {
        const rawPrefs = boot.ui_prefs ?? {};
        const merged: UiPrefs = {
          ...DEFAULT_UI_PREFS,
          ...rawPrefs,
          default_avatar: normalizeAvatarId(rawPrefs.default_avatar ?? DEFAULT_UI_PREFS.default_avatar),
          avatar_customizations: {
            ...DEFAULT_AVATAR_CUSTOMIZATIONS,
            ...(rawPrefs.avatar_customizations ?? {}),
          },
        };
        setUiPrefs(merged);
        setBehavior(boot.behavior);
        setRouting(boot.routing);
        applyThemeCssVars(
          resolveTheme(merged.active_theme, merged.custom_themes),
          merged.density,
          merged.mode_reactive_accent,
          boot.behavior.mode,
          merged.font_preset,
        );
      })
      .catch(() => {
        applyThemeCssVars(
          resolveTheme(DEFAULT_UI_PREFS.active_theme, DEFAULT_UI_PREFS.custom_themes),
          DEFAULT_UI_PREFS.density,
          DEFAULT_UI_PREFS.mode_reactive_accent,
          "think",
          DEFAULT_UI_PREFS.font_preset,
        );
      });
  }, []);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    api
      .onChatStream((ev) => {
        if (disposed || ev.conversation_id !== convIdRef.current) return;
        if (ev.state === "assigned" && ev.agent_id) {
          setAssignedId(normalizeAvatarId(ev.agent_id));
        } else if (ev.state === "searching_web") {
          setSearchingWeb(true);
        } else if (ev.state === "collab_start" && ev.collab_turn) {
          setActiveCollabTags((prev) => [...prev, ev.collab_turn!]);
        } else if (ev.state === "collab" && ev.collab_turn) {
          const done = ev.collab_turn;
          setActiveCollabTags((prev) =>
            prev.filter(
              (t) =>
                !(
                  t.from_avatar === done.from_avatar &&
                  t.to_avatar === done.to_avatar &&
                  t.request === done.request
                ),
            ),
          );
          setCollabTurns((prev) => [...prev, done]);
        } else if (ev.state === "done" || ev.state === "error") {
          setActiveCollabTags([]);
        } else if (ev.state === "delta" && ev.delta) {
          setSearchingWeb(false);
          setStreamText((prev) => prev + ev.delta);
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
        // Ignored outside desktop window
      });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        void api.toggleQuickWindow();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const smooth = useSmoothStream(streamText, sending, uiPrefs.reduced_motion);
  const activeAvatar: AvatarId =
    targetMode === "auto" ? (assignedId ?? uiPrefs.default_avatar) : targetMode;
  const activeFriend = getFriendProfile(activeAvatar);

  const attachClipboard = async () => {
    setStatusNote(null);
    let raw: string | undefined;
    try {
      raw = await navigator.clipboard?.readText();
    } catch {
      raw = undefined;
    }
    try {
      const res = await api.sanitizeClipboardContext(raw);
      if (res.blocked) {
        setClipboardText(null);
        setClipboardMeta(null);
        setStatusNote(res.reason || "Clipboard blocked by your privacy rules.");
        return;
      }
      setClipboardText(res.text);
      setClipboardMeta({ redacted: res.redacted_count, truncated: res.truncated });
    } catch (err) {
      setStatusNote(err instanceof Error ? err.message : String(err));
    }
  };

  const sendQuick = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = prompt.trim();
    if (!trimmed || sending) return;
    const attached = clipboardText;
    const composedPrompt = attached
      ? `[Clipboard Context]\n${attached}\n\n${trimmed}`
      : trimmed;
    setSending(true);
    setStreamText("");
    setAssignedId(null);
    setSearchingWeb(false);
    setActiveCollabTags([]);
    setCollabTurns([]);
    setLastMessage(null);
    setStatusNote(null);
    setClipboardText(null);
    setClipboardMeta(null);
    setPrompt("");

    const isAuto = targetMode === "auto";
    const effBehavior = isAuto ? behavior : applyFriendToBehavior(behavior, targetMode);
    const prov = routing?.default_provider;
    const mod = (prov ? routing?.selected_models[prov] : undefined) || routing?.default_model;

    try {
      const saved = await api.sendChatMessage(convIdRef.current, composedPrompt, effBehavior, {
        providerOverride: prov,
        modelOverride: mod,
        autoRoute: isAuto,
        autonomousHandoffs: uiPrefs.autonomous_handoffs,
        allowVaultWrites: uiPrefs.allow_vault_writes,
        webMode: "auto",
      });
      setLastMessage(saved);
    } catch (err) {
      setStatusNote(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  };

  return (
    <MotionConfig reducedMotion={uiPrefs.reduced_motion ? "always" : "user"}>
      <div className="quick-window-shell">
        <header className="quick-window-header" data-tauri-drag-region>
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
            <CharacterAvatar
              avatarId={activeAvatar}
              customization={uiPrefs.avatar_customizations[activeAvatar]}
              state={sending ? "generating" : "idle"}
              talking={sending && Boolean(smooth.trim())}
              reducedMotion={uiPrefs.reduced_motion}
              size={30}
            />
            <SakuLogoMark size={16} />
            <strong style={{ fontSize: "0.92rem", fontWeight: 550 }}>Quick SAKU</strong>
            <span className="pill">
              {targetMode === "auto" ? "Auto-routed" : activeFriend.name}
            </span>
          </div>
          <button
            type="button"
            className="btn-secondary"
            style={{ padding: "0.32rem 0.65rem", fontSize: "0.76rem" }}
            onClick={() => void api.openMainWindow()}
          >
            Open Full SAKU <ArrowUpRight size={13} />
          </button>
        </header>

        <div className="quick-friend-strip" role="tablist" aria-label="Quick SAKU Friend">
          <button
            type="button"
            className={`friend-tab ${targetMode === "auto" ? "active" : ""}`}
            onClick={() => setTargetMode("auto")}
          >
            <Compass size={14} strokeWidth={1.5} /> Auto
          </button>
          {FRIENDS_CATALOG.map((f) => (
            <button
              key={f.id}
              type="button"
              className={`friend-tab ${targetMode === f.id ? "active" : ""}`}
              onClick={() => setTargetMode(f.id)}
            >
              {f.name}
            </button>
          ))}
        </div>

        <form onSubmit={sendQuick} className="composer-pill">
          <input
            autoFocus
            className="composer-textarea"
            style={{ minHeight: "unset" }}
            placeholder="Ask Quick SAKU anything (Esc to hide)..."
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
          />
          <button
            type="button"
            className="btn-ghost"
            aria-label="Attach Clipboard"
            title="Attach sanitized clipboard text"
            disabled={sending}
            onClick={() => void attachClipboard()}
            style={{ padding: "0.35rem 0.55rem", fontSize: "0.75rem" }}
          >
            <ClipboardPaste size={14} /> Attach Clipboard
          </button>
          <button
            type="submit"
            className="btn-primary"
            aria-label="Send Quick Prompt"
            disabled={sending || !prompt.trim()}
            style={{ padding: "0.4rem 0.65rem" }}
          >
            <SendHorizontal size={15} />
          </button>
        </form>

        {clipboardText && (
          <div
            className="pill"
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "0.4rem",
              fontSize: "0.75rem",
              marginBottom: "0.45rem",
            }}
          >
            <span>
              Clipboard attached ({clipboardText.length} chars
              {clipboardMeta && clipboardMeta.redacted > 0
                ? `, ${clipboardMeta.redacted} secret${clipboardMeta.redacted === 1 ? "" : "s"} redacted`
                : ""}
              )
            </span>
            <button
              type="button"
              className="btn-ghost"
              aria-label="Clear Attached Clipboard"
              onClick={() => {
                setClipboardText(null);
                setClipboardMeta(null);
              }}
              style={{ padding: "0.1rem 0.25rem" }}
            >
              <X size={12} />
            </button>
          </div>
        )}

        <div className="quick-window-body">
          {assignedId && targetMode === "auto" && (
            <div className="auto-assign-banner" style={{ marginBottom: "0.5rem" }}>
              <Compass size={14} strokeWidth={1.5} /> Assigned to <strong>{getFriendProfile(assignedId).name}</strong>
            </div>
          )}

          {(activeCollabTags.length > 0 ||
            collabTurns.length > 0 ||
            (lastMessage?.collab_turns?.length ?? 0) > 0) && (
            <div style={{ marginBottom: "0.55rem" }}>
              <SquadTagStage
                activeTags={activeCollabTags}
                completedTurns={lastMessage?.collab_turns ?? collabTurns}
                avatarCustomizations={uiPrefs.avatar_customizations}
                reducedMotion={uiPrefs.reduced_motion}
                compact
                defaultOpen={sending}
              />
            </div>
          )}

          {sending && smooth ? (
            <div className="bubble assistant streaming-bubble" style={{ maxWidth: "100%" }}>
              <MarkdownMessage text={smooth} citations={[]} />
              <span className="md-stream-caret" aria-hidden="true" />
            </div>
          ) : sending ? (
            <p className="muted-copy" style={{ fontSize: "0.82rem" }}>
              {searchingWeb ? "Searching live web..." : activeFriend.thinkingVerb}
            </p>
          ) : lastMessage ? (
            <div className="bubble assistant" style={{ maxWidth: "100%" }}>
              <MarkdownMessage text={lastMessage.content} citations={lastMessage.citations} />
            </div>
          ) : (
            <p className="muted-copy" style={{ fontSize: "0.82rem", margin: 0 }}>
              Press <strong>{isNonMacDesktop() ? "Alt+Space" : "Option+Space"}</strong> or click the{" "}
              {isNonMacDesktop() ? "system tray" : "menu bar"} icon anytime for instant help or quick notes.
            </p>
          )}

          {statusNote && (
            <div role="status" className="pane-error" style={{ marginTop: "0.5rem" }}>
              {statusNote}
            </div>
          )}
        </div>

        <footer className="quick-window-footer">
          <button
            type="button"
            className="btn-ghost"
            style={{ fontSize: "0.76rem" }}
            disabled={!prompt.trim()}
            onClick={async () => {
              const text = prompt.trim();
              if (!text) return;
              await api.captureDailyNote("Quick Capture", text, "inbox");
              setPrompt("");
              setStatusNote("Saved to context-vault/inbox");
            }}
          >
            <FolderPlus size={13} /> Save Input to Inbox
          </button>
          <span className="muted-copy" style={{ fontSize: "0.72rem" }}>
            Esc to hide
          </span>
        </footer>
      </div>
    </MotionConfig>
  );
};
