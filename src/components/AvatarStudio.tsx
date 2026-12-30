import React, { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ChevronDown, Shuffle, SlidersHorizontal } from "lucide-react";
import { AVATAR_BG_SWATCHES, FRIENDS_CATALOG, getFriendProfile } from "../avatars/friends";
import type {
  AvatarCustomization,
  AvatarExpression,
  AvatarEyewear,
  AvatarId,
  AvatarShape,
} from "../types";
import { CharacterAvatar } from "./CharacterAvatar";

interface AvatarStudioProps {
  activeFriendId: AvatarId;
  customizations: Record<AvatarId, AvatarCustomization>;
  reducedMotion?: boolean;
  compact?: boolean;
  onSelectFriend: (id: AvatarId) => void;
  onChangeCustomization: (id: AvatarId, next: AvatarCustomization) => void;
}

const EXPRESSIONS: Array<{ id: AvatarExpression; label: string }> = [
  { id: "default", label: "Calm" },
  { id: "happy", label: "Happy" },
  { id: "wink", label: "Wink" },
  { id: "focused", label: "Focused" },
];

const EYEWEAR_OPTIONS: Array<{ id: AvatarEyewear; label: string }> = [
  { id: "auto", label: "Signature" },
  { id: "none", label: "None" },
  { id: "round", label: "Round" },
  { id: "square", label: "Square" },
];

const SHAPES: Array<{ id: AvatarShape; label: string }> = [
  { id: "squircle", label: "Squircle" },
  { id: "circle", label: "Circle" },
  { id: "card", label: "Card" },
];

export const AvatarStudio: React.FC<AvatarStudioProps> = ({
  activeFriendId,
  customizations,
  reducedMotion = false,
  compact = false,
  onSelectFriend,
  onChangeCustomization,
}) => {
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const activeProfile = getFriendProfile(activeFriendId);
  const current: AvatarCustomization =
    customizations[activeFriendId] ?? activeProfile.defaultCustomization;

  const updateCurrent = (patch: Partial<AvatarCustomization>) => {
    onChangeCustomization(activeFriendId, {
      ...current,
      characterId: activeFriendId,
      ...patch,
    });
  };

  const shuffleLook = () => {
    const exp = EXPRESSIONS[Math.floor(Math.random() * EXPRESSIONS.length)].id;
    const eye = EYEWEAR_OPTIONS[Math.floor(Math.random() * EYEWEAR_OPTIONS.length)].id;
    const shp = SHAPES[Math.floor(Math.random() * SHAPES.length)].id;
    const bgChoices = AVATAR_BG_SWATCHES.filter((s) => s.value !== "transparent");
    const bg = bgChoices[Math.floor(Math.random() * bgChoices.length)].value;
    updateCurrent({ expression: exp, eyewear: eye, shape: shp, bgColor: bg, flair: !current.flair });
  };

  const customizationControls = (
    <div className="studio-custom-grid">
      <div>
        <div className="studio-label">Expression</div>
        <div className="segmented-row">
          {EXPRESSIONS.map((e) => (
            <button
              key={e.id}
              type="button"
              className={`seg-btn ${current.expression === e.id ? "active" : ""}`}
              onClick={() => updateCurrent({ expression: e.id })}
            >
              {e.label}
            </button>
          ))}
        </div>
      </div>

      <div>
        <div className="studio-label">Shape</div>
        <div className="segmented-row">
          {SHAPES.map((s) => (
            <button
              key={s.id}
              type="button"
              aria-label={`Shape ${s.label}`}
              className={`seg-btn ${current.shape === s.id ? "active" : ""}`}
              onClick={() => updateCurrent({ shape: s.id })}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      <div>
        <div className="studio-label">Eyewear & Flair</div>
        <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap", alignItems: "center" }}>
          <div className="segmented-row" style={{ flex: "1 1 220px", whiteSpace: "nowrap" }}>
            {EYEWEAR_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`seg-btn ${current.eyewear === opt.id ? "active" : ""}`}
                onClick={() => updateCurrent({ eyewear: opt.id })}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className={current.flair ? "btn-primary" : "btn-secondary"}
            style={{ padding: "0.34rem 0.72rem", fontSize: "0.78rem", flexShrink: 0 }}
            onClick={() => updateCurrent({ flair: !current.flair })}
          >
            Flair: {current.flair ? "On" : "Off"}
          </button>
        </div>
      </div>

      <div>
        <div className="studio-label">Background</div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem", flexWrap: "wrap" }}>
          <div className="swatch-row">
            {AVATAR_BG_SWATCHES.map((sw) => {
              const active = current.bgColor === sw.value;
              const isTrans = sw.value === "transparent";
              return (
                <button
                  key={sw.value}
                  type="button"
                  aria-label={`Background ${sw.value}`}
                  title={sw.label}
                  className={`bg-swatch ${active ? "active" : ""} ${isTrans ? "transparent" : ""}`}
                  style={!isTrans ? { backgroundColor: sw.value } : undefined}
                  onClick={() => updateCurrent({ bgColor: sw.value })}
                />
              );
            })}
          </div>
          {compact && (
            <button
              type="button"
              className="btn-secondary"
              aria-label="Shuffle look"
              style={{ padding: "0.34rem 0.72rem", fontSize: "0.78rem" }}
              onClick={shuffleLook}
            >
              <Shuffle size={13} /> Shuffle
            </button>
          )}
        </div>
      </div>
    </div>
  );

  if (compact) {
    return (
      <div className="studio-onboarding-wrap">
        <div className="studio-hero-card">
          <CharacterAvatar
            avatarId={activeFriendId}
            customization={current}
            state="idle"
            reducedMotion={reducedMotion}
            pokeable
            showStatusDot={false}
            size={104}
          />
          <div className="studio-hero-copy">
            <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
              <strong style={{ fontSize: "1.12rem", letterSpacing: "-0.015em" }}>
                {activeProfile.name}
              </strong>
              <span className="pill" style={{ fontSize: "0.74rem", padding: "0.14rem 0.55rem" }}>
                {activeProfile.role}
              </span>
            </div>
            <p className="muted-copy" style={{ margin: 0, fontSize: "0.86rem" }}>
              {activeProfile.tagline}
            </p>
            <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap", marginTop: "0.2rem" }}>
              {activeProfile.traits.map((trait) => (
                <span key={trait} className="trait-tag">
                  {trait}
                </span>
              ))}
            </div>
          </div>
        </div>

        <div className="studio-friend-grid">
          {FRIENDS_CATALOG.map((friend) => {
            const selected = friend.id === activeFriendId;
            const friendCustom = customizations[friend.id] ?? friend.defaultCustomization;
            return (
              <button
                key={friend.id}
                type="button"
                aria-label={`Select ${friend.name}`}
                className={`studio-friend-tile ${selected ? "selected" : ""}`}
                onClick={() => onSelectFriend(friend.id)}
              >
                <CharacterAvatar
                  avatarId={friend.id}
                  customization={friendCustom}
                  reducedMotion={true}
                  showStatusDot={false}
                  size={44}
                />
                <span style={{ fontSize: "0.8rem", fontWeight: 600 }}>{friend.name}</span>
              </button>
            );
          })}
        </div>

        <div style={{ display: "flex", justifyContent: "center" }}>
          <button
            type="button"
            className="btn-ghost"
            aria-expanded={customizeOpen}
            style={{ fontSize: "0.8rem" }}
            onClick={() => setCustomizeOpen((v) => !v)}
          >
            <SlidersHorizontal size={13} />
            {customizeOpen ? "Hide look options" : "Customize look (optional)"}
            <ChevronDown
              size={13}
              style={{
                transform: customizeOpen ? "rotate(180deg)" : "rotate(0deg)",
                transition: "transform 160ms var(--ease-out)",
              }}
            />
          </button>
        </div>

        <AnimatePresence initial={false}>
          {customizeOpen && (
            <motion.div
              key="onboarding-customize"
              initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.98, y: -4 }}
              animate={reducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
              exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.98, y: -4 }}
              transition={{ type: "spring", bounce: 0, duration: 0.3 }}
              className="studio-disclosure-panel"
            >
              {customizationControls}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    );
  }

  return (
    <div className="studio-grid">
      <div className="studio-stage">
        <div className="studio-preview-box">
          <CharacterAvatar
            avatarId={activeFriendId}
            customization={current}
            state="idle"
            reducedMotion={reducedMotion}
            pokeable
            showStatusDot={false}
            size={140}
          />
        </div>

        <div className="studio-identity">
          <strong style={{ fontSize: "1.06rem", letterSpacing: "-0.015em" }}>
            {activeProfile.name}
          </strong>
          <span className="muted-copy" style={{ fontSize: "0.8rem" }}>
            {activeProfile.role}
          </span>
          <p className="muted-copy" style={{ margin: "0.2rem 0 0", fontSize: "0.82rem" }}>
            {activeProfile.tagline}
          </p>
        </div>

        <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap", justifyContent: "center" }}>
          {activeProfile.traits.map((trait) => (
            <span key={trait} className="trait-tag">
              {trait}
            </span>
          ))}
        </div>

        <button
          type="button"
          className="btn-secondary"
          aria-label="Shuffle look"
          onClick={shuffleLook}
          style={{ padding: "0.42rem 0.9rem", fontSize: "0.82rem" }}
        >
          <Shuffle size={14} /> Shuffle Look
        </button>
      </div>

      <div className="studio-controls">
        <div>
          <div className="studio-label">Friends (5 Companions)</div>
          <div className="studio-friend-grid">
            {FRIENDS_CATALOG.map((friend) => {
              const selected = friend.id === activeFriendId;
              const friendCustom = customizations[friend.id] ?? friend.defaultCustomization;
              return (
                <button
                  key={friend.id}
                  type="button"
                  aria-label={`Select ${friend.name}`}
                  className={`studio-friend-tile ${selected ? "selected" : ""}`}
                  onClick={() => onSelectFriend(friend.id)}
                >
                  <CharacterAvatar
                    avatarId={friend.id}
                    customization={friendCustom}
                    reducedMotion={true}
                    showStatusDot={false}
                    size={42}
                  />
                  <span style={{ fontSize: "0.78rem", fontWeight: 600 }}>{friend.name}</span>
                </button>
              );
            })}
          </div>
        </div>

        {customizationControls}
      </div>
    </div>
  );
};
