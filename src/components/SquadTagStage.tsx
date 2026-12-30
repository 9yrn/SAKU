import React, { useState } from "react";
import { Sparkles, Users } from "lucide-react";
import { getFriendProfile, normalizeAvatarId } from "../avatars/friends";
import type { AvatarCustomization, AvatarId, CollaborationTurn } from "../types";
import { CharacterAvatar } from "./CharacterAvatar";
import { MarkdownMessage } from "./MarkdownMessage";

interface SquadTagStageProps {
  activeTags: CollaborationTurn[];
  completedTurns: CollaborationTurn[];
  avatarCustomizations: Record<AvatarId, AvatarCustomization>;
  reducedMotion: boolean;
  compact?: boolean;
  defaultOpen?: boolean;
}

function shortTask(raw: string, maxLen = 72): string {
  const clean = raw.replace(/\s+/g, " ").trim();
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

export const SquadTagStage: React.FC<SquadTagStageProps> = ({
  activeTags,
  completedTurns,
  avatarCustomizations,
  reducedMotion,
  compact = false,
  defaultOpen = false,
}) => {
  const [open, setOpen] = useState(defaultOpen);
  if (activeTags.length === 0 && completedTurns.length === 0) return null;

  const spriteSize = compact ? 28 : 34;

  const uniqueAgents = Array.from(
    new Set(
      completedTurns.flatMap((t) => [
        normalizeAvatarId(t.from_avatar),
        normalizeAvatarId(t.to_avatar),
      ]),
    ),
  );

  return (
    <div
      className={`squad-tag-shell ${compact ? "is-compact" : ""}`}
      data-reduced-motion={reducedMotion ? "true" : "false"}
    >
      {activeTags.length > 0 && (
        <div className="squad-tag-stage" role="status" aria-live="polite">
          {activeTags.map((tag, idx) => {
            const fromId = normalizeAvatarId(tag.from_avatar);
            const toId = normalizeAvatarId(tag.to_avatar);
            const from = getFriendProfile(fromId);
            const to = getFriendProfile(toId);
            const fromCustom = avatarCustomizations[fromId] ?? from.defaultCustomization;
            const toCustom = {
              ...(avatarCustomizations[toId] ?? to.defaultCustomization),
              expression: "focused" as const,
            };
            return (
              <div
                key={`${fromId}-${toId}-${idx}`}
                className={`squad-tag-row ${reducedMotion ? "no-motion" : ""}`}
              >
                <div className="squad-tag-actors">
                  <span className="squad-tag-from" title={from.name}>
                    <CharacterAvatar
                      avatarId={fromId}
                      customization={fromCustom}
                      state="generating"
                      reducedMotion={reducedMotion}
                      size={spriteSize}
                    />
                  </span>
                  <span className="squad-tag-burst" aria-hidden="true">
                    <Sparkles size={compact ? 13 : 15} strokeWidth={2} />
                  </span>
                  <span className="squad-tag-to" title={to.name}>
                    <CharacterAvatar
                      avatarId={toId}
                      customization={toCustom}
                      state="retrieving"
                      reducedMotion={reducedMotion}
                      size={spriteSize}
                    />
                  </span>
                </div>
                <div className="squad-tag-copy">
                  <span className="squad-tag-pill">
                    {tag.handoff ? "HANDOFF!" : "TAG! You're it"}
                  </span>
                  <span className="squad-tag-names">
                    <strong>{from.name}</strong> → <strong>{to.name}</strong>
                    {tag.depth && tag.depth > 0 ? (
                      <span className="squad-chain-badge">Chain</span>
                    ) : null}
                  </span>
                  {tag.request && (
                    <span className="squad-tag-task">{shortTask(tag.request, compact ? 52 : 76)}</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {completedTurns.length > 0 && (
        <div className="collab-thread">
          <button
            type="button"
            className="btn-ghost squad-feed-toggle"
            onClick={() => setOpen((v) => !v)}
          >
            <span className="squad-feed-title">
              <span className="squad-avatar-stack" aria-hidden="true">
                {uniqueAgents.slice(0, 4).map((id) => {
                  const prof = getFriendProfile(id);
                  return (
                    <span key={id} className="squad-avatar-chip">
                      <CharacterAvatar
                        avatarId={id}
                        customization={avatarCustomizations[id] ?? prof.defaultCustomization}
                        reducedMotion
                        size={18}
                      />
                    </span>
                  );
                })}
              </span>
              <Users size={13} /> Autonomous Team Chat ({completedTurns.length} handoff
              {completedTurns.length > 1 ? "s" : ""})
            </span>
            <span>{open ? "Hide" : "Show"}</span>
          </button>

          {open && (
            <div className="squad-feed-list">
              {completedTurns.map((turn, idx) => {
                const fromId = normalizeAvatarId(turn.from_avatar);
                const toId = normalizeAvatarId(turn.to_avatar);
                const from = getFriendProfile(fromId);
                const to = getFriendProfile(toId);
                return (
                  <div key={idx} className="collab-turn-row">
                    <div className="squad-turn-header">
                      <CharacterAvatar
                        avatarId={fromId}
                        customization={avatarCustomizations[fromId] ?? from.defaultCustomization}
                        reducedMotion
                        size={20}
                      />
                      <span className="squad-turn-arrow" aria-hidden="true">→</span>
                      <CharacterAvatar
                        avatarId={toId}
                        customization={avatarCustomizations[toId] ?? to.defaultCustomization}
                        reducedMotion
                        size={20}
                      />
                      <span className="squad-turn-label">
                        {from.name} → {to.name}
                      </span>
                      {turn.handoff && <span className="squad-chain-badge">Handoff</span>}
                      {turn.depth && turn.depth > 0 ? (
                        <span className="squad-chain-badge">Chain</span>
                      ) : null}
                    </div>
                    {turn.request && (
                      <div className="squad-turn-task">{shortTask(turn.request, 88)}</div>
                    )}
                    <div className="squad-turn-body">
                      <MarkdownMessage text={turn.response} citations={[]} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
