import { useEffect, useRef, useState } from "react";

/**
 * Continuous delta-time requestAnimationFrame stream smoother.
 * Keeps a single loop alive across incoming chunks so tokens flow evenly on word
 * boundaries instead of restarting or stuttering mid-sentence.
 */
export function useSmoothStream(targetText: string, active: boolean, reducedMotion: boolean): string {
  const [displayed, setDisplayed] = useState(targetText);
  const displayedLenRef = useRef(targetText.length);
  const targetRef = useRef(targetText);
  targetRef.current = targetText;

  useEffect(() => {
    if (!targetText) {
      displayedLenRef.current = 0;
      setDisplayed("");
      return;
    }
    if (reducedMotion || !active) {
      displayedLenRef.current = targetText.length;
      setDisplayed(targetText);
      return;
    }
    // Flush the first small chunk immediately so time-to-first-visible-word feels instant.
    if (displayedLenRef.current === 0 && targetText.length <= 24) {
      displayedLenRef.current = targetText.length;
      setDisplayed(targetText);
    }
  }, [targetText, active, reducedMotion]);

  useEffect(() => {
    if (reducedMotion || !active || displayedLenRef.current >= targetText.length) {
      return;
    }

    let rafId = 0;
    let lastTime = performance.now();
    let carry = 0;

    const tick = (now: number) => {
      const dtSec = Math.min(0.05, Math.max(0.004, (now - lastTime) / 1000));
      lastTime = now;

      const target = targetRef.current;
      const curLen = displayedLenRef.current;

      if (curLen < target.length) {
        const backlog = target.length - curLen;
        // Scale reveal pace with buffered backlog for crisp, low-latency streaming.
        const charsPerSec = Math.min(2600, 160 + backlog * 8.0);
        carry += charsPerSec * dtSec;
        const advance = Math.floor(carry);
        if (advance >= 1) {
          carry -= advance;
          let nextLen = Math.min(target.length, curLen + advance);
          // Nudge gently onto a whitespace boundary when close to keep whole words crisp.
          if (nextLen < target.length) {
            const lookahead = target.slice(nextLen, nextLen + 5);
            const spaceOffset = lookahead.search(/\s/);
            if (spaceOffset > 0 && spaceOffset <= 3) {
              nextLen = Math.min(target.length, nextLen + spaceOffset);
            }
          }
          displayedLenRef.current = nextLen;
          setDisplayed(target.slice(0, nextLen));
        }
        if (displayedLenRef.current < target.length) {
          rafId = window.requestAnimationFrame(tick);
        }
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [targetText, active, reducedMotion]);

  return reducedMotion || !active ? targetText : displayed;
}
