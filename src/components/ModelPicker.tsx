import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, ChevronRight, Cpu, RefreshCw, Sparkles } from "lucide-react";
import type { ProviderAuthStatus, ProviderId, RoutingConfig } from "../types";
import {
  EFFORT_ORDER,
  formatEffortLabel,
  groupActiveModels,
  parseModelDisplay,
  type ModelBadge,
  type ModelFamilyGroup,
  type ThinkingEffort,
} from "../utils/modelPicker";

interface ModelPickerProps {
  ariaLabel: string;
  routing: RoutingConfig;
  providerAuth: ProviderAuthStatus[];
  activeProvider: ProviderId;
  activeModel: string;
  activeEffort: ThinkingEffort;
  onSelectModel: (provider: ProviderId, model: string, effort: ThinkingEffort) => void;
  onRefreshModels?: () => Promise<void>;
}

const ProviderGlyph: React.FC<{ badge: ModelBadge }> = ({ badge }) => {
  if (badge === "claude") {
    return (
      <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" style={{ color: "#D97757", flexShrink: 0 }}>
        <path
          fill="currentColor"
          d="M12 2l1.6 6.7L20 5.5l-4.2 5.4L22 13l-6.5 1.1L18.5 20l-5.6-4.1L12 22l-1.5-6.1L5 20l3-5.9L2 13l6.2-2.1L4 5.5l6.4 3.2z"
        />
      </svg>
    );
  }
  if (badge === "gemini") {
    return (
      <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" style={{ flexShrink: 0 }}>
        <defs>
          <linearGradient id="saku-gem-grad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#60A5FA" />
            <stop offset="50%" stopColor="#A78BFA" />
            <stop offset="100%" stopColor="#FBBF24" />
          </linearGradient>
        </defs>
        <path
          fill="url(#saku-gem-grad)"
          d="M12 2c.6 5.2 4.8 9.4 10 10-5.2.6-9.4 4.8-10 10-.6-5.2-4.8-9.4-10-10 5.2-.6 9.4-4.8 10-10z"
        />
      </svg>
    );
  }
  if (badge === "openai") {
    return <Sparkles size={13} strokeWidth={1.8} style={{ color: "var(--text-primary)", flexShrink: 0 }} />;
  }
  return <Cpu size={13} strokeWidth={1.8} style={{ color: "var(--text-muted)", flexShrink: 0 }} />;
};

export const ModelPicker: React.FC<ModelPickerProps> = ({
  ariaLabel,
  routing,
  providerAuth,
  activeProvider,
  activeModel,
  activeEffort,
  onSelectModel,
  onRefreshModels,
}) => {
  const [open, setOpen] = useState(false);
  const [effortMenuKey, setEffortMenuKey] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const groups = useMemo(
    () => groupActiveModels(routing, providerAuth),
    [routing, providerAuth],
  );

  const activeParsed = useMemo(
    () => parseModelDisplay(activeProvider, activeModel || groups[0]?.defaultModelId || ""),
    [activeProvider, activeModel, groups],
  );

  const triggerEffort = activeParsed.effort ?? activeEffort;
  const triggerSecondary = activeParsed.subtitle ?? formatEffortLabel(triggerEffort);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
        setEffortMenuKey(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        setEffortMenuKey(null);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const handleRefresh = async () => {
    if (!onRefreshModels || refreshing) return;
    setRefreshing(true);
    try {
      await onRefreshModels();
    } finally {
      setRefreshing(false);
    }
  };

  const effortsForGroup = (g: ModelFamilyGroup): ThinkingEffort[] => {
    if (g.hasNativeEffortVariants) {
      return EFFORT_ORDER.filter((eff) => Boolean(g.variants[eff]));
    }
    return ["low", "medium", "high"];
  };

  const activeGroupKey = `${activeProvider}::${activeParsed.baseKey}`;

  return (
    <div className="model-picker-wrap" ref={wrapRef}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        className="model-picker-trigger"
        onClick={() => {
          setOpen((v) => !v);
          setEffortMenuKey(null);
        }}
      >
        <span className="model-picker-name">{activeParsed.baseName}</span>
        <span className="model-picker-effort-muted">{triggerSecondary}</span>
        <ChevronDown
          size={13}
          style={{
            color: "var(--text-muted)",
            transform: open ? "rotate(180deg)" : "rotate(0deg)",
            transition: "transform 160ms var(--ease-out)",
          }}
        />
      </button>

      {open && (
        <div className="model-picker-popover" role="menu" aria-label="Select AI model">
          <div className="model-picker-header">
            <span>Model</span>
            {onRefreshModels && (
              <button
                type="button"
                className="model-picker-refresh-btn"
                aria-label="Refresh available models"
                title="Refresh active models"
                disabled={refreshing}
                onClick={() => void handleRefresh()}
              >
                <RefreshCw size={13} className={refreshing ? "spin-icon" : undefined} />
              </button>
            )}
          </div>

          <div className="model-picker-list">
            {groups.map((g) => {
              const isSelected = g.key === activeGroupKey;
              const displayEffort = isSelected
                ? triggerEffort
                : g.hasNativeEffortVariants
                  ? (g.variants.medium ? "medium" : effortsForGroup(g)[0] ?? "medium")
                  : activeEffort;
              const rowSecondary = g.subtitle ?? formatEffortLabel(displayEffort);
              const submenuOpen = effortMenuKey === g.key;
              const efforts = effortsForGroup(g);

              return (
                <div
                  key={g.key}
                  className="model-picker-row-wrap"
                  onMouseEnter={() => setEffortMenuKey(g.key)}
                >
                  <button
                    type="button"
                    role="menuitem"
                    className={`model-picker-row ${isSelected ? "active" : ""}`}
                    onClick={() => {
                      const nextEffort: ThinkingEffort = g.hasNativeEffortVariants
                        ? (g.variants[displayEffort] ? displayEffort : efforts[0] ?? "medium")
                        : activeEffort;
                      const nextModel = g.hasNativeEffortVariants
                        ? (g.variants[nextEffort] ?? g.defaultModelId)
                        : g.defaultModelId;
                      onSelectModel(g.provider, nextModel, nextEffort);
                      setOpen(false);
                      setEffortMenuKey(null);
                    }}
                  >
                    <ProviderGlyph badge={g.badge} />
                    <span className="model-picker-row-label">
                      <span className="model-picker-name">{g.baseName}</span>
                      <span className="model-picker-effort-muted">{rowSecondary}</span>
                    </span>
                    {isSelected && <Check size={13} className="model-picker-check" />}
                  </button>

                  {!g.subtitle && (
                    <button
                      type="button"
                      className="model-picker-chevron-btn"
                      aria-label={`Thinking effort for ${g.baseName}`}
                      aria-expanded={submenuOpen}
                      onClick={(e) => {
                        e.stopPropagation();
                        setEffortMenuKey((cur) => (cur === g.key ? null : g.key));
                      }}
                    >
                      <ChevronRight size={13} />
                    </button>
                  )}

                  {submenuOpen && !g.subtitle && (
                    <div className="model-picker-submenu" role="menu" aria-label={`Thinking effort for ${g.baseName}`}>
                      <div className="model-picker-header">
                        <span>Thinking effort</span>
                      </div>
                      {efforts.map((eff) => {
                        const targetModel = g.hasNativeEffortVariants
                          ? (g.variants[eff] ?? g.defaultModelId)
                          : g.defaultModelId;
                        const effSelected = isSelected && triggerEffort === eff;
                        return (
                          <button
                            key={eff}
                            type="button"
                            role="menuitem"
                            className={`model-picker-row ${effSelected ? "active" : ""}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectModel(g.provider, targetModel, eff);
                              setOpen(false);
                              setEffortMenuKey(null);
                            }}
                          >
                            <span className="model-picker-name">{formatEffortLabel(eff)}</span>
                            {effSelected && <Check size={13} className="model-picker-check" />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
