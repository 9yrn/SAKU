import React from "react";
import type { AvatarEyewear, AvatarExpression, AvatarId } from "../types";

export const PIXEL_QUIPS: Record<AvatarId, string[]> = {
  saku: ["Ready when you are!", "Let's untangle this.", "All set + tuned in!"],
  mika: ["Checklist loaded!", "Next milestone awaits.", "Locked & sorted!"],
  ren: ["Ooh, spark incoming!", "Let's riff 3 angles.", "Plot twist time!"],
  nori: ["Scanning citations...", "Evidence verified!", "Cross-checked [S1]!"],
  kumo: ["3 lines. Max.", "Clean & sharp.", "Signal only."],
};

function hasSignatureGlasses(avatarId: AvatarId): boolean {
  return avatarId === "saku" || avatarId === "ren" || avatarId === "nori";
}

const PixelFaceOverlay: React.FC<{
  avatarId: AvatarId;
  expression: AvatarExpression;
  eyewear: AvatarEyewear;
}> = ({ avatarId, expression, eyewear }) => {
  const effectiveEyewear: "none" | "round" | "square" =
    eyewear === "auto" ? (hasSignatureGlasses(avatarId) ? "round" : "none") : eyewear;
  const needsOverride = expression !== "default" || eyewear !== "auto";
  if (!needsOverride) return null;

  return (
    <g
      data-pixel-overlay="face"
      data-pixel-expression={expression}
      data-pixel-eyewear={eyewear}
    >
      {/* Mask existing brow/eye/glass/mouth region cleanly inside contour */}
      <rect x={14} y={16} width={12} height={1} fill="#FCE6C9" />
      <rect x={13} y={17} width={14} height={7} fill="#FCE6C9" />
      <rect x={16} y={24} width={8} height={3} fill="#FCE6C9" />

      {/* Restored soft nose & rosy cheeks */}
      <rect x={19} y={20} width={2} height={2} fill="#EBC5A2" />
      <rect x={13} y={23} width={2} height={1} fill="#F5A3B5" />
      <rect x={25} y={23} width={2} height={1} fill="#F5A3B5" />

      {/* Expression: Brows, Eyes & Mouth */}
      {expression === "happy" && (
        <>
          <rect x={15} y={16} width={3} height={1} fill="#231E3A" />
          <rect x={22} y={16} width={3} height={1} fill="#231E3A" />
          {/* Curved happy eyes */}
          <rect x={14} y={20} width={1} height={1} fill="#231E3A" />
          <rect x={15} y={19} width={2} height={1} fill="#231E3A" />
          <rect x={17} y={20} width={1} height={1} fill="#231E3A" />
          <rect x={22} y={20} width={1} height={1} fill="#231E3A" />
          <rect x={23} y={19} width={2} height={1} fill="#231E3A" />
          <rect x={25} y={20} width={1} height={1} fill="#231E3A" />
          {/* Wide smile */}
          <rect x={17} y={24} width={1} height={1} fill="#231E3A" />
          <rect x={22} y={24} width={1} height={1} fill="#231E3A" />
          <rect x={18} y={25} width={4} height={1} fill="#231E3A" />
        </>
      )}

      {expression === "wink" && (
        <>
          <rect x={15} y={16} width={3} height={1} fill="#231E3A" />
          <rect x={22} y={17} width={3} height={1} fill="#231E3A" />
          {/* Left eye open */}
          <rect x={15} y={19} width={2} height={2} fill="#231E3A" />
          <rect x={15} y={19} width={1} height={1} fill="#FFFFFF" />
          {/* Right eye wink */}
          <rect x={22} y={20} width={3} height={1} fill="#231E3A" />
          {/* Playful smirk */}
          <rect x={18} y={25} width={3} height={1} fill="#231E3A" />
          <rect x={21} y={24} width={2} height={1} fill="#231E3A" />
        </>
      )}

      {expression === "focused" && (
        <>
          {/* Angled focused brows */}
          <rect x={14} y={16} width={2} height={1} fill="#231E3A" />
          <rect x={16} y={17} width={2} height={1} fill="#231E3A" />
          <rect x={22} y={17} width={2} height={1} fill="#231E3A" />
          <rect x={24} y={16} width={2} height={1} fill="#231E3A" />
          {/* Crisp narrowed eyes */}
          <rect x={15} y={19} width={3} height={2} fill="#231E3A" />
          <rect x={22} y={19} width={3} height={2} fill="#231E3A" />
          {/* Steady mouth */}
          <rect x={18} y={25} width={4} height={1} fill="#231E3A" />
        </>
      )}

      {expression === "default" && (
        <>
          <rect x={15} y={16} width={3} height={1} fill="#231E3A" />
          <rect x={22} y={16} width={3} height={1} fill="#231E3A" />
          <rect x={15} y={19} width={2} height={2} fill="#231E3A" />
          <rect x={23} y={19} width={2} height={2} fill="#231E3A" />
          <rect x={15} y={19} width={1} height={1} fill="#FFFFFF" />
          <rect x={23} y={19} width={1} height={1} fill="#FFFFFF" />
          <rect x={18} y={25} width={4} height={1} fill="#231E3A" />
        </>
      )}

      {/* Eyewear */}
      {effectiveEyewear === "round" && (
        <>
          <rect x={14} y={18} width={3} height={1} fill="#231E3A" />
          <rect x={13} y={19} width={1} height={3} fill="#231E3A" />
          <rect x={17} y={19} width={1} height={3} fill="#231E3A" />
          <rect x={14} y={22} width={3} height={1} fill="#231E3A" />
          <rect x={18} y={19} width={4} height={1} fill="#231E3A" />
          <rect x={23} y={18} width={3} height={1} fill="#231E3A" />
          <rect x={22} y={19} width={1} height={3} fill="#231E3A" />
          <rect x={26} y={19} width={1} height={3} fill="#231E3A" />
          <rect x={23} y={22} width={3} height={1} fill="#231E3A" />
          <rect x={14} y={19} width={1} height={1} fill="#FFFFFF" opacity={0.65} />
          <rect x={23} y={19} width={1} height={1} fill="#FFFFFF" opacity={0.65} />
        </>
      )}

      {effectiveEyewear === "square" && (
        <>
          <rect x={13} y={18} width={6} height={1} fill="#231E3A" />
          <rect x={13} y={19} width={1} height={4} fill="#231E3A" />
          <rect x={18} y={19} width={1} height={4} fill="#231E3A" />
          <rect x={13} y={23} width={6} height={1} fill="#231E3A" />
          <rect x={19} y={19} width={2} height={1} fill="#231E3A" />
          <rect x={21} y={18} width={6} height={1} fill="#231E3A" />
          <rect x={21} y={19} width={1} height={4} fill="#231E3A" />
          <rect x={26} y={19} width={1} height={4} fill="#231E3A" />
          <rect x={21} y={23} width={6} height={1} fill="#231E3A" />
          <rect x={14} y={19} width={1} height={1} fill="#FFFFFF" opacity={0.75} />
          <rect x={22} y={19} width={1} height={1} fill="#FFFFFF" opacity={0.75} />
        </>
      )}
    </g>
  );
};

const PixelTalkingMouth: React.FC = () => (
  <g data-pixel-talking-mouth="true" aria-hidden="true">
    <rect x={16} y={24} width={8} height={3} fill="#FCE6C9" />
    <g className="pixel-mouth-frame pixel-mouth-f1">
      <rect x={18} y={25} width={4} height={1} fill="#231E3A" />
    </g>
    <g className="pixel-mouth-frame pixel-mouth-f2">
      <rect x={18} y={24} width={4} height={2} fill="#231E3A" />
      <rect x={19} y={25} width={2} height={1} fill="#D96B7D" />
    </g>
    <g className="pixel-mouth-frame pixel-mouth-f3">
      <rect x={17} y={24} width={6} height={1} fill="#231E3A" />
      <rect x={18} y={25} width={4} height={2} fill="#231E3A" />
      <rect x={19} y={25} width={2} height={1} fill="#F294A4" />
    </g>
  </g>
);

export const PixelSprite: React.FC<{
  avatarId: AvatarId;
  size: number;
  expression?: AvatarExpression;
  eyewear?: AvatarEyewear;
  talking?: boolean;
}> = ({ avatarId, size, expression = "default", eyewear = "auto", talking = false }) => {
  const dim = Math.round(size);
  const overlay = <PixelFaceOverlay avatarId={avatarId} expression={expression} eyewear={eyewear} />;
  const talkingMouth = talking ? <PixelTalkingMouth /> : null;
  const talkingAttr = talking ? "true" : "false";
  switch (avatarId) {
    case "nori":
      return (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 40 40"
          width={dim}
          height={dim}
          shapeRendering="crispEdges"
          role="img"
          aria-label="Nori Pixel Avatar"
          data-expression={expression}
          data-eyewear={eyewear}
          data-talking={talkingAttr}
        >
          <path fill="#231E3A" d="M17 1h6v1h-6zM15 2h3v1h-3zM22 2h3v1h-3zM14 3h2v1h-2zM18 3h8v1h-8zM13 4h14v1h-14zM13 5h14v1h-14zM14 6h12v1h-12zM14 7h1v1h-1zM25 7h1v1h-1zM13 8h2v1h-2zM25 8h2v1h-2zM11 9h7v1h-7zM22 9h7v1h-7zM9 10h22v1h-22zM8 11h5v1h-5zM18 11h4v1h-4zM27 11h5v1h-5zM7 12h26v1h-26zM7 13h11v1h-11zM22 13h11v1h-11zM7 14h9v1h-9zM24 14h9v1h-9zM7 15h7v1h-7zM26 15h7v1h-7zM7 16h6v1h-6zM15 16h3v1h-3zM22 16h3v1h-3zM27 16h6v1h-6zM7 17h6v1h-6zM27 17h6v1h-6zM7 18h6v1h-6zM14 18h4v1h-4zM22 18h4v1h-4zM27 18h6v1h-6zM7 19h7v1h-7zM18 19h4v1h-4zM26 19h7v1h-7zM7 20h7v1h-7zM15 20h1v1h-1zM18 20h1v1h-1zM21 20h1v1h-1zM23 20h1v1h-1zM26 20h7v1h-7zM7 21h7v1h-7zM15 21h2v1h-2zM18 21h1v1h-1zM21 21h1v1h-1zM23 21h2v1h-2zM26 21h7v1h-7zM7 22h7v1h-7zM18 22h1v1h-1zM20 22h2v1h-2zM26 22h7v1h-7zM7 23h6v1h-6zM14 23h4v1h-4zM19 23h2v1h-2zM22 23h4v1h-4zM27 23h6v1h-6zM7 24h6v1h-6zM27 24h6v1h-6zM7 25h6v1h-6zM17 25h1v1h-1zM22 25h1v1h-1zM27 25h6v1h-6zM6 26h8v1h-8zM18 26h4v1h-4zM26 26h8v1h-8zM6 27h8v1h-8zM26 27h8v1h-8zM7 28h9v1h-9zM24 28h9v1h-9zM8 29h6v1h-6zM15 29h10v1h-10zM26 29h6v1h-6zM16 30h1v1h-1zM23 30h1v1h-1zM16 31h1v1h-1zM23 31h1v1h-1zM15 32h2v1h-2zM23 32h2v1h-2zM13 33h2v1h-2zM17 33h1v1h-1zM22 33h1v1h-1zM25 33h2v1h-2zM11 34h2v1h-2zM17 34h2v1h-2zM21 34h2v1h-2zM27 34h2v1h-2zM10 35h1v1h-1zM18 35h4v1h-4zM29 35h1v1h-1zM9 36h1v1h-1zM30 36h1v1h-1zM8 37h1v1h-1zM31 37h1v1h-1zM8 38h1v1h-1zM11 38h1v1h-1zM28 38h1v1h-1zM31 38h1v1h-1zM7 39h1v1h-1zM11 39h1v1h-1zM28 39h1v1h-1zM32 39h1v1h-1z" />
          <path fill="#3A335C" d="M18 2h4v1h-4zM16 3h2v1h-2zM13 11h5v1h-5zM22 11h5v1h-5z" />
          <path fill="#46D99C" d="M15 7h2v1h-2zM23 7h2v1h-2zM16 8h8v1h-8z" />
          <path fill="#80F0BE" d="M17 7h6v1h-6z" />
          <path fill="#34B08B" d="M15 8h1v1h-1zM24 8h1v1h-1zM18 9h4v1h-4zM15 33h2v1h-2zM23 33h2v1h-2zM13 34h4v1h-4zM23 34h4v1h-4zM11 35h7v1h-7zM22 35h7v1h-7zM10 36h3v1h-3zM14 36h12v1h-12zM27 36h3v1h-3zM9 37h3v1h-3zM14 37h12v1h-12zM28 37h3v1h-3zM9 38h2v1h-2zM12 38h16v1h-16zM29 38h2v1h-2zM8 39h3v1h-3zM12 39h16v1h-16zM29 39h3v1h-3z" />
          <path fill="#54DE88" d="M36 10h1v1h-1zM36 11h1v1h-1zM34 12h2v1h-2zM37 12h2v1h-2zM36 13h1v1h-1zM36 14h1v1h-1z" />
          <path fill="#9AF7BC" d="M36 12h1v1h-1z" />
          <path fill="#FCE6C9" d="M18 13h4v1h-4zM16 14h8v1h-8zM14 15h12v1h-12zM13 16h2v1h-2zM18 16h4v1h-4zM25 16h2v1h-2zM13 17h14v1h-14zM13 18h1v1h-1zM18 18h4v1h-4zM26 18h1v1h-1zM19 20h2v1h-2zM19 21h2v1h-2zM19 22h1v1h-1zM18 23h1v1h-1zM21 23h1v1h-1zM15 24h10v1h-10zM13 25h4v1h-4zM18 25h4v1h-4zM23 25h4v1h-4zM14 26h4v1h-4zM22 26h4v1h-4zM14 27h12v1h-12zM16 28h8v1h-8zM18 31h4v1h-4zM17 32h6v1h-6zM18 33h4v1h-4zM19 34h2v1h-2z" />
          <path fill="#FFFFFF" d="M14 19h4v1h-4zM22 19h4v1h-4zM14 20h1v1h-1zM16 20h2v1h-2zM22 20h1v1h-1zM24 20h2v1h-2zM14 21h1v1h-1zM17 21h1v1h-1zM22 21h1v1h-1zM25 21h1v1h-1zM14 22h4v1h-4zM22 22h4v1h-4z" />
          <path fill="#F5A3B5" d="M13 23h1v1h-1zM26 23h1v1h-1zM13 24h2v1h-2zM25 24h2v1h-2z" />
          <path fill="#EBC5A2" d="M17 30h6v1h-6zM17 31h1v1h-1zM22 31h1v1h-1z" />
          <path fill="#228A6B" d="M13 36h1v1h-1zM26 36h1v1h-1zM12 37h2v1h-2zM26 37h2v1h-2z" />
          {overlay}
          {talkingMouth}
        </svg>
      );
    case "ren":
      return (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 40 40"
          width={dim}
          height={dim}
          shapeRendering="crispEdges"
          role="img"
          aria-label="Ren Pixel Avatar"
          data-expression={expression}
          data-eyewear={eyewear}
          data-talking={talkingAttr}
        >
          <path fill="#231E3A" d="M14 3h4v1h-4zM22 3h4v1h-4zM13 4h1v1h-1zM18 4h1v1h-1zM21 4h1v1h-1zM26 4h1v1h-1zM14 5h1v1h-1zM18 5h4v1h-4zM25 5h1v1h-1zM14 6h12v1h-12zM12 7h4v1h-4zM24 7h4v1h-4zM11 8h3v1h-3zM16 8h8v1h-8zM26 8h3v1h-3zM10 9h2v1h-2zM14 9h4v1h-4zM22 9h4v1h-4zM28 9h2v1h-2zM9 10h2v1h-2zM12 10h16v1h-16zM29 10h2v1h-2zM9 11h1v1h-1zM11 11h18v1h-18zM30 11h1v1h-1zM8 12h2v1h-2zM11 12h5v1h-5zM18 12h4v1h-4zM24 12h5v1h-5zM30 12h2v1h-2zM8 13h2v1h-2zM11 13h4v1h-4zM25 13h4v1h-4zM30 13h2v1h-2zM8 14h2v1h-2zM11 14h3v1h-3zM26 14h3v1h-3zM30 14h2v1h-2zM8 15h2v1h-2zM11 15h2v1h-2zM27 15h2v1h-2zM30 15h2v1h-2zM8 16h2v1h-2zM11 16h2v1h-2zM15 16h3v1h-3zM22 16h3v1h-3zM27 16h2v1h-2zM30 16h2v1h-2zM7 17h1v1h-1zM11 17h2v1h-2zM27 17h2v1h-2zM32 17h1v1h-1zM7 18h1v1h-1zM11 18h2v1h-2zM14 18h4v1h-4zM22 18h4v1h-4zM27 18h2v1h-2zM32 18h1v1h-1zM7 19h1v1h-1zM11 19h3v1h-3zM18 19h4v1h-4zM26 19h3v1h-3zM32 19h1v1h-1zM7 20h1v1h-1zM11 20h3v1h-3zM15 20h2v1h-2zM18 20h1v1h-1zM21 20h1v1h-1zM23 20h1v1h-1zM26 20h3v1h-3zM32 20h1v1h-1zM7 21h1v1h-1zM11 21h4v1h-4zM17 21h2v1h-2zM21 21h1v1h-1zM23 21h2v1h-2zM26 21h3v1h-3zM32 21h1v1h-1zM7 22h1v1h-1zM11 22h3v1h-3zM18 22h1v1h-1zM20 22h2v1h-2zM26 22h3v1h-3zM32 22h1v1h-1zM7 23h1v1h-1zM11 23h2v1h-2zM14 23h4v1h-4zM19 23h2v1h-2zM22 23h4v1h-4zM27 23h2v1h-2zM32 23h1v1h-1zM8 24h2v1h-2zM11 24h2v1h-2zM27 24h2v1h-2zM30 24h2v1h-2zM11 25h2v1h-2zM17 25h1v1h-1zM22 25h1v1h-1zM27 25h2v1h-2zM12 26h2v1h-2zM18 26h4v1h-4zM26 26h2v1h-2zM13 27h2v1h-2zM25 27h2v1h-2zM14 28h2v1h-2zM24 28h2v1h-2zM15 29h10v1h-10zM16 30h1v1h-1zM23 30h1v1h-1zM16 31h1v1h-1zM23 31h1v1h-1zM15 32h2v1h-2zM23 32h2v1h-2zM13 33h2v1h-2zM17 33h1v1h-1zM22 33h1v1h-1zM25 33h2v1h-2zM11 34h2v1h-2zM17 34h2v1h-2zM21 34h2v1h-2zM27 34h2v1h-2zM10 35h1v1h-1zM18 35h4v1h-4zM29 35h1v1h-1zM9 36h1v1h-1zM30 36h1v1h-1zM8 37h1v1h-1zM31 37h1v1h-1zM8 38h1v1h-1zM11 38h1v1h-1zM28 38h1v1h-1zM31 38h1v1h-1zM7 39h1v1h-1zM11 39h1v1h-1zM28 39h1v1h-1zM32 39h1v1h-1z" />
          <path fill="#84E69D" d="M14 4h1v1h-1zM17 4h1v1h-1zM22 4h1v1h-1zM25 4h1v1h-1z" />
          <path fill="#52C474" d="M15 4h2v1h-2zM23 4h2v1h-2zM15 5h3v1h-3zM22 5h3v1h-3z" />
          <path fill="#F7B733" d="M16 7h8v1h-8zM14 8h2v1h-2zM24 8h2v1h-2zM12 9h2v1h-2zM26 9h2v1h-2zM11 10h1v1h-1zM28 10h1v1h-1zM10 11h1v1h-1zM29 11h1v1h-1zM10 12h1v1h-1zM29 12h1v1h-1zM10 13h1v1h-1zM29 13h1v1h-1zM10 14h1v1h-1zM29 14h1v1h-1zM10 15h1v1h-1zM29 15h1v1h-1zM10 16h1v1h-1zM29 16h1v1h-1zM8 17h3v1h-3zM29 17h3v1h-3zM8 18h1v1h-1zM10 18h1v1h-1zM29 18h1v1h-1zM31 18h1v1h-1zM8 19h3v1h-3zM29 19h3v1h-3zM8 20h3v1h-3zM29 20h3v1h-3zM8 21h3v1h-3zM29 21h3v1h-3zM8 22h1v1h-1zM10 22h1v1h-1zM29 22h1v1h-1zM31 22h1v1h-1zM8 23h3v1h-3zM29 23h3v1h-3z" />
          <path fill="#3A335C" d="M18 9h4v1h-4z" />
          <path fill="#FCE6C9" d="M16 12h2v1h-2zM22 12h2v1h-2zM15 13h10v1h-10zM14 14h12v1h-12zM13 15h14v1h-14zM13 16h2v1h-2zM18 16h4v1h-4zM25 16h2v1h-2zM13 17h14v1h-14zM13 18h1v1h-1zM18 18h4v1h-4zM26 18h1v1h-1zM14 19h4v1h-4zM14 20h1v1h-1zM17 20h1v1h-1zM19 20h2v1h-2zM15 21h2v1h-2zM19 21h2v1h-2zM14 22h4v1h-4zM19 22h1v1h-1zM18 23h1v1h-1zM21 23h1v1h-1zM15 24h10v1h-10zM13 25h4v1h-4zM18 25h4v1h-4zM23 25h4v1h-4zM14 26h4v1h-4zM22 26h4v1h-4zM15 27h10v1h-10zM16 28h8v1h-8zM18 31h4v1h-4zM17 32h6v1h-6zM18 33h4v1h-4zM19 34h2v1h-2z" />
          <path fill="#D98E1A" d="M9 18h1v1h-1zM30 18h1v1h-1zM9 22h1v1h-1zM30 22h1v1h-1zM10 24h1v1h-1zM29 24h1v1h-1z" />
          <path fill="#FFFFFF" d="M22 19h4v1h-4zM22 20h1v1h-1zM24 20h2v1h-2zM22 21h1v1h-1zM25 21h1v1h-1zM22 22h4v1h-4z" />
          <path fill="#F5A3B5" d="M13 23h1v1h-1zM26 23h1v1h-1zM13 24h2v1h-2zM25 24h2v1h-2z" />
          <path fill="#EBC5A2" d="M17 30h6v1h-6zM17 31h1v1h-1zM22 31h1v1h-1z" />
          <path fill="#E56150" d="M15 33h2v1h-2zM23 33h2v1h-2zM13 34h4v1h-4zM23 34h4v1h-4zM11 35h7v1h-7zM22 35h7v1h-7zM10 36h3v1h-3zM14 36h12v1h-12zM27 36h3v1h-3zM9 37h3v1h-3zM14 37h12v1h-12zM28 37h3v1h-3zM9 38h2v1h-2zM12 38h16v1h-16zM29 38h2v1h-2zM8 39h3v1h-3zM12 39h16v1h-16zM29 39h3v1h-3z" />
          <path fill="#C24739" d="M13 36h1v1h-1zM26 36h1v1h-1zM12 37h2v1h-2zM26 37h2v1h-2z" />
          {overlay}
          {talkingMouth}
        </svg>
      );
    case "kumo":
      return (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 40 40"
          width={dim}
          height={dim}
          shapeRendering="crispEdges"
          role="img"
          aria-label="Kumo Pixel Avatar"
          data-expression={expression}
          data-eyewear={eyewear}
          data-talking={talkingAttr}
        >
          <path fill="#231E3A" d="M16 7h8v1h-8zM14 8h12v1h-12zM13 9h4v1h-4zM23 9h4v1h-4zM12 10h16v1h-16zM11 11h18v1h-18zM11 12h18v1h-18zM11 13h4v1h-4zM19 13h2v1h-2zM25 13h4v1h-4zM11 14h3v1h-3zM26 14h3v1h-3zM11 15h2v1h-2zM27 15h2v1h-2zM11 16h2v1h-2zM15 16h3v1h-3zM22 16h3v1h-3zM27 16h2v1h-2zM11 17h2v1h-2zM27 17h2v1h-2zM10 18h3v1h-3zM27 18h3v1h-3zM10 19h1v1h-1zM12 19h1v1h-1zM16 19h2v1h-2zM22 19h2v1h-2zM27 19h1v1h-1zM29 19h1v1h-1zM10 20h1v1h-1zM12 20h1v1h-1zM16 20h2v1h-2zM22 20h2v1h-2zM27 20h1v1h-1zM29 20h1v1h-1zM10 21h1v1h-1zM12 21h1v1h-1zM20 21h1v1h-1zM27 21h1v1h-1zM29 21h1v1h-1zM10 22h3v1h-3zM19 22h2v1h-2zM27 22h3v1h-3zM11 23h2v1h-2zM27 23h2v1h-2zM11 24h2v1h-2zM27 24h2v1h-2zM12 25h2v1h-2zM18 25h4v1h-4zM26 25h2v1h-2zM12 26h2v1h-2zM26 26h2v1h-2zM13 27h2v1h-2zM25 27h2v1h-2zM14 28h2v1h-2zM24 28h2v1h-2zM15 29h10v1h-10zM16 30h1v1h-1zM23 30h1v1h-1zM16 31h1v1h-1zM23 31h1v1h-1zM15 32h2v1h-2zM23 32h2v1h-2zM13 33h2v1h-2zM17 33h1v1h-1zM22 33h1v1h-1zM25 33h2v1h-2zM11 34h2v1h-2zM17 34h2v1h-2zM21 34h2v1h-2zM27 34h2v1h-2zM10 35h1v1h-1zM18 35h4v1h-4zM29 35h1v1h-1zM9 36h1v1h-1zM30 36h1v1h-1zM8 37h1v1h-1zM31 37h1v1h-1zM8 38h1v1h-1zM11 38h1v1h-1zM28 38h1v1h-1zM31 38h1v1h-1zM7 39h1v1h-1zM11 39h1v1h-1zM28 39h1v1h-1zM32 39h1v1h-1z" />
          <path fill="#3A335C" d="M17 9h6v1h-6z" />
          <path fill="#FCE6C9" d="M15 13h4v1h-4zM21 13h4v1h-4zM14 14h12v1h-12zM13 15h14v1h-14zM13 16h2v1h-2zM18 16h4v1h-4zM25 16h2v1h-2zM13 17h14v1h-14zM13 18h14v1h-14zM11 19h1v1h-1zM13 19h3v1h-3zM18 19h4v1h-4zM24 19h3v1h-3zM28 19h1v1h-1zM13 20h3v1h-3zM18 20h4v1h-4zM24 20h3v1h-3zM13 21h7v1h-7zM21 21h6v1h-6zM13 22h6v1h-6zM21 22h6v1h-6zM13 23h1v1h-1zM16 23h8v1h-8zM26 23h1v1h-1zM13 24h14v1h-14zM14 25h4v1h-4zM22 25h4v1h-4zM14 26h12v1h-12zM15 27h10v1h-10zM16 28h8v1h-8zM18 31h4v1h-4zM17 32h6v1h-6zM18 33h4v1h-4zM19 34h2v1h-2z" />
          <path fill="#EBC5A2" d="M11 20h1v1h-1zM28 20h1v1h-1zM11 21h1v1h-1zM28 21h1v1h-1zM17 30h6v1h-6zM17 31h1v1h-1zM22 31h1v1h-1z" />
          <path fill="#F5A3B5" d="M14 23h2v1h-2zM24 23h2v1h-2z" />
          <path fill="#EAE0CC" d="M15 33h2v1h-2zM23 33h2v1h-2zM13 34h4v1h-4zM23 34h4v1h-4zM11 35h5v1h-5zM24 35h5v1h-5zM10 36h6v1h-6zM24 36h6v1h-6zM9 37h3v1h-3zM14 37h12v1h-12zM28 37h3v1h-3zM9 38h2v1h-2zM12 38h16v1h-16zM29 38h2v1h-2zM8 39h3v1h-3zM12 39h16v1h-16zM29 39h3v1h-3z" />
          <path fill="#D1C2A8" d="M16 35h2v1h-2zM22 35h2v1h-2zM16 36h1v1h-1zM18 36h4v1h-4zM23 36h1v1h-1zM12 37h2v1h-2zM26 37h2v1h-2z" />
          <path fill="#B5A68E" d="M17 36h1v1h-1zM22 36h1v1h-1z" />
          {overlay}
          {talkingMouth}
        </svg>
      );
    case "mika":
      return (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 40 40"
          width={dim}
          height={dim}
          shapeRendering="crispEdges"
          role="img"
          aria-label="Mika Pixel Avatar"
          data-expression={expression}
          data-eyewear={eyewear}
          data-talking={talkingAttr}
        >
          <path fill="#231E3A" d="M16 6h8v1h-8zM14 7h12v1h-12zM13 8h4v1h-4zM23 8h4v1h-4zM12 9h16v1h-16zM11 10h18v1h-18zM11 11h15v1h-15zM28 11h1v1h-1zM10 12h14v1h-14zM28 12h1v1h-1zM10 13h14v1h-14zM26 13h4v1h-4zM10 14h5v1h-5zM18 14h5v1h-5zM26 14h4v1h-4zM10 15h4v1h-4zM19 15h3v1h-3zM26 15h4v1h-4zM10 16h4v1h-4zM26 16h4v1h-4zM10 17h3v1h-3zM15 17h3v1h-3zM22 17h3v1h-3zM27 17h3v1h-3zM10 18h3v1h-3zM27 18h3v1h-3zM10 19h3v1h-3zM16 19h2v1h-2zM22 19h2v1h-2zM27 19h3v1h-3zM10 20h3v1h-3zM15 20h1v1h-1zM18 20h1v1h-1zM21 20h1v1h-1zM24 20h1v1h-1zM27 20h3v1h-3zM10 21h3v1h-3zM20 21h1v1h-1zM27 21h3v1h-3zM9 22h4v1h-4zM19 22h2v1h-2zM27 22h4v1h-4zM9 23h4v1h-4zM27 23h4v1h-4zM9 24h5v1h-5zM17 24h1v1h-1zM22 24h1v1h-1zM26 24h5v1h-5zM8 25h7v1h-7zM18 25h4v1h-4zM25 25h7v1h-7zM8 26h7v1h-7zM25 26h7v1h-7zM8 27h8v1h-8zM24 27h8v1h-8zM8 28h24v1h-24zM15 29h10v1h-10zM16 30h1v1h-1zM23 30h1v1h-1zM16 31h1v1h-1zM23 31h1v1h-1zM15 32h2v1h-2zM23 32h2v1h-2zM13 33h2v1h-2zM17 33h1v1h-1zM22 33h1v1h-1zM25 33h2v1h-2zM11 34h2v1h-2zM16 34h3v1h-3zM21 34h3v1h-3zM27 34h2v1h-2zM10 35h1v1h-1zM16 35h1v1h-1zM19 35h2v1h-2zM23 35h1v1h-1zM29 35h1v1h-1zM9 36h1v1h-1zM17 36h2v1h-2zM21 36h2v1h-2zM30 36h1v1h-1zM8 37h1v1h-1zM18 37h1v1h-1zM21 37h1v1h-1zM31 37h1v1h-1zM8 38h1v1h-1zM11 38h1v1h-1zM18 38h1v1h-1zM21 38h1v1h-1zM28 38h1v1h-1zM31 38h1v1h-1zM7 39h1v1h-1zM11 39h1v1h-1zM18 39h1v1h-1zM21 39h1v1h-1zM28 39h1v1h-1zM32 39h1v1h-1z" />
          <path fill="#3A335C" d="M17 8h6v1h-6z" />
          <path fill="#3BA8EB" d="M5 10h1v1h-1zM4 11h1v1h-1zM6 11h1v1h-1zM26 11h2v1h-2zM3 12h2v1h-2zM6 12h2v1h-2zM24 12h2v1h-2zM4 13h1v1h-1zM6 13h1v1h-1zM24 13h2v1h-2zM5 14h1v1h-1z" />
          <path fill="#78CCFC" d="M5 11h1v1h-1zM5 12h1v1h-1zM26 12h2v1h-2zM5 13h1v1h-1z" />
          <path fill="#FCE6C9" d="M15 14h3v1h-3zM23 14h3v1h-3zM14 15h5v1h-5zM22 15h4v1h-4zM14 16h12v1h-12zM13 17h2v1h-2zM18 17h4v1h-4zM25 17h2v1h-2zM13 18h14v1h-14zM13 19h3v1h-3zM18 19h4v1h-4zM24 19h3v1h-3zM13 20h2v1h-2zM16 20h2v1h-2zM19 20h2v1h-2zM22 20h2v1h-2zM25 20h2v1h-2zM13 21h7v1h-7zM21 21h6v1h-6zM13 22h6v1h-6zM21 22h6v1h-6zM13 23h1v1h-1zM16 23h8v1h-8zM26 23h1v1h-1zM14 24h3v1h-3zM18 24h4v1h-4zM23 24h3v1h-3zM15 25h3v1h-3zM22 25h3v1h-3zM15 26h10v1h-10zM16 27h8v1h-8zM18 31h4v1h-4zM17 32h6v1h-6zM18 33h4v1h-4zM19 34h2v1h-2z" />
          <path fill="#F5A3B5" d="M14 23h2v1h-2zM24 23h2v1h-2z" />
          <path fill="#EBC5A2" d="M17 30h6v1h-6zM17 31h1v1h-1zM22 31h1v1h-1z" />
          <path fill="#489AB0" d="M15 33h2v1h-2zM23 33h2v1h-2zM13 34h2v1h-2zM25 34h2v1h-2zM11 35h5v1h-5zM17 35h2v1h-2zM21 35h2v1h-2zM24 35h5v1h-5zM10 36h3v1h-3zM14 36h3v1h-3zM23 36h3v1h-3zM27 36h3v1h-3zM9 37h3v1h-3zM14 37h4v1h-4zM19 37h2v1h-2zM22 37h4v1h-4zM28 37h3v1h-3zM9 38h2v1h-2zM12 38h6v1h-6zM19 38h2v1h-2zM22 38h6v1h-6zM29 38h2v1h-2zM8 39h3v1h-3zM12 39h6v1h-6zM22 39h6v1h-6zM29 39h3v1h-3z" />
          <path fill="#31768A" d="M15 34h1v1h-1zM24 34h1v1h-1zM13 36h1v1h-1zM19 36h2v1h-2zM26 36h1v1h-1zM12 37h2v1h-2zM26 37h2v1h-2zM19 39h2v1h-2z" />
          {overlay}
          {talkingMouth}
        </svg>
      );
    default:
      return (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 40 40"
          width={dim}
          height={dim}
          shapeRendering="crispEdges"
          role="img"
          aria-label="Saku Pixel Avatar"
          data-expression={expression}
          data-eyewear={eyewear}
          data-talking={talkingAttr}
        >
          <path fill="#F9C744" d="M35 5h1v1h-1zM35 6h1v1h-1zM33 7h2v1h-2zM36 7h2v1h-2zM35 8h1v1h-1zM35 9h1v1h-1z" />
          <path fill="#231E3A" d="M14 6h12v1h-12zM12 7h16v1h-16zM11 8h5v1h-5zM24 8h5v1h-5zM10 9h4v1h-4zM26 9h4v1h-4zM9 10h3v1h-3zM28 10h3v1h-3zM8 11h3v1h-3zM12 11h6v1h-6zM22 11h6v1h-6zM29 11h3v1h-3zM8 12h2v1h-2zM11 12h5v1h-5zM18 12h4v1h-4zM24 12h5v1h-5zM30 12h2v1h-2zM8 13h2v1h-2zM11 13h4v1h-4zM25 13h4v1h-4zM30 13h2v1h-2zM7 14h3v1h-3zM11 14h3v1h-3zM26 14h3v1h-3zM30 14h3v1h-3zM7 15h3v1h-3zM11 15h2v1h-2zM27 15h2v1h-2zM30 15h3v1h-3zM7 16h3v1h-3zM11 16h2v1h-2zM15 16h3v1h-3zM22 16h3v1h-3zM27 16h2v1h-2zM30 16h3v1h-3zM7 17h1v1h-1zM11 17h2v1h-2zM27 17h2v1h-2zM32 17h1v1h-1zM7 18h1v1h-1zM11 18h2v1h-2zM14 18h4v1h-4zM22 18h4v1h-4zM27 18h2v1h-2zM32 18h1v1h-1zM7 19h1v1h-1zM11 19h3v1h-3zM18 19h4v1h-4zM26 19h3v1h-3zM32 19h1v1h-1zM7 20h1v1h-1zM11 20h3v1h-3zM15 20h2v1h-2zM18 20h1v1h-1zM21 20h1v1h-1zM23 20h2v1h-2zM26 20h3v1h-3zM32 20h1v1h-1zM7 21h1v1h-1zM11 21h4v1h-4zM17 21h2v1h-2zM21 21h2v1h-2zM25 21h4v1h-4zM32 21h1v1h-1zM7 22h1v1h-1zM11 22h3v1h-3zM18 22h1v1h-1zM20 22h2v1h-2zM26 22h3v1h-3zM32 22h1v1h-1zM7 23h1v1h-1zM11 23h2v1h-2zM14 23h4v1h-4zM19 23h2v1h-2zM22 23h4v1h-4zM27 23h2v1h-2zM32 23h1v1h-1zM8 24h2v1h-2zM11 24h2v1h-2zM27 24h2v1h-2zM30 24h2v1h-2zM8 25h5v1h-5zM17 25h1v1h-1zM22 25h1v1h-1zM27 25h5v1h-5zM9 26h5v1h-5zM18 26h4v1h-4zM26 26h5v1h-5zM9 27h5v1h-5zM26 27h5v1h-5zM10 28h6v1h-6zM24 28h6v1h-6zM15 29h10v1h-10zM16 30h1v1h-1zM23 30h1v1h-1zM16 31h1v1h-1zM23 31h1v1h-1zM15 32h2v1h-2zM23 32h2v1h-2zM13 33h2v1h-2zM17 33h1v1h-1zM22 33h1v1h-1zM25 33h2v1h-2zM11 34h2v1h-2zM17 34h2v1h-2zM21 34h2v1h-2zM27 34h2v1h-2zM10 35h1v1h-1zM18 35h4v1h-4zM29 35h1v1h-1zM9 36h1v1h-1zM30 36h1v1h-1zM8 37h1v1h-1zM31 37h1v1h-1zM8 38h1v1h-1zM11 38h1v1h-1zM28 38h1v1h-1zM31 38h1v1h-1zM7 39h1v1h-1zM11 39h1v1h-1zM28 39h1v1h-1zM32 39h1v1h-1z" />
          <path fill="#FFE68A" d="M35 7h1v1h-1z" />
          <path fill="#3A335C" d="M16 8h8v1h-8zM18 11h4v1h-4z" />
          <path fill="#A377C9" d="M14 9h12v1h-12zM12 10h2v1h-2zM26 10h2v1h-2zM11 11h1v1h-1zM28 11h1v1h-1zM10 12h1v1h-1zM29 12h1v1h-1zM10 13h1v1h-1zM29 13h1v1h-1zM10 14h1v1h-1zM29 14h1v1h-1zM10 15h1v1h-1zM29 15h1v1h-1zM10 16h1v1h-1zM29 16h1v1h-1zM8 17h3v1h-3zM29 17h3v1h-3zM8 18h1v1h-1zM10 18h1v1h-1zM29 18h1v1h-1zM31 18h1v1h-1zM8 19h1v1h-1zM10 19h1v1h-1zM29 19h1v1h-1zM31 19h1v1h-1zM8 20h1v1h-1zM10 20h1v1h-1zM29 20h1v1h-1zM31 20h1v1h-1zM8 21h1v1h-1zM10 21h1v1h-1zM29 21h1v1h-1zM31 21h1v1h-1zM8 22h1v1h-1zM10 22h1v1h-1zM29 22h1v1h-1zM31 22h1v1h-1zM8 23h3v1h-3zM29 23h3v1h-3zM15 33h2v1h-2zM23 33h2v1h-2zM13 34h4v1h-4zM23 34h4v1h-4zM11 35h7v1h-7zM22 35h7v1h-7zM10 36h3v1h-3zM14 36h12v1h-12zM27 36h3v1h-3zM9 37h3v1h-3zM14 37h12v1h-12zM28 37h3v1h-3zM9 38h2v1h-2zM12 38h16v1h-16zM29 38h2v1h-2zM8 39h3v1h-3zM12 39h16v1h-16zM29 39h3v1h-3z" />
          <path fill="#C7A3E8" d="M14 10h12v1h-12zM9 19h1v1h-1zM30 19h1v1h-1zM9 20h1v1h-1zM30 20h1v1h-1zM9 21h1v1h-1zM30 21h1v1h-1z" />
          <path fill="#FCE6C9" d="M16 12h2v1h-2zM22 12h2v1h-2zM15 13h10v1h-10zM14 14h12v1h-12zM13 15h14v1h-14zM13 16h2v1h-2zM18 16h4v1h-4zM25 16h2v1h-2zM13 17h14v1h-14zM13 18h1v1h-1zM18 18h4v1h-4zM26 18h1v1h-1zM14 19h4v1h-4zM22 19h4v1h-4zM14 20h1v1h-1zM17 20h1v1h-1zM19 20h2v1h-2zM22 20h1v1h-1zM25 20h1v1h-1zM15 21h2v1h-2zM19 21h2v1h-2zM23 21h2v1h-2zM14 22h4v1h-4zM19 22h1v1h-1zM22 22h4v1h-4zM18 23h1v1h-1zM21 23h1v1h-1zM15 24h10v1h-10zM13 25h4v1h-4zM18 25h4v1h-4zM23 25h4v1h-4zM14 26h4v1h-4zM22 26h4v1h-4zM14 27h12v1h-12zM16 28h8v1h-8zM18 31h4v1h-4zM17 32h6v1h-6zM18 33h4v1h-4zM19 34h2v1h-2z" />
          <path fill="#78529E" d="M9 18h1v1h-1zM30 18h1v1h-1zM9 22h1v1h-1zM30 22h1v1h-1zM10 24h1v1h-1zM29 24h1v1h-1zM13 36h1v1h-1zM26 36h1v1h-1zM12 37h2v1h-2zM26 37h2v1h-2z" />
          <path fill="#F5A3B5" d="M13 23h1v1h-1zM26 23h1v1h-1zM13 24h2v1h-2zM25 24h2v1h-2z" />
          <path fill="#EBC5A2" d="M17 30h6v1h-6zM17 31h1v1h-1zM22 31h1v1h-1z" />
          {overlay}
          {talkingMouth}
        </svg>
      );
  }
};
