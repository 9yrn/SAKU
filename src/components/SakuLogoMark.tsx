import React from "react";
import { APP_ICON_OPTIONS } from "../assets/appIcons";
import type { AppIconId } from "../types";

/** Crisp menu bar speech-bubble mark with 4-point star cutout, or user-selected custom icon PNG. */
export const SakuLogoMark: React.FC<{
  size?: number;
  className?: string;
  iconId?: AppIconId;
}> = ({ size = 18, className, iconId = "default" }) => {
  const custom =
    iconId !== "default" ? APP_ICON_OPTIONS.find((opt) => opt.id === iconId) : undefined;
  if (custom?.src) {
    return (
      <img
        src={custom.src}
        alt=""
        width={size}
        height={size}
        aria-hidden="true"
        data-saku-logo-mark="true"
        className={className}
        style={{
          width: size,
          height: size,
          borderRadius: Math.max(4, Math.round(size * 0.24)),
          objectFit: "cover",
          display: "block",
          flexShrink: 0,
        }}
      />
    );
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      data-saku-logo-mark="true"
      className={className}
    >
      <path
        fill="currentColor"
        fillRule="evenodd"
        clipRule="evenodd"
        d="M6.4 4.8h8.4c2.1 0 3.7 1.6 3.7 3.7v6.6c0 2.1-1.6 3.7-3.7 3.7h-4.1l-3.2 2.5c-.45.35-1.1.03-1.1-.54v-1.96c-2.05-.05-3.7-1.65-3.7-3.7V8.5c0-2.1 1.6-3.7 3.7-3.7Zm4.2 2.8c-.5 2.4-1.8 3.7-4.2 4.2 2.4.5 3.7 1.8 4.2 4.2.5-2.4 1.8-3.7 4.2-4.2-2.4-.5-3.7-1.8-4.2-4.2Z"
      />
      <circle cx="20.2" cy="3.8" r="1.8" fill="currentColor" />
    </svg>
  );
};
