import React, { useEffect, useState } from "react";
import { motion } from "motion/react";
import { AlertCircle, CheckCircle2, FolderPlus, StickyNote, Terminal } from "lucide-react";
import { api } from "../bridge";
import {
  isNonMacDesktop,
  type AppIconId,
  type AvatarCustomization,
  AvatarId,
  LocalRuntimeStatus,
  ProviderId,
  RoutingConfig,
  UiPrefs,
  UserProfileContext,
  VerifyProviderResult,
} from "../types";
import { AppIconPicker } from "./AppIconPicker";
import { AvatarStudio } from "./AvatarStudio";
import { SakuLogoMark } from "./SakuLogoMark";

interface OnboardingModalProps {
  uiPrefs: UiPrefs;
  routing: RoutingConfig;
  onVerifyProvider: (provider: ProviderId, baseUrl?: string) => Promise<VerifyProviderResult>;
  onSelectProviderModel: (provider: ProviderId, model: string) => Promise<void>;
  onRoutingUpdated?: (next: RoutingConfig) => void;
  onPickFolder: () => Promise<void>;
  onAddStarterNote: () => Promise<void>;
  onSaveProfileContext?: (profile: UserProfileContext, userName: string) => Promise<void>;
  onComplete: (nextPrefs: UiPrefs) => Promise<void>;
}

const PROVIDERS: Array<{
  id: ProviderId;
  label: string;
  subtitle: string;
  loginCmd?: string;
}> = [
  { id: "local", label: "Built-in Local AI", subtitle: "Offline Qwen3 model with zero API key" },
  {
    id: "gemini",
    label: "Google (agy)",
    subtitle: "Personal Google Free, AI Pro, or AI Ultra via agy CLI",
    loginCmd: "agy login",
  },
  { id: "ollama", label: "Ollama", subtitle: "Private local models running on your machine" },
  {
    id: "openai",
    label: "ChatGPT (codex)",
    subtitle: "ChatGPT Plus or Pro subscription via Codex CLI",
    loginCmd: "codex login",
  },
  {
    id: "anthropic",
    label: "Claude (claude)",
    subtitle: "Claude Pro or Max subscription via Claude CLI",
    loginCmd: "claude auth login",
  },
];

export const OnboardingModal: React.FC<OnboardingModalProps> = ({
  uiPrefs,
  routing,
  onVerifyProvider,
  onSelectProviderModel,
  onRoutingUpdated,
  onPickFolder,
  onAddStarterNote,
  onSaveProfileContext,
  onComplete,
}) => {
  const [step, setStep] = useState(0);
  const [direction, setDirection] = useState<1 | -1>(1);
  const [activeProvider, setActiveProvider] = useState<ProviderId>("local");
  const [userName, setUserName] = useState(uiPrefs.user_name || "");
  const [profession, setProfession] = useState(uiPrefs.user_profile?.profession || "");
  const [location, setLocation] = useState(uiPrefs.user_profile?.location || "");
  const [age, setAge] = useState(uiPrefs.user_profile?.age || "");
  const [interests, setInterests] = useState(uiPrefs.user_profile?.interests || "");
  const [starterFriend, setStarterFriend] = useState<AvatarId>(uiPrefs.default_avatar || "saku");
  const [appIcon, setAppIcon] = useState<AppIconId>(uiPrefs.app_icon || "default");
  const [customizations, setCustomizations] = useState<Record<AvatarId, AvatarCustomization>>(
    uiPrefs.avatar_customizations,
  );
  const [busyProvider, setBusyProvider] = useState<string | null>(null);
  const [providerFeedback, setProviderFeedback] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);
  const [sampleAdded, setSampleAdded] = useState(false);
  const [menuBarEnabled, setMenuBarEnabled] = useState(uiPrefs.menu_bar_enabled ?? true);
  const [shortcutEnabled, setShortcutEnabled] = useState(uiPrefs.quick_shortcut_enabled ?? true);
  const [autonomousHandoffs, setAutonomousHandoffs] = useState(uiPrefs.autonomous_handoffs ?? true);
  const [allowVaultWrites, setAllowVaultWrites] = useState(uiPrefs.allow_vault_writes ?? true);
  const [localStatus, setLocalStatus] = useState<LocalRuntimeStatus | null>(null);
  const [localSetupBusy, setLocalSetupBusy] = useState(false);

  useEffect(() => {
    api.getLocalRuntimeStatus?.().then(setLocalStatus).catch(() => {});
  }, []);

  const reducedMotion = uiPrefs.reduced_motion;

  const goStep = (next: number) => {
    setDirection(next > step ? 1 : -1);
    setStep(next);
  };

  const verify = async (prov: ProviderId) => {
    setBusyProvider(prov);
    setProviderFeedback(null);
    try {
      const res = await onVerifyProvider(prov);
      setProviderFeedback({
        kind: "success",
        text: `Enabled ${prov} (${res.models.length} models ready).`,
      });
    } catch (err) {
      setProviderFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusyProvider(null);
    }
  };

  const buildCleanProfile = (): UserProfileContext => {
    const out: UserProfileContext = {};
    if (profession.trim()) out.profession = profession.trim();
    if (location.trim()) out.location = location.trim();
    if (age.trim()) out.age = age.trim();
    if (interests.trim()) out.interests = interests.trim();
    return out;
  };

  const finish = async () => {
    const cleanName = userName.trim() || "Friend";
    const profile = buildCleanProfile();
    const hasProfile = Object.keys(profile).length > 0;
    if (hasProfile && onSaveProfileContext) {
      await onSaveProfileContext(profile, cleanName);
    }
    await onComplete({
      ...uiPrefs,
      user_name: cleanName,
      user_profile: hasProfile ? profile : uiPrefs.user_profile,
      default_avatar: starterFriend,
      app_icon: appIcon,
      avatar_customizations: customizations,
      menu_bar_enabled: menuBarEnabled,
      quick_shortcut_enabled: menuBarEnabled ? shortcutEnabled : false,
      autonomous_handoffs: autonomousHandoffs,
      allow_vault_writes: allowVaultWrites,
      onboarding_completed: true,
    });
  };

  const currentProviderMeta = PROVIDERS.find((p) => p.id === activeProvider) ?? PROVIDERS[0];
  const currentProviderModels = routing.provider_models[activeProvider] ?? [];
  const currentProviderEnabled = routing.enabled_providers.includes(activeProvider);

  return (
    <div className="modal-scrim" role="dialog" aria-modal="true" aria-label="Welcome to SAKU">
      <motion.div
        initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ type: "spring", bounce: 0, duration: 0.34 }}
        className="modal-card onboarding-card"
      >
        <div className="onboarding-progress" aria-hidden="true">
          {[0, 1, 2, 3].map((idx) => (
            <span key={idx} className={`progress-dot ${idx === step ? "active" : idx < step ? "done" : ""}`} />
          ))}
        </div>

        <motion.div
          key={step}
          initial={reducedMotion ? false : { opacity: 0, x: direction * 12 }}
          animate={{ opacity: 1, x: 0 }}
          transition={
            reducedMotion
              ? { duration: 0 }
              : { type: "spring", bounce: 0, duration: 0.26 }
          }
          className="onboarding-step"
        >
            {step === 0 && (
              <>
                <div className="onboarding-eyebrow">Step 1 of 4 · How SAKU Works</div>
                <div className="onboarding-welcome-hero">
                  <div className="onboarding-orbit-mark" aria-hidden="true">
                    <SakuLogoMark size={32} />
                  </div>
                  <h1 className="display-title" style={{ textAlign: "center" }}>
                    Meet SAKU
                  </h1>
                  <p className="muted-copy" style={{ margin: 0, textAlign: "center", maxWidth: 460 }}>
                    Your private, local-first workspace. Connect notes, pick a companion, and run local models or your existing AI subscriptions with zero API keys.
                  </p>
                </div>

                <label className="onboarding-name-field">
                  <span>What should Saku call you?</span>
                  <input
                    autoFocus
                    className="field-input"
                    placeholder="Your first name"
                    value={userName}
                    onChange={(e) => setUserName(e.target.value)}
                  />
                </label>

                <div className="onboarding-profile-section">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}>
                    <strong style={{ fontSize: "0.82rem" }}>Initial Context (Optional)</strong>
                    <button
                      type="button"
                      className="btn-ghost"
                      style={{ padding: "0.18rem 0.5rem", fontSize: "0.75rem" }}
                      onClick={() => {
                        setProfession("");
                        setLocation("");
                        setAge("");
                        setInterests("");
                        goStep(1);
                      }}
                    >
                      Skip details
                    </button>
                  </div>
                  <div className="onboarding-profile-grid">
                    <label>
                      <span>Profession</span>
                      <input
                        className="field-input"
                        placeholder="e.g. Designer, Engineer"
                        value={profession}
                        onChange={(e) => setProfession(e.target.value)}
                      />
                    </label>
                    <label>
                      <span>Location</span>
                      <input
                        className="field-input"
                        placeholder="e.g. Tokyo, London"
                        value={location}
                        onChange={(e) => setLocation(e.target.value)}
                      />
                    </label>
                    <label>
                      <span>Age (optional)</span>
                      <input
                        className="field-input"
                        placeholder="Optional"
                        value={age}
                        onChange={(e) => setAge(e.target.value)}
                      />
                    </label>
                    <label>
                      <span>Interests</span>
                      <input
                        className="field-input"
                        placeholder="e.g. AI, music, hiking"
                        value={interests}
                        onChange={(e) => setInterests(e.target.value)}
                      />
                    </label>
                  </div>
                </div>

                <div className="onboarding-highlights">
                  <span>Local Vault stays on disk</span>
                  <span>Local Qwen3, Ollama, or subscription CLIs</span>
                  <span>5 companions share context</span>
                </div>
              </>
            )}

            {step === 1 && (
              <>
                <div className="onboarding-eyebrow">Step 2 of 4 · Choose Your Starter Friend</div>
                <h2 className="section-title" style={{ fontSize: "1.35rem", textAlign: "center" }}>
                  Pick a companion
                </h2>
                <AvatarStudio
                  compact
                  activeFriendId={starterFriend}
                  customizations={customizations}
                  reducedMotion={uiPrefs.reduced_motion}
                  onSelectFriend={setStarterFriend}
                  onChangeCustomization={(id, next) =>
                    setCustomizations((prev) => ({ ...prev, [id]: next }))
                  }
                />
                <div style={{ width: "100%", marginTop: "0.75rem", display: "grid", gap: "0.4rem" }}>
                  <div className="muted-copy" style={{ fontSize: "0.76rem", textAlign: "center" }}>
                    Choose your app icon
                  </div>
                  <AppIconPicker compact value={appIcon} onChange={setAppIcon} />
                </div>
              </>
            )}

            {step === 2 && (
              <>
                <div className="onboarding-eyebrow">Step 3 of 4 · Connect AI Provider</div>
                <h2 className="section-title" style={{ fontSize: "1.35rem", textAlign: "center" }}>
                  Enable an AI provider
                </h2>
                <p className="muted-copy" style={{ margin: 0, textAlign: "center" }}>
                  Choose one provider to verify now — you can add more anytime in Settings.
                </p>

                <div className="segmented-row" role="tablist" aria-label="AI Providers" style={{ width: "100%" }}>
                  {PROVIDERS.map((p) => {
                    const enabled = routing.enabled_providers.includes(p.id);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        role="tab"
                        aria-selected={activeProvider === p.id}
                        className={`seg-btn ${activeProvider === p.id ? "active" : ""}`}
                        style={{ flex: 1 }}
                        onClick={() => {
                          setActiveProvider(p.id);
                          setProviderFeedback(null);
                        }}
                      >
                        {p.label}
                        {enabled && <CheckCircle2 size={12} />}
                      </button>
                    );
                  })}
                </div>

                {providerFeedback && (
                  <div
                    className={
                      providerFeedback.kind === "error"
                        ? "inline-alert-error"
                        : "inline-alert-success"
                    }
                    role={providerFeedback.kind === "error" ? "alert" : "status"}
                  >
                    {providerFeedback.kind === "error" ? (
                      <AlertCircle size={14} style={{ flexShrink: 0, marginTop: 2 }} />
                    ) : (
                      <CheckCircle2 size={14} style={{ flexShrink: 0, marginTop: 2, color: "var(--accent)" }} />
                    )}
                    <span>{providerFeedback.text}</span>
                  </div>
                )}

                <div className="provider-focus-card">
                  <div style={{ display: "grid", gap: "0.2rem" }}>
                    <strong>{currentProviderMeta.label}</strong>
                    <span className="muted-copy" style={{ fontSize: "0.8rem" }}>
                      {activeProvider === "ollama"
                        ? `${currentProviderMeta.subtitle} (${routing.ollama_url})`
                        : currentProviderMeta.subtitle}
                    </span>
                  </div>

                  {activeProvider === "local" ? (
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.6rem", flexWrap: "wrap" }}>
                      <span className="muted-copy" style={{ fontSize: "0.78rem" }}>
                        {localStatus
                          ? `${localStatus.total_ram_gb} GB RAM detected · Recommended: ${localStatus.recommended_model_id}`
                          : "Downloads once and runs privately offline."}
                      </span>
                      <button
                        type="button"
                        className="btn-primary"
                        disabled={localSetupBusy}
                        onClick={async () => {
                          setLocalSetupBusy(true);
                          setProviderFeedback(null);
                          const rec = localStatus?.recommended_model_id || "qwen3-4b-q4";
                          try {
                            const res = await api.setupLocalModel(rec);
                            setLocalStatus(res.status);
                            if (onRoutingUpdated && res.routing) {
                              onRoutingUpdated(res.routing);
                            } else {
                              await onSelectProviderModel("local", rec);
                            }
                            setProviderFeedback({
                              kind: "success",
                              text: `Built-in Local AI ready (${rec}).`,
                            });
                          } catch (err) {
                            setProviderFeedback({
                              kind: "error",
                              text: err instanceof Error ? err.message : String(err),
                            });
                          } finally {
                            setLocalSetupBusy(false);
                          }
                        }}
                      >
                        {localSetupBusy ? "Setting up..." : "Install & Enable Built-in AI"}
                      </button>
                    </div>
                  ) : activeProvider === "ollama" ? (
                    <div style={{ display: "flex", justifyContent: "flex-end" }}>
                      <button
                        type="button"
                        className="btn-primary"
                        disabled={busyProvider === "ollama"}
                        onClick={() => verify("ollama")}
                      >
                        {busyProvider === "ollama" ? "Checking..." : "Detect Ollama"}
                      </button>
                    </div>
                  ) : (
                    <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" }}>
                      <span className="muted-copy" style={{ fontSize: "0.78rem" }}>
                        Sign in locally with <code className="md-inline-code">{currentProviderMeta.loginCmd}</code>, then connect below.
                      </span>
                      <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap" }}>
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={async () => {
                            try {
                              const msg = await api.launchSubscriptionLogin(activeProvider);
                              setProviderFeedback({ kind: "success", text: msg });
                            } catch (err) {
                              setProviderFeedback({
                                kind: "error",
                                text: err instanceof Error ? err.message : String(err),
                              });
                            }
                          }}
                        >
                          <Terminal size={14} /> Sign In via Terminal
                        </button>
                        <button
                          type="button"
                          className="btn-primary"
                          disabled={busyProvider === activeProvider}
                          onClick={() => verify(activeProvider)}
                        >
                          {busyProvider === activeProvider
                            ? "Checking..."
                            : `Connect & Enable ${currentProviderMeta.label}`}
                        </button>
                      </div>
                    </div>
                  )}

                  {currentProviderEnabled && currentProviderModels.length > 0 && (
                    <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", paddingTop: "0.35rem", borderTop: "1px solid var(--border-subtle)" }}>
                      <CheckCircle2 size={15} style={{ color: "var(--accent)", flexShrink: 0 }} />
                      <span className="muted-copy" style={{ fontSize: "0.78rem", whiteSpace: "nowrap" }}>
                        {currentProviderModels.length} models:
                      </span>
                      <select
                        className="field-input"
                        style={{ flex: 1 }}
                        aria-label={`Default ${activeProvider} model`}
                        value={routing.selected_models[activeProvider] ?? currentProviderModels[0]}
                        onChange={(e) => onSelectProviderModel(activeProvider, e.target.value)}
                      >
                        {currentProviderModels.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              </>
            )}

            {step === 3 && (
              <>
                <div className="onboarding-eyebrow">Step 4 of 4 · Permissions, Quick Access & Knowledge</div>
                <h2 className="section-title" style={{ fontSize: "1.35rem", textAlign: "center" }}>
                  Permissions & starter context
                </h2>
                <p className="muted-copy" style={{ margin: 0, textAlign: "center" }}>
                  Set your defaults below — every option stays editable in Settings.
                </p>

                <div className="apple-inset-group">
                  <label className="apple-inset-row">
                    <div>
                      <strong>
                        {isNonMacDesktop()
                          ? "System Tray Quick Access + Alt+Space"
                          : "Menu Bar Quick Access + Option+Space"}
                      </strong>
                      <div className="muted-copy" style={{ fontSize: "0.76rem" }}>
                        Summon the floating Quick SAKU window from your{" "}
                        {isNonMacDesktop() ? "system tray" : "menu bar"} or shortcut.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={menuBarEnabled}
                      onChange={(e) => {
                        setMenuBarEnabled(e.target.checked);
                        setShortcutEnabled(e.target.checked);
                      }}
                    />
                  </label>

                  <label className="apple-inset-row">
                    <div>
                      <strong>Autonomous Friend Handoffs</strong>
                      <div className="muted-copy" style={{ fontSize: "0.76rem" }}>
                        Let companions tag specialists when a task spans research, creative, or planning.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={autonomousHandoffs}
                      onChange={(e) => setAutonomousHandoffs(e.target.checked)}
                    />
                  </label>

                  <label className="apple-inset-row">
                    <div>
                      <strong>Local Vault Auto-Save</strong>
                      <div className="muted-copy" style={{ fontSize: "0.76rem" }}>
                        Save requested summaries and project drafts directly inside your local Vault.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={allowVaultWrites}
                      onChange={(e) => setAllowVaultWrites(e.target.checked)}
                    />
                  </label>
                </div>

                <div style={{ display: "flex", gap: "0.65rem", flexWrap: "wrap", justifyContent: "center" }}>
                  <button type="button" className="btn-secondary" onClick={onPickFolder}>
                    <FolderPlus size={15} /> Link Notes Folder
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={sampleAdded}
                    onClick={async () => {
                      await onAddStarterNote();
                      setSampleAdded(true);
                    }}
                  >
                    <StickyNote size={15} /> {sampleAdded ? "Sample Brief Added ✓" : "Add Sample Project Brief"}
                  </button>
                </div>
              </>
            )}
          </motion.div>

        <div className="onboarding-footer">
          <button type="button" className="btn-ghost" onClick={finish}>
            Skip for now
          </button>
          <div style={{ display: "flex", gap: "0.5rem" }}>
            {step > 0 && (
              <button type="button" className="btn-secondary" onClick={() => goStep(step - 1)}>
                Back
              </button>
            )}
            {step < 3 ? (
              <button type="button" className="btn-primary" onClick={() => goStep(step + 1)}>
                Continue
              </button>
            ) : (
              <button type="button" className="btn-primary" onClick={finish}>
                Finish Setup
              </button>
            )}
          </div>
        </div>
      </motion.div>
    </div>
  );
};
