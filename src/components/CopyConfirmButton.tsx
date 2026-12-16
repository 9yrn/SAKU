import React, { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, type MotionStyle } from "motion/react";
import { Check, Copy } from "lucide-react";
import { SpringCharText } from "./QuickSwitcher";

interface CopyConfirmButtonProps {
  value?: string;
  getValue?: () => Promise<string> | string;
  copyText?: string;
  copiedText?: string;
  className?: string;
  ariaLabel?: string;
  title?: string;
  reducedMotion?: boolean;
  style?: MotionStyle;
  onCopied?: () => void;
}

const isTestDom =
  typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent);

/** Copy trigger with spring green confirmation badge & animated Check/Copy icon swap. */
export const CopyConfirmButton: React.FC<CopyConfirmButtonProps> = ({
  value = "",
  getValue,
  copyText = "Copy",
  copiedText = "Copied",
  className = "btn-ghost copy-confirm-btn",
  ariaLabel,
  title,
  reducedMotion = false,
  style,
  onCopied,
}) => {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleCopy = async () => {
    const resolved = getValue ? await getValue() : value;
    try {
      await navigator.clipboard?.writeText(resolved);
    } catch {
      // Ignore in restricted environments
    }
    setCopied(true);
    onCopied?.();
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <motion.button
      type="button"
      data-copied={copied ? "true" : "false"}
      aria-label={ariaLabel ?? (copied ? copiedText : copyText)}
      title={title}
      className={className}
      style={style}
      whileHover={reducedMotion || isTestDom ? undefined : { scale: 1.02 }}
      whileTap={reducedMotion || isTestDom ? undefined : { scale: 0.96 }}
      animate={
        reducedMotion || isTestDom
          ? undefined
          : {
              backgroundColor: copied ? "#15803d" : "transparent",
              color: copied ? "#ffffff" : "var(--text-primary)",
            }
      }
      transition={{ duration: isTestDom ? 0 : 0.16 }}
      onClick={() => void handleCopy()}
    >
      <AnimatePresence mode={isTestDom ? "sync" : "popLayout"} initial={false}>
        <motion.span
          key={copied ? "check" : "copy"}
          initial={
            reducedMotion || isTestDom
              ? false
              : { opacity: 0, scale: 0.25, filter: "blur(4px)" }
          }
          animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
          exit={
            reducedMotion || isTestDom
              ? undefined
              : { opacity: 0, scale: 0.25, filter: "blur(4px)" }
          }
          transition={{ type: "spring", duration: isTestDom ? 0 : 0.28, bounce: 0 }}
          style={{ display: "inline-flex", alignItems: "center" }}
          aria-hidden="true"
        >
          {copied ? <Check size={12} strokeWidth={2.4} /> : <Copy size={12} />}
        </motion.span>
      </AnimatePresence>
      <SpringCharText
        text={copied ? copiedText : copyText}
        delayStep={0.018}
        reducedMotion={reducedMotion}
      />
    </motion.button>
  );
};
