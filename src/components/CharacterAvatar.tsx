import React, { useEffect, useRef, useState } from "react";
import type { AvatarCustomization, AvatarId, AvatarState } from "../types";
import { DEFAULT_AVATAR_CUSTOMIZATIONS } from "../types";
import { PIXEL_QUIPS, PixelSprite } from "../avatars/pixelSprites";

interface CharacterAvatarProps {
  avatarId: AvatarId;
  customization?: AvatarCustomization;
  state?: AvatarState;
  talking?: boolean;
  reducedMotion?: boolean;
  size?: number;
  interactive?: boolean;
  pokeable?: boolean;
  showStatusDot?: boolean;
  onClick?: () => void;
  ariaLabel?: string;
}

export const CharacterAvatar: React.FC<CharacterAvatarProps> = ({
  avatarId,
  customization,
  state = "idle",
  talking,
  reducedMotion = false,
  size = 44,
  interactive = false,
  pokeable = false,
  showStatusDot = true,
  onClick,
  ariaLabel,
}) => {
  const cfg = customization ?? DEFAULT_AVATAR_CUSTOMIZATIONS[avatarId];
  const isTalking = Boolean(talking);
  const bgColor = cfg.bgColor ?? "transparent";
  const isTransparent = bgColor === "transparent";
  const isDarkBg = bgColor === "#1E1B4B" || bgColor === "#0F172A";
  const radius =
    cfg.shape === "circle"
      ? "9999px"
      : cfg.shape === "card"
        ? Math.round(size * 0.16)
        : Math.round(size * 0.28);

  const motionClass = reducedMotion
    ? ""
    : `avatar-motion-active avatar-state-${state}`;

  const statusColor =
    state === "error"
      ? "var(--warning)"
      : state === "retrieving" || state === "generating"
        ? "var(--accent)"
        : state === "drop_active"
          ? "var(--vault-accent)"
          : "#22c55e";

  const [pokeCount, setPokeCount] = useState(0);
  const [poked, setPoked] = useState(false);
  const [quipVisible, setQuipVisible] = useState(false);
  const pokeTimerRef = useRef<number | null>(null);
  const quipTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (pokeTimerRef.current !== null) window.clearTimeout(pokeTimerRef.current);
      if (quipTimerRef.current !== null) window.clearTimeout(quipTimerRef.current);
    };
  }, []);

  const quips = PIXEL_QUIPS[avatarId] ?? PIXEL_QUIPS.saku;
  const activeQuip =
    pokeCount > 0 ? quips[(pokeCount - 1) % quips.length] : "";

  const handleTrigger = () => {
    if (pokeable) {
      setPokeCount((n) => n + 1);
      setPoked(true);
      setQuipVisible(true);
      if (pokeTimerRef.current !== null) window.clearTimeout(pokeTimerRef.current);
      if (quipTimerRef.current !== null) window.clearTimeout(quipTimerRef.current);
      pokeTimerRef.current = window.setTimeout(() => setPoked(false), 480);
      quipTimerRef.current = window.setTimeout(() => setQuipVisible(false), 2600);
    }
    onClick?.();
  };

  const spriteSize = Math.max(20, Math.round(size * 0.86));

  const stage = (
    <span
      className={`avatar-pixel-stage ${motionClass}${poked ? " avatar-poked" : ""}`}
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        overflow: "hidden",
        backgroundColor: isTransparent ? undefined : bgColor,
        backgroundImage: isTransparent
          ? "linear-gradient(45deg, rgba(128,128,128,0.14) 25%, transparent 25%), linear-gradient(-45deg, rgba(128,128,128,0.14) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, rgba(128,128,128,0.14) 75%), linear-gradient(-45deg, transparent 75%, rgba(128,128,128,0.14) 75%)"
          : undefined,
        backgroundSize: isTransparent ? "12px 12px" : undefined,
        backgroundPosition: isTransparent ? "0 0, 0 6px, 6px -6px, -6px 0" : undefined,
        border: isDarkBg
          ? "1.5px solid rgba(196,181,253,0.35)"
          : "1.5px solid var(--border-subtle)",
      }}
    >
      <span
        className="avatar-head-group"
        style={{
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <PixelSprite
          avatarId={avatarId}
          size={spriteSize}
          expression={cfg.expression}
          eyewear={cfg.eyewear}
          talking={isTalking}
        />
      </span>
    </span>
  );

  const wrapper = (
    <span style={{ position: "relative", display: "inline-flex", flexShrink: 0 }}>
      {stage}
      {cfg.flair && (
        <span
          className="avatar-flair-pip"
          aria-hidden="true"
          style={{
            position: "absolute",
            left: 3,
            top: 3,
            width: Math.max(5, Math.round(size * 0.13)),
            height: Math.max(5, Math.round(size * 0.13)),
          }}
        />
      )}
      {poked && !reducedMotion && (
        <span className="pixel-sparkle-burst" aria-hidden="true">
          <span className="pixel-sparkle-dot pixel-sparkle-1" />
          <span className="pixel-sparkle-dot pixel-sparkle-2" />
          <span className="pixel-sparkle-dot pixel-sparkle-3" />
          <span className="pixel-sparkle-dot pixel-sparkle-4" />
        </span>
      )}
      {pokeable && pokeCount > 0 && quipVisible && (
        <span role="status" className="pixel-quip-bubble">
          {activeQuip}
        </span>
      )}
      {showStatusDot && (
        <span
          style={{
            position: "absolute",
            right: -2,
            bottom: -2,
            width: Math.max(9, Math.round(size * 0.22)),
            height: Math.max(9, Math.round(size * 0.22)),
            borderRadius: 999,
            background: statusColor,
            border: "2px solid var(--bg-card)",
          }}
        />
      )}
    </span>
  );

  if (interactive || pokeable || onClick) {
    return (
      <button
        type="button"
        className="avatar-trigger-btn"
        aria-label={ariaLabel ?? `${avatarId} avatar — click to interact`}
        onClick={handleTrigger}
        style={{ padding: 0, borderRadius: radius }}
      >
        {wrapper}
      </button>
    );
  }

  return wrapper;
};
