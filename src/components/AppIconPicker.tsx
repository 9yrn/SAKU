import React from "react";
import { Check } from "lucide-react";
import { APP_ICON_OPTIONS } from "../assets/appIcons";
import type { AppIconId } from "../types";

interface AppIconPickerProps {
  value: AppIconId;
  onChange: (next: AppIconId) => void;
  compact?: boolean;
}

export const AppIconPicker: React.FC<AppIconPickerProps> = ({
  value,
  onChange,
  compact = false,
}) => {
  const iconSize = compact ? 36 : 46;
  return (
    <div
      className={`app-icon-grid ${compact ? "compact" : ""}`}
      role="radiogroup"
      aria-label="Choose SAKU app icon"
    >
      {APP_ICON_OPTIONS.map((opt) => {
        const active = value === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={opt.label}
            title={opt.label}
            className={`app-icon-tile ${active ? "active" : ""}`}
            onClick={() => onChange(opt.id)}
          >
            <span className="app-icon-preview">
              <img
                src={opt.src}
                alt=""
                width={iconSize}
                height={iconSize}
                draggable={false}
                style={{
                  width: iconSize,
                  height: iconSize,
                  borderRadius: "22%",
                  objectFit: "cover",
                  display: "block",
                }}
              />
            </span>
            <span className="app-icon-label">
              {active && <Check size={11} style={{ color: "var(--accent)", flexShrink: 0 }} />}
              {opt.label}
            </span>
          </button>
        );
      })}
    </div>
  );
};
