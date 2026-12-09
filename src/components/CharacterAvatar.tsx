import React from "react";
import type {
  AvatarCustomization,
  AvatarEyewear,
  AvatarId,
  AvatarShape,
  AvatarState,
} from "../types";

interface CharacterAvatarProps {
  avatarId: AvatarId;
  customization?: AvatarCustomization;
  state?: AvatarState;
  reducedMotion?: boolean;
  size?: number;
  interactive?: boolean;
  showStatusDot?: boolean;
  onClick?: () => void;
  ariaLabel?: string;
}

function borderRadiusForShape(shape: AvatarShape, size: number): string {
  if (shape === "circle") return "999px";
  if (shape === "card") return `${Math.max(8, Math.round(size * 0.14))}px`;
  return `${Math.max(10, Math.round(size * 0.28))}px`;
}

function resolveEyewear(avatarId: AvatarId, pref: AvatarEyewear): "none" | "round" | "square" {
  if (pref !== "auto") return pref;
  if (avatarId === "mika") return "square";
  if (avatarId === "ren" || avatarId === "nori" || avatarId === "saku") return "round";
  return "none";
}

export const CharacterAvatar: React.FC<CharacterAvatarProps> = ({
  avatarId,
  customization,
  state = "idle",
  reducedMotion = false,
  size = 44,
  interactive = false,
  showStatusDot = true,
  onClick,
  ariaLabel,
}) => {
  const shape: AvatarShape = customization?.shape ?? "squircle";
  const bgColor = customization?.bgColor ?? "#EDE9FE";
  const expression = customization?.expression ?? "default";
  const eyewear = resolveEyewear(avatarId, customization?.eyewear ?? "auto");
  const flair = customization?.flair ?? true;
  const isTransparent = bgColor === "transparent";
  const isDarkBg =
    bgColor.toLowerCase() === "#18181b" || bgColor.toLowerCase() === "#1d1536";

  const motionClass = reducedMotion
    ? ""
    : state === "error"
      ? "avatar-motion-error"
      : state === "retrieving" || state === "generating"
        ? "avatar-motion-active avatar-motion-busy"
        : state === "typing"
          ? "avatar-motion-active avatar-motion-typing"
          : "avatar-motion-active";

  const radius = borderRadiusForShape(shape, size);
  const statusColor =
    state === "error"
      ? "var(--warning)"
      : state === "retrieving" || state === "generating"
        ? "var(--accent)"
        : state === "drop_active"
          ? "var(--vault-accent)"
          : "#22c55e";

  const ink = "#1A1330";
  const skin = "#FFF9F0";

  const renderHairBack = () => {
    switch (avatarId) {
      case "saku":
        return (
          <path
            d="M17 44 C14 33 17 20 26 16 C29 10 38 9 43 13 C51 10 60 15 61 24 C66 28 65 39 60 45 L55 58 L24 58 Z"
            fill={ink}
          />
        );
      case "mika":
        return (
          <path
            d="M20 44 C19 22 27 12 40 12 C53 12 61 22 60 44 L63 58 L17 58 Z"
            fill={ink}
          />
        );
      case "ren":
        return (
          <path
            d="M18 36 C13 26 19 14 29 14 C33 8 46 8 51 14 C60 14 66 26 61 36 C63 42 59 47 55 48 L25 48 C21 47 17 42 18 36 Z"
            fill={ink}
          />
        );
      case "nori":
        return (
          <g>
            <circle cx="40" cy="11" r="9.5" fill={ink} />
            <path
              d="M21 41 C20 22 28 14 40 14 C52 14 60 22 59 41 L56 56 L24 56 Z"
              fill={ink}
            />
          </g>
        );
      case "kumo":
        return (
          <path
            d="M21 39 C20 21 29 13 40 13 C51 13 60 21 59 39 L55 46 L25 46 Z"
            fill={ink}
          />
        );
    }
  };

  const renderHairFront = () => {
    switch (avatarId) {
      case "saku":
        return (
          <path
            d="M23 35 C25 23 32 19 39 22 C44 18 52 21 57 34 C51 27 45 26 40 29 C34 26 28 28 23 35 Z"
            fill={ink}
          />
        );
      case "mika":
        return (
          <path
            d="M23 32 C26 21 34 17 45 18 C52 19 56 24 57 31 L48 27 L44 31 L29 27 Z"
            fill={ink}
          />
        );
      case "ren":
        return (
          <path
            d="M23 32 C24 21 31 17 38 22 C42 16 50 18 53 23 C56 21 58 26 57 32 C51 26 45 26 40 28 C34 26 28 28 23 32 Z"
            fill={ink}
          />
        );
      case "nori":
        return (
          <path
            d="M23 34 C24 22 32 18 40 18 C48 18 56 22 57 34 C51 25 44 24 40 29 C36 24 29 25 23 34 Z"
            fill={ink}
          />
        );
      case "kumo":
        return (
          <path
            d="M23 33 C25 22 33 18 40 18 C47 18 55 22 57 33 L51 27 L40 29 L29 27 Z"
            fill={ink}
          />
        );
    }
  };

  const renderEyes = () => {
    if (expression === "wink") {
      return (
        <g>
          <path
            d="M29.5 41 Q33.5 37.5 37 41"
            fill="none"
            stroke={ink}
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <circle cx="47.5" cy="40.5" r="2.7" fill={ink} className="avatar-blink-eye" />
          <circle cx="48.3" cy="39.5" r="0.9" fill="#FFFFFF" />
        </g>
      );
    }
    if (expression === "happy") {
      return (
        <g>
          <path
            d="M29.5 41.5 Q33.5 37 37 41.5"
            fill="none"
            stroke={ink}
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <path
            d="M44 41.5 Q47.5 37 51.5 41.5"
            fill="none"
            stroke={ink}
            strokeWidth="2.4"
            strokeLinecap="round"
          />
        </g>
      );
    }
    return (
      <g className="avatar-blink-eye">
        <circle cx="33.5" cy="40.5" r="2.6" fill={ink} />
        <circle cx="47.5" cy="40.5" r="2.6" fill={ink} />
        <circle cx="34.3" cy="39.5" r="0.85" fill="#FFFFFF" />
        <circle cx="48.3" cy="39.5" r="0.85" fill="#FFFFFF" />
      </g>
    );
  };

  const renderMouth = () => {
    if (state === "generating") {
      return <ellipse cx="40.5" cy="51.5" rx="3.2" ry="2.3" fill={ink} />;
    }
    if (expression === "happy" || avatarId === "saku") {
      return (
        <path
          d="M35.5 50.5 Q40.5 55.5 45.5 50.5"
          fill="none"
          stroke={ink}
          strokeWidth="2.3"
          strokeLinecap="round"
        />
      );
    }
    if (expression === "wink" || avatarId === "ren") {
      return (
        <path
          d="M36 51.5 Q41.5 54.8 46 49.5"
          fill="none"
          stroke={ink}
          strokeWidth="2.3"
          strokeLinecap="round"
        />
      );
    }
    if (avatarId === "kumo") {
      return (
        <path
          d="M37 51.5 L44 51.5"
          fill="none"
          stroke={ink}
          strokeWidth="2.2"
          strokeLinecap="round"
        />
      );
    }
    return (
      <path
        d="M36.5 51 Q40.5 53.8 44.5 51"
        fill="none"
        stroke={ink}
        strokeWidth="2.2"
        strokeLinecap="round"
      />
    );
  };

  const renderEyewear = () => {
    if (eyewear === "round") {
      return (
        <g fill="none" stroke={ink} strokeWidth="2.1">
          <circle cx="33.5" cy="40.5" r="6" />
          <circle cx="47.5" cy="40.5" r="6" />
          <path d="M39.5 40.5 Q40.5 39 41.5 40.5" />
        </g>
      );
    }
    if (eyewear === "square") {
      return (
        <g fill="none" stroke={ink} strokeWidth="2.1">
          <rect x="27.2" y="35.2" width="12" height="9.8" rx="3" />
          <rect x="41.8" y="35.2" width="12" height="9.8" rx="3" />
          <line x1="39.2" y1="40" x2="41.8" y2="40" />
        </g>
      );
    }
    return null;
  };

  const renderFlair = () => {
    if (!flair) return null;
    if (avatarId === "saku") {
      return (
        <g>
          {/* Cozy lavender headphones + sparkle star */}
          <rect x="17" y="34" width="7" height="14" rx="3.5" fill="#A68CFA" stroke={ink} strokeWidth="2" />
          <rect x="56" y="34" width="7" height="14" rx="3.5" fill="#A68CFA" stroke={ink} strokeWidth="2" />
          <path
            d="M65 13 C65.7 16.5 67.5 18.3 71 19 C67.5 19.7 65.7 21.5 65 25 C64.3 21.5 62.5 19.7 59 19 C62.5 18.3 64.3 16.5 65 13 Z"
            fill="#FBBF24"
          />
        </g>
      );
    }
    if (avatarId === "mika") {
      return (
        <g>
          <rect x="51.5" y="21" width="9.5" height="4" rx="2" transform="rotate(-18 56 23)" fill="#38BDF8" stroke={ink} strokeWidth="1.2" />
          <path d="M16 18 L20 22 L16 26 L12 22 Z" fill="#38BDF8" />
        </g>
      );
    }
    if (avatarId === "ren") {
      return (
        <g>
          {/* Playful sprout leaf + music/sparkle vibe */}
          <path d="M40 12 Q45 4 51 8 Q47 14 40 12 Z" fill="#86EFAC" stroke={ink} strokeWidth="1.6" />
          <path d="M40 12 Q35 5 29 9 Q33 15 40 12 Z" fill="#4ADE80" stroke={ink} strokeWidth="1.6" />
          <rect x="17.5" y="35" width="6.5" height="12.5" rx="3.2" fill="#FBBF24" stroke={ink} strokeWidth="1.9" />
          <rect x="56" y="35" width="6.5" height="12.5" rx="3.2" fill="#FBBF24" stroke={ink} strokeWidth="1.9" />
        </g>
      );
    }
    if (avatarId === "nori") {
      return (
        <g>
          <circle cx="40" cy="11" r="9.8" fill="none" stroke="#34D399" strokeWidth="2.2" />
          <path
            d="M63 14 C63.5 17 65 18.5 68 19 C65 19.5 63.5 21 63 24 C62.5 21 61 19.5 58 19 C61 18.5 62.5 17 63 14 Z"
            fill="#34D399"
          />
        </g>
      );
    }
    return <circle cx="60" cy="20" r="3.4" fill="#9CA3AF" />;
  };

  const svgContent = (
    <svg
      width={size}
      height={size}
      viewBox="0 0 80 80"
      className={motionClass}
      style={{
        borderRadius: radius,
        display: "block",
        backgroundColor: isTransparent ? undefined : bgColor,
        backgroundImage: isTransparent
          ? "linear-gradient(45deg, rgba(128,128,128,0.14) 25%, transparent 25%), linear-gradient(-45deg, rgba(128,128,128,0.14) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, rgba(128,128,128,0.14) 75%), linear-gradient(-45deg, transparent 75%, rgba(128,128,128,0.14) 75%)"
          : undefined,
        backgroundSize: isTransparent ? "12px 12px" : undefined,
        backgroundPosition: isTransparent ? "0 0, 0 6px, 6px -6px, -6px 0" : undefined,
        border: isDarkBg ? "1.5px solid rgba(196,181,253,0.35)" : "1.5px solid var(--border-subtle)",
      }}
      aria-hidden="true"
    >
      <g className="avatar-head-group">
        {renderHairBack()}
        <path
          d="M34 57 L34 66 L20 77 L60 77 L46 66 L46 57 Z"
          fill={skin}
          stroke={ink}
          strokeWidth="2.4"
          strokeLinejoin="round"
        />
        <path
          d="M23.5 38 C23.5 25.5 31 19.5 40 19.5 C49 19.5 56.5 25.5 56.5 38 C56.5 50.5 49 58.5 40 58.5 C31 58.5 23.5 50.5 23.5 38 Z"
          fill={skin}
          stroke={ink}
          strokeWidth="2.5"
        />
        <ellipse cx="29.5" cy="46.5" rx="2.8" ry="1.5" fill="rgba(244, 114, 182, 0.42)" />
        <ellipse cx="51" cy="46.5" rx="2.8" ry="1.5" fill="rgba(244, 114, 182, 0.42)" />
        <path d="M30 33.8 Q33.5 32.2 37 33.8" fill="none" stroke={ink} strokeWidth="2" strokeLinecap="round" />
        <path d="M44 33.8 Q47.5 32.2 51 33.8" fill="none" stroke={ink} strokeWidth="2" strokeLinecap="round" />
        {renderEyes()}
        {renderEyewear()}
        <path d="M40.5 43.5 L39.5 46.5 L41.5 47" fill="none" stroke={ink} strokeWidth="1.7" strokeLinecap="round" />
        {renderMouth()}
        {renderHairFront()}
        {renderFlair()}
      </g>
    </svg>
  );

  const wrapper = (
    <span style={{ position: "relative", display: "inline-flex", flexShrink: 0 }}>
      {svgContent}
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

  if (interactive || onClick) {
    return (
      <button
        type="button"
        className="avatar-trigger-btn"
        aria-label={ariaLabel ?? `${avatarId} avatar controls`}
        onClick={onClick}
        style={{ padding: 0, borderRadius: radius }}
      >
        {wrapper}
      </button>
    );
  }

  return wrapper;
};
