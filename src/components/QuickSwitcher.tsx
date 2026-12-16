import React, { useState, type ChangeEvent } from "react";
import { AnimatePresence, motion, type Transition } from "motion/react";
import { ArrowRight, ChevronDown, ChevronUp } from "lucide-react";

export interface QuickSwitcherModeItem {
  id: string;
  label: string;
  icon: React.ReactNode;
  placeholder?: string;
}

type QuickSwitcherProps =
  | {
      variant?: "bar";
      modes: QuickSwitcherModeItem[];
      defaultModeId?: string;
      modeId?: string;
      onModeChange?: (modeId: string) => void;
      onSubmit: (modeId: string, value: string) => void;
      submitLabelForMode?: (modeId: string) => string;
      reducedMotion?: boolean;
      className?: string;
    }
  | {
      variant: "compact";
      modes: QuickSwitcherModeItem[];
      modeId: string;
      onCycle: (nextModeId: string) => void;
      ariaLabel: string;
      title?: string;
      active?: boolean;
      reducedMotion?: boolean;
      className?: string;
    };

const ICON_SPRING: Transition = {
  type: "spring",
  stiffness: 300,
  damping: 30,
  mass: 0.8,
};

const isTestDom =
  typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent);

export const SpringCharText: React.FC<{
  text: string;
  className?: string;
  delayStep?: number;
  reducedMotion?: boolean;
}> = ({ text, className, delayStep = 0.012, reducedMotion = false }) => {
  if (reducedMotion || isTestDom) {
    return <span className={className}>{text}</span>;
  }

  return (
    <span className={className} style={{ display: "inline-flex" }}>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span key={text} style={{ display: "inline-flex", willChange: "transform" }}>
          {text.split("").map((char, idx) => (
            <motion.span
              key={`${char}-${idx}`}
              initial={{ y: 8, opacity: 0, scale: 0.65, filter: "blur(2px)" }}
              animate={{ y: 0, opacity: 1, scale: 1, filter: "blur(0px)" }}
              exit={{ y: -8, opacity: 0, scale: 0.65, filter: "blur(2px)" }}
              transition={{
                type: "spring",
                stiffness: 240,
                damping: 18,
                mass: 1.0,
                delay: idx * delayStep,
              }}
              style={{
                display: "inline-block",
                whiteSpace: char === " " ? "pre" : undefined,
              }}
            >
              {char === " " ? "\u00A0" : char}
            </motion.span>
          ))}
        </motion.span>
      </AnimatePresence>
    </span>
  );
};

/** Animated mode switcher bar (Home) and compact mode cycler pill (Workspace). */
export const QuickSwitcher: React.FC<QuickSwitcherProps> = (props) => {
  const [internalModeId, setInternalModeId] = useState(
    props.variant === "compact" ? props.modeId : (props.defaultModeId ?? props.modes[0]?.id ?? ""),
  );
  const [value, setValue] = useState("");

  const modes = props.modes;
  const activeModeId =
    props.variant === "compact"
      ? props.modeId
      : (props.modeId ?? internalModeId);
  const currentIdx = Math.max(0, modes.findIndex((m) => m.id === activeModeId));
  const activeMode = modes[currentIdx] ?? modes[0];
  const reduced = Boolean(props.reducedMotion);

  const cycleNext = () => {
    if (modes.length === 0) return;
    const next = modes[(currentIdx + 1) % modes.length];
    if (props.variant === "compact") {
      props.onCycle(next.id);
    } else {
      setInternalModeId(next.id);
      props.onModeChange?.(next.id);
    }
  };

  if (props.variant === "compact") {
    return (
      <button
        type="button"
        className={`toggle-chip quick-switcher-compact ${props.active !== false ? "active" : ""} ${props.className ?? ""}`}
        aria-label={props.ariaLabel}
        title={props.title}
        onClick={cycleNext}
      >
        <span className="quick-switcher-compact-icon" aria-hidden="true">
          <AnimatePresence mode={isTestDom ? "sync" : "popLayout"} initial={false}>
            <motion.span
              key={activeMode.id}
              initial={reduced || isTestDom ? false : { opacity: 0, filter: "blur(3px)", scale: 0.6 }}
              animate={{ opacity: 1, filter: "blur(0px)", scale: 1 }}
              exit={reduced || isTestDom ? undefined : { opacity: 0, filter: "blur(3px)", scale: 0.6 }}
              transition={ICON_SPRING}
              style={{ display: "inline-flex", alignItems: "center" }}
            >
              {activeMode.icon}
            </motion.span>
          </AnimatePresence>
        </span>
        <SpringCharText
          text={activeMode.label}
          delayStep={0.01}
          reducedMotion={reduced}
        />
      </button>
    );
  }

  const submitLabel = props.submitLabelForMode?.(activeMode.id) ?? activeMode.label;

  return (
    <motion.form
      layout={!reduced && !isTestDom}
      className={`quick-switcher-bar ${props.className ?? ""}`}
      onSubmit={(e) => {
        e.preventDefault();
        const trimmed = value.trim();
        if (!trimmed) return;
        setValue("");
        props.onSubmit(activeMode.id, trimmed);
      }}
    >
      <button
        type="button"
        className="quick-switcher-toggle"
        aria-label={`Switch quick mode (current: ${activeMode.label})`}
        title={`Mode: ${activeMode.label} — click to switch`}
        onClick={cycleNext}
      >
        <span className="quick-switcher-icon-slot" aria-hidden="true">
          <AnimatePresence mode={isTestDom ? "sync" : "popLayout"} initial={false}>
            <motion.span
              key={activeMode.id}
              initial={reduced || isTestDom ? false : { opacity: 0, filter: "blur(4px)", scale: 0.5 }}
              animate={{ opacity: 1, filter: "blur(0px)", scale: 1 }}
              exit={reduced || isTestDom ? undefined : { opacity: 0, filter: "blur(4px)", scale: 0.5 }}
              transition={ICON_SPRING}
              style={{ display: "inline-flex", alignItems: "center", justifyContent: "center" }}
            >
              {activeMode.icon}
            </motion.span>
          </AnimatePresence>
        </span>
        <span className="quick-switcher-chevrons" aria-hidden="true">
          <ChevronUp size={11} strokeWidth={3} />
          <ChevronDown size={11} strokeWidth={3} />
        </span>
      </button>

      <div className="quick-switcher-input-wrap">
        {value.length === 0 && (
          <SpringCharText
            text={activeMode.placeholder ?? activeMode.label}
            className="quick-switcher-placeholder"
            reducedMotion={reduced}
          />
        )}
        <input
          type="text"
          className="quick-switcher-input"
          aria-label={activeMode.placeholder ?? activeMode.label}
          placeholder={activeMode.placeholder ?? activeMode.label}
          value={value}
          onChange={(e: ChangeEvent<HTMLInputElement>) => setValue(e.target.value)}
        />
      </div>

      <motion.button
        type="submit"
        className="btn-primary quick-switcher-submit"
        disabled={!value.trim()}
        aria-label={submitLabel}
        whileHover={reduced || isTestDom ? undefined : { x: 2 }}
        whileTap={reduced || isTestDom ? undefined : { scale: 0.94 }}
      >
        <span>{submitLabel}</span>
        <ArrowRight size={14} strokeWidth={2} aria-hidden="true" />
      </motion.button>
    </motion.form>
  );
};
