import React from "react";
import { motion } from "motion/react";

export interface FluidTabItem {
  id: string;
  label: string;
  icon?: React.ReactNode;
  badge?: React.ReactNode;
  ariaLabel?: string;
  title?: string;
  disabled?: boolean;
}

interface FluidTabsProps {
  tabs: FluidTabItem[];
  activeId: string;
  onChange: (id: string) => void;
  layoutId: string;
  ariaLabel: string;
  className?: string;
  tabClassName?: string;
  pillClassName?: string;
  compact?: boolean;
  asNav?: boolean;
  reducedMotion?: boolean;
}

const isTestDom =
  typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent);

/** Reusable fluid tab bar with shared-layout spring active indicator. */
export const FluidTabs: React.FC<FluidTabsProps> = ({
  tabs,
  activeId,
  onChange,
  layoutId,
  ariaLabel,
  className = "fluid-tabs",
  tabClassName = "fluid-tab-btn",
  pillClassName = "fluid-tab-pill",
  compact = false,
  asNav = false,
  reducedMotion = false,
}) => {
  const pillTransition =
    reducedMotion || isTestDom
      ? { duration: 0 }
      : { type: "spring" as const, stiffness: 500, damping: 35, mass: 0.85 };

  return (
    <div
      className={className}
      role={asNav ? undefined : "tablist"}
      aria-label={ariaLabel}
    >
      {tabs.map((tab) => {
        const isActive = activeId === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            role={asNav ? undefined : "tab"}
            aria-selected={asNav ? undefined : isActive}
            aria-label={tab.ariaLabel ?? tab.label}
            title={tab.title ?? tab.label}
            disabled={tab.disabled}
            className={`${tabClassName}${isActive ? " active" : ""}`}
            onClick={() => onChange(tab.id)}
          >
            {isActive && (
              <motion.span
                layoutId={layoutId}
                data-fluid-tab-pill="true"
                className={pillClassName}
                transition={pillTransition}
                aria-hidden="true"
              />
            )}
            {tab.icon}
            {!compact && <span className="fluid-tab-label">{tab.label}</span>}
            {!compact && tab.badge}
          </button>
        );
      })}
    </div>
  );
};
