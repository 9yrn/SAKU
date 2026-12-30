import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Columns2,
  Edit3,
  Eye,
  FilePlus2,
  FileText,
  Folder,
  FolderPlus,
  HardDrive,
  KeyRound,
  LayoutDashboard,
  LayoutGrid,
  LayoutList,
  Lock,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
  Unlock,
  Upload,
  X,
} from "lucide-react";
import { api } from "../bridge";
import type {
  IndexStats,
  UiPrefs,
  VaultAuthStatus,
  VaultFsEntry,
  VaultOverviewMeta,
  VaultTrashItem,
  VaultTreeNode,
} from "../types";
import { CharacterAvatar } from "./CharacterAvatar";
import { CopyConfirmButton } from "./CopyConfirmButton";
import { FluidTabs } from "./FluidTabs";
import { MarkdownMessage } from "./MarkdownMessage";

interface VaultExplorerViewProps {
  vaultPath: string;
  uiPrefs: UiPrefs;
  initialCreateOpen?: boolean;
  onConsumeInitialCreate?: () => void;
  onVaultMutated: () => Promise<void>;
  stats?: IndexStats;
  syncing?: boolean;
  onResync?: () => void;
  onGoSources?: () => void;
  onDropTextOrFiles?: (text: string, files: FileList | null) => void;
}

type VaultViewMode = "overview" | "list" | "cards" | "split" | "trash";

const FOLDER_OPTIONS = [
  "00-inbox",
  "01-daily",
  "02-projects",
  "03-knowledge",
  "04-apps/web-clips",
  "04-apps/calendar",
  "04-apps/chat-exports",
  "04-apps/email",
  "04-apps/feeds",
  "04-apps/bookmarks",
];

const FOLDER_FRIENDLY_LABELS: Record<string, string> = {
  "00-inbox": "Inbox",
  "01-daily": "Daily Notes",
  "02-projects": "Projects",
  "03-knowledge": "Knowledge",
  "04-apps": "Connected Apps",
  "05-agents": "Agent Logs",
};

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatShortDate(unix: number): string {
  if (!unix) return "—";
  try {
    return new Date(unix * 1000).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
    });
  } catch {
    return "—";
  }
}

function daysRemaining(expiresAt: number): number {
  const now = Math.floor(Date.now() / 1000);
  return Math.max(0, Math.ceil((expiresAt - now) / 86400));
}

export const VaultExplorerView: React.FC<VaultExplorerViewProps> = ({
  vaultPath,
  uiPrefs,
  initialCreateOpen,
  onConsumeInitialCreate,
  onVaultMutated,
  stats,
  syncing = false,
  onResync,
  onGoSources,
  onDropTextOrFiles,
}) => {
  const [trayDropActive, setTrayDropActive] = useState(false);
  const [auth, setAuth] = useState<VaultAuthStatus | null>(null);
  const [tree, setTree] = useState<VaultTreeNode[]>([]);
  const [trashItems, setTrashItems] = useState<VaultTrashItem[]>([]);
  const [overviewMeta, setOverviewMeta] = useState<VaultOverviewMeta | null>(null);
  const [viewMode, setViewMode] = useState<VaultViewMode>("overview");
  const [folderFilter, setFolderFilter] = useState<string>("all");
  const [selectedRel, setSelectedRel] = useState<string>("INDEX.md");
  const [content, setContent] = useState<string>("");
  const [draftContent, setDraftContent] = useState<string>("");
  const [editMode, setEditMode] = useState(false);
  const [filterText, setFilterText] = useState("");
  const [collapsedDirs, setCollapsedDirs] = useState<Record<string, boolean>>({});
  const [passcodeInput, setPasscodeInput] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const [confirmEmptyTrash, setConfirmEmptyTrash] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Security setup/policy popover
  const [securityOpen, setSecurityOpen] = useState(false);
  const [newPasscode, setNewPasscode] = useState("");
  const [removePasscode, setRemovePasscode] = useState("");
  const [autoLockMinutes, setAutoLockMinutes] = useState(15);
  const [shieldAi, setShieldAi] = useState(false);

  // New note modal/inline composer
  const [creating, setCreating] = useState(Boolean(initialCreateOpen));
  const [newFolder, setNewFolder] = useState("00-inbox");
  const [newTitle, setNewTitle] = useState("");
  const [newBody, setNewBody] = useState("");
  const [renameDraft, setRenameDraft] = useState("");

  useEffect(() => {
    if (initialCreateOpen) {
      setCreating(true);
      onConsumeInitialCreate?.();
    }
  }, [initialCreateOpen, onConsumeInitialCreate]);

  const refreshTrashAndMeta = async () => {
    const [trash, meta] = await Promise.all([
      typeof api.vaultListTrash === "function"
        ? api.vaultListTrash().catch(() => [])
        : Promise.resolve([]),
      typeof api.vaultGetOverview === "function"
        ? api.vaultGetOverview().catch(() => null)
        : Promise.resolve(null),
    ]);
    setTrashItems(trash);
    setOverviewMeta(meta);
  };

  const loadTreeAndFile = async (preferredRel?: string) => {
    const nodes = await api.vaultListTree();
    setTree(nodes);
    await refreshTrashAndMeta();
    const allFiles = nodes.flatMap((n) => n.files);
    const pick =
      allFiles.find((f) => f.rel_path === (preferredRel ?? selectedRel)) ??
      allFiles[0] ??
      null;
    if (pick) {
      setSelectedRel(pick.rel_path);
      const raw = (await api.vaultReadFile(pick.rel_path)) ?? "";
      setContent(raw);
      setDraftContent(raw);
      setRenameDraft(pick.name.replace(/\.md$/i, ""));
    } else {
      setSelectedRel("");
      setContent("");
      setDraftContent("");
    }
  };

  useEffect(() => {
    let active = true;
    api
      .vaultAuthStatus()
      .then(async (st) => {
        if (!active) return;
        setAutoLockMinutes(st.auto_lock_minutes);
        setShieldAi(st.shield_ai_when_locked);
        if (st.unlocked) {
          await loadTreeAndFile("INDEX.md");
        }
        if (!active) return;
        setAuth(st);
      })
      .catch((err) => {
        if (active) setErrorMsg(err instanceof Error ? err.message : String(err));
      });
    return () => {
      active = false;
    };
  }, []);

  const handleOpenFile = async (entry: VaultFsEntry) => {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const raw = await api.vaultReadFile(entry.rel_path);
      setSelectedRel(entry.rel_path);
      setContent(raw);
      setDraftContent(raw);
      setRenameDraft(entry.name.replace(/\.md$/i, ""));
      setEditMode(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
      const st = await api.vaultAuthStatus().catch(() => null);
      if (st) setAuth(st);
    }
  };

  const handleUploadFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    if (typeof api.vaultUploadBytes !== "function") return;
    setErrorMsg(null);
    const targetFolder =
      folderFilter !== "all" && folderFilter !== "" ? folderFilter : "00-inbox";
    let lastRel = "";
    try {
      for (const file of Array.from(files)) {
        if (file.size > 10 * 1024 * 1024) {
          throw new Error(`${file.name} exceeds the 10 MB upload limit.`);
        }
        const bytes = Array.from(new Uint8Array(await file.arrayBuffer()));
        const [rel] = await api.vaultUploadBytes(targetFolder, file.name, bytes);
        lastRel = rel;
      }
      if (lastRel) {
        await loadTreeAndFile(lastRel);
        await onVaultMutated();
        setStatusMsg(`Uploaded ${files.length} file${files.length > 1 ? "s" : ""} to Vault.`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const filteredTree = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return tree;
    return tree
      .map((node) => ({
        ...node,
        files: node.files.filter(
          (f) =>
            f.name.toLowerCase().includes(q) ||
            f.rel_path.toLowerCase().includes(q) ||
            f.summary.toLowerCase().includes(q),
        ),
      }))
      .filter((n) => n.files.length > 0 || n.name.toLowerCase().includes(q));
  }, [tree, filterText]);

  const folderNodes = useMemo(
    () => tree.filter((n) => n.rel_path !== ""),
    [tree],
  );

  const visibleFiles = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    return tree
      .filter((n) => folderFilter === "all" || n.rel_path === folderFilter)
      .flatMap((n) => n.files)
      .filter((f) => {
        if (!q) return true;
        return (
          f.name.toLowerCase().includes(q) ||
          f.rel_path.toLowerCase().includes(q) ||
          f.summary.toLowerCase().includes(q)
        );
      });
  }, [tree, folderFilter, filterText]);

  const computedStorage = useMemo(() => {
    if (overviewMeta) return overviewMeta;
    const all = tree.flatMap((n) => n.files);
    const total_bytes = all.reduce((acc, f) => acc + f.size_bytes, 0);
    return {
      total_bytes,
      total_files: all.length,
      trash_bytes: trashItems.reduce((acc, t) => acc + t.size_bytes, 0),
      trash_files: trashItems.length,
      by_folder: folderNodes.map((n) => ({
        folder: n.rel_path,
        label: n.name,
        file_count: n.file_count,
        size_bytes: n.files.reduce((acc, f) => acc + f.size_bytes, 0),
      })),
      recent_activity: [],
    } satisfies VaultOverviewMeta;
  }, [overviewMeta, tree, trashItems, folderNodes]);

  const currentFolder = useMemo(() => {
    if (!selectedRel.includes("/")) return "00-inbox";
    return selectedRel.slice(0, selectedRel.lastIndexOf("/"));
  }, [selectedRel]);

  if (!auth) {
    return (
      <div className="vault-lock-wrap">
        <div className="bento-card vault-lock-card">
          <p className="muted-copy" style={{ margin: 0 }}>Checking Vault Security…</p>
        </div>
      </div>
    );
  }

  if (auth.configured && !auth.unlocked) {
    return (
      <div className="vault-lock-wrap">
        <form
          className="bento-card vault-lock-card"
          onSubmit={async (e) => {
            e.preventDefault();
            setErrorMsg(null);
            try {
              const st = await api.vaultAuthUnlock(passcodeInput);
              setAuth(st);
              setPasscodeInput("");
              if (st.unlocked) {
                await loadTreeAndFile("INDEX.md");
              }
            } catch (err) {
              setErrorMsg(err instanceof Error ? err.message : String(err));
            }
          }}
        >
          <CharacterAvatar
            avatarId={uiPrefs.default_avatar}
            customization={uiPrefs.avatar_customizations[uiPrefs.default_avatar]}
            state="vault_locked"
            reducedMotion={uiPrefs.reduced_motion}
            size={64}
          />
          <span className="pill">
            <Lock size={13} /> Passcode Protected Vault
          </span>
          <h2 className="section-title" style={{ fontSize: "1.2rem", margin: 0 }}>
            Unlock SAKU Context Vault
          </h2>
          <p className="muted-copy" style={{ margin: 0, fontSize: "0.84rem" }}>
            Enter your passcode to browse, read, edit, and organize local vault files
            {auth.shield_ai_when_locked ? " (also currently shielded from AI retrieval)." : "."}
          </p>
          <input
            type="password"
            autoFocus
            className="field-input"
            placeholder="Enter vault passcode"
            value={passcodeInput}
            onChange={(e) => setPasscodeInput(e.target.value)}
          />
          {errorMsg && (
            <div role="alert" className="pane-error" style={{ width: "100%" }}>
              {errorMsg}
            </div>
          )}
          <button type="submit" className="btn-primary" style={{ width: "100%", justifyContent: "center" }}>
            <Unlock size={15} /> Unlock Vault
          </button>
        </form>
      </div>
    );
  }

  const isIndex = selectedRel === "INDEX.md";

  const renderReaderCard = () => (
    <section className="bento-card vault-reader-pane">
      {selectedRel ? (
        <>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem", flexWrap: "wrap", borderBottom: "1px solid var(--border-subtle)", paddingBottom: "0.55rem" }}>
            <div>
              <strong style={{ fontSize: "0.94rem", fontFamily: "var(--font-mono)" }}>
                {selectedRel === "INDEX.md" ? "Vault Overview · INDEX" : `Path: ${selectedRel}`}
              </strong>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
              {!editMode && (
                <CopyConfirmButton
                  value={content}
                  copyText="Copy"
                  copiedText="Copied"
                  ariaLabel="Copy vault file content"
                  reducedMotion={uiPrefs.reduced_motion}
                  onCopied={() => setStatusMsg("Copied file contents.")}
                />
              )}
              {!isIndex && (
                <>
                  <select
                    aria-label="Move file to folder"
                    className="pane-model-select"
                    value={currentFolder}
                    onChange={async (e) => {
                      setErrorMsg(null);
                      try {
                        const [nextRel] = await api.vaultMoveFile(selectedRel, e.target.value);
                        await loadTreeAndFile(nextRel);
                        await onVaultMutated();
                        setStatusMsg(`Moved to ${nextRel}`);
                      } catch (err) {
                        setErrorMsg(err instanceof Error ? err.message : String(err));
                      }
                    }}
                  >
                    {FOLDER_OPTIONS.map((f) => (
                      <option key={f} value={f}>
                        Move: {f}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    className={editMode ? "btn-secondary" : "btn-ghost"}
                    style={{ padding: "0.3rem 0.6rem", fontSize: "0.78rem" }}
                    onClick={() => setEditMode((v) => !v)}
                  >
                    {editMode ? (
                      <>
                        <Eye size={13} /> Read
                      </>
                    ) : (
                      <>
                        <Edit3 size={13} /> Edit
                      </>
                    )}
                  </button>

                  {editMode && (
                    <button
                      type="button"
                      className="btn-primary"
                      style={{ padding: "0.3rem 0.7rem", fontSize: "0.78rem" }}
                      onClick={async () => {
                        setErrorMsg(null);
                        try {
                          await api.vaultWriteFile(selectedRel, draftContent);
                          setContent(draftContent);
                          setEditMode(false);
                          await loadTreeAndFile(selectedRel);
                          await onVaultMutated();
                          setStatusMsg(`Saved ${selectedRel}`);
                        } catch (err) {
                          setErrorMsg(err instanceof Error ? err.message : String(err));
                        }
                      }}
                    >
                      <Save size={13} /> Save File
                    </button>
                  )}

                  <button
                    type="button"
                    className="btn-ghost"
                    aria-label="Delete vault file"
                    style={{ padding: "0.3rem 0.5rem" }}
                    onClick={async () => {
                      setErrorMsg(null);
                      try {
                        const removedPath = selectedRel;
                        await api.vaultDeleteFile(removedPath);
                        await loadTreeAndFile("INDEX.md");
                        await onVaultMutated();
                        setStatusMsg(`Moved ${removedPath} to Recently Deleted.`);
                      } catch (err) {
                        setErrorMsg(err instanceof Error ? err.message : String(err));
                      }
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </>
              )}
            </div>
          </div>

          {!isIndex && (
            <div style={{ display: "flex", gap: "0.4rem", alignItems: "center" }}>
              <input
                aria-label="Rename vault file"
                className="field-input"
                style={{ maxWidth: 260, fontSize: "0.78rem", padding: "0.32rem 0.55rem" }}
                value={renameDraft}
                onChange={(e) => setRenameDraft(e.target.value)}
              />
              <button
                type="button"
                className="btn-secondary"
                style={{ fontSize: "0.76rem", padding: "0.32rem 0.65rem" }}
                onClick={async () => {
                  if (!renameDraft.trim()) return;
                  setErrorMsg(null);
                  try {
                    const [nextRel] = await api.vaultMoveFile(
                      selectedRel,
                      currentFolder,
                      renameDraft.trim(),
                    );
                    await loadTreeAndFile(nextRel);
                    await onVaultMutated();
                  } catch (err) {
                    setErrorMsg(err instanceof Error ? err.message : String(err));
                  }
                }}
              >
                Rename
              </button>
            </div>
          )}

          <div className="vault-file-body">
            {editMode && !isIndex ? (
              <textarea
                aria-label="Vault Markdown Editor"
                className="field-input"
                rows={12}
                style={{ fontFamily: "var(--font-mono)", fontSize: "0.84rem" }}
                value={draftContent}
                onChange={(e) => setDraftContent(e.target.value)}
              />
            ) : (
              <MarkdownMessage text={content} citations={[]} />
            )}
          </div>
        </>
      ) : (
        <p className="muted-copy">Select a file from your vault to inspect or edit.</p>
      )}
    </section>
  );

  return (
    <div className="vault-shell">
      <header className="bento-card vault-toolbar">
        <div style={{ display: "flex", alignItems: "center", gap: "0.55rem", flexWrap: "wrap" }}>
          <strong style={{ fontSize: "1rem", display: "inline-flex", alignItems: "center", gap: 6 }}>
            <ShieldCheck size={17} style={{ color: "var(--accent)" }} /> Organized Context Vault
          </strong>
          {vaultPath && (
            <span className="pill" style={{ fontSize: "0.73rem" }}>
              {vaultPath}
            </span>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap", position: "relative" }}>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => setCreating((v) => !v)}
          >
            <FilePlus2 size={14} /> + New Note
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={async () => {
              setErrorMsg(null);
              try {
                const nodes = await api.vaultRebuildIndex();
                setTree(nodes);
                await refreshTrashAndMeta();
                setStatusMsg("Rebuilt INDEX.md across organized folders.");
                if (selectedRel === "INDEX.md") {
                  const raw = await api.vaultReadFile("INDEX.md");
                  setContent(raw);
                  setDraftContent(raw);
                }
              } catch (err) {
                setErrorMsg(err instanceof Error ? err.message : String(err));
              }
            }}
          >
            <RefreshCw size={14} /> Rebuild INDEX.md
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => setSecurityOpen((v) => !v)}
          >
            <KeyRound size={14} /> {auth.configured ? "Vault Security" : "Protect Vault"}
          </button>
          {auth.configured && (
            <button
              type="button"
              className="btn-primary"
              onClick={async () => {
                const st = await api.vaultAuthLock();
                setAuth(st);
                setTree([]);
                setContent("");
                setDraftContent("");
              }}
            >
              <Lock size={14} /> Lock Vault
            </button>
          )}

          {securityOpen && (
            <div className="popover-panel" style={{ top: "calc(100% + 8px)", right: 0, width: 330 }}>
              <strong style={{ fontSize: "0.88rem", display: "block", marginBottom: "0.5rem" }}>
                Vault File System Security
              </strong>
              <label style={{ fontSize: "0.78rem", display: "grid", gap: "0.25rem", marginBottom: "0.5rem" }}>
                Auto-lock timer
                <select
                  aria-label="Auto-lock timer"
                  className="field-input"
                  value={String(autoLockMinutes)}
                  onChange={(e) => setAutoLockMinutes(Number(e.target.value))}
                >
                  <option value="5">5 minutes</option>
                  <option value="15">15 minutes</option>
                  <option value="30">30 minutes</option>
                  <option value="0">Manual lock only</option>
                </select>
              </label>

              <label className="permission-toggle-row" style={{ marginBottom: "0.6rem" }}>
                <span style={{ fontSize: "0.78rem" }}>Shield vault from AI while locked</span>
                <input
                  type="checkbox"
                  checked={shieldAi}
                  onChange={(e) => setShieldAi(e.target.checked)}
                />
              </label>

              {!auth.configured ? (
                <div style={{ display: "grid", gap: "0.45rem" }}>
                  <input
                    type="password"
                    className="field-input"
                    placeholder="New passcode (min 4 chars)"
                    value={newPasscode}
                    onChange={(e) => setNewPasscode(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={async () => {
                      setErrorMsg(null);
                      try {
                        const st = await api.vaultAuthSetup(newPasscode, autoLockMinutes, shieldAi);
                        setAuth(st);
                        setNewPasscode("");
                        setSecurityOpen(false);
                        setStatusMsg("Vault passcode protection enabled.");
                      } catch (err) {
                        setErrorMsg(err instanceof Error ? err.message : String(err));
                      }
                    }}
                  >
                    Enable Vault Lock
                  </button>
                </div>
              ) : (
                <div style={{ display: "grid", gap: "0.45rem" }}>
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={async () => {
                      setErrorMsg(null);
                      try {
                        const st = await api.vaultAuthUpdatePolicy(autoLockMinutes, shieldAi);
                        setAuth(st);
                        setSecurityOpen(false);
                        setStatusMsg("Security policy updated.");
                      } catch (err) {
                        setErrorMsg(err instanceof Error ? err.message : String(err));
                      }
                    }}
                  >
                    Save Policy
                  </button>
                  <div style={{ display: "flex", gap: "0.35rem" }}>
                    <input
                      type="password"
                      className="field-input"
                      style={{ flex: 1 }}
                      placeholder="Current passcode to remove"
                      value={removePasscode}
                      onChange={(e) => setRemovePasscode(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn-ghost"
                      onClick={async () => {
                        setErrorMsg(null);
                        try {
                          const st = await api.vaultAuthDisable(removePasscode);
                          setAuth(st);
                          setRemovePasscode("");
                          setSecurityOpen(false);
                          setStatusMsg("Vault passcode lock removed.");
                        } catch (err) {
                          setErrorMsg(err instanceof Error ? err.message : String(err));
                        }
                      }}
                    >
                      Disable
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </header>

      {/* View Switcher Bar */}
      <FluidTabs
        layoutId="vault-fluid-tab"
        ariaLabel="Vault Views"
        className="vault-view-tabs fluid-tabs"
        tabClassName="vault-view-tab fluid-tab-btn"
        reducedMotion={uiPrefs.reduced_motion}
        activeId={viewMode}
        onChange={(nextId) => {
          const next = nextId as VaultViewMode;
          setViewMode(next);
          if (next === "trash") {
            void refreshTrashAndMeta();
          }
        }}
        tabs={[
          { id: "overview", label: "Overview", icon: <LayoutDashboard size={14} strokeWidth={1.5} /> },
          { id: "list", label: "List", icon: <LayoutList size={14} strokeWidth={1.5} /> },
          { id: "cards", label: "Cards", icon: <LayoutGrid size={14} strokeWidth={1.5} /> },
          { id: "split", label: "Split Reader", icon: <Columns2 size={14} strokeWidth={1.5} /> },
          {
            id: "trash",
            label: "Recently Deleted",
            icon: <Trash2 size={14} strokeWidth={1.5} />,
            badge: trashItems.length > 0 ? <span className="pill">{trashItems.length}</span> : undefined,
          },
        ]}
      />

      {creating && (
        <div className="bento-card" style={{ display: "grid", gap: "0.5rem" }}>
          <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
            <select
              aria-label="New note folder"
              className="field-input"
              style={{ maxWidth: 210 }}
              value={newFolder}
              onChange={(e) => setNewFolder(e.target.value)}
            >
              {FOLDER_OPTIONS.map((f) => (
                <option key={f} value={f}>
                  {f}/
                </option>
              ))}
            </select>
            <input
              className="field-input"
              style={{ flex: 1 }}
              placeholder="Note title"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
            />
          </div>
          <textarea
            className="field-input"
            rows={4}
            placeholder="Write concise Markdown content..."
            value={newBody}
            onChange={(e) => setNewBody(e.target.value)}
          />
          <div style={{ display: "flex", gap: "0.5rem", justifyContent: "flex-end" }}>
            <button type="button" className="btn-ghost" onClick={() => setCreating(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn-primary"
              onClick={async () => {
                setErrorMsg(null);
                try {
                  const [rel] = await api.vaultCreateFile(newFolder, newTitle, newBody);
                  setCreating(false);
                  setNewTitle("");
                  setNewBody("");
                  await loadTreeAndFile(rel);
                  await onVaultMutated();
                  setStatusMsg(`Created ${rel}`);
                } catch (err) {
                  setErrorMsg(err instanceof Error ? err.message : String(err));
                }
              }}
            >
              Create Note
            </button>
          </div>
        </div>
      )}

      {viewMode === "trash" ? (
        <section className="bento-card" style={{ display: "grid", gap: "0.85rem" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
            <div>
              <h2 className="section-title" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <Trash2 size={16} strokeWidth={1.5} /> Recently Deleted Context Files
              </h2>
              <p className="muted-copy" style={{ margin: "0.15rem 0 0", fontSize: "0.8rem" }}>
                Deleted files stay isolated from AI search for 30 days before auto-purge. Restore anytime.
              </p>
            </div>
            {trashItems.length > 0 && (
              <div style={{ display: "flex", gap: "0.4rem", alignItems: "center" }}>
                {confirmEmptyTrash ? (
                  <>
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={async () => {
                        setErrorMsg(null);
                        try {
                          const next = await api.vaultEmptyTrash();
                          setTrashItems(next);
                          setConfirmEmptyTrash(false);
                          await refreshTrashAndMeta();
                          setStatusMsg("Trash emptied permanently.");
                        } catch (err) {
                          setErrorMsg(err instanceof Error ? err.message : String(err));
                        }
                      }}
                    >
                      Confirm Empty Trash
                    </button>
                    <button
                      type="button"
                      className="btn-ghost"
                      onClick={() => setConfirmEmptyTrash(false)}
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => setConfirmEmptyTrash(true)}
                  >
                    <Trash2 size={14} /> Empty Trash
                  </button>
                )}
              </div>
            )}
          </div>

          {trashItems.length === 0 ? (
            <p className="muted-copy" style={{ margin: 0 }}>
              Recently Deleted is empty.
            </p>
          ) : (
            <div className="vault-trash-list">
              {trashItems.map((item) => (
                <div key={item.id} className="vault-trash-row">
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: "0.86rem" }}>{item.name}</div>
                    <div className="muted-copy" style={{ fontSize: "0.75rem", fontFamily: "var(--font-mono)" }}>
                      {item.original_rel_path} · {formatBytes(item.size_bytes)} · {daysRemaining(item.expires_at)}d left
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: "0.4rem", flexShrink: 0 }}>
                    <button
                      type="button"
                      className="btn-secondary"
                      aria-label={`Restore ${item.name}`}
                      onClick={async () => {
                        setErrorMsg(null);
                        try {
                          const [restoredRel] = await api.vaultRestoreFile(item.id);
                          await loadTreeAndFile(restoredRel);
                          await onVaultMutated();
                          setStatusMsg(`Restored ${restoredRel}`);
                        } catch (err) {
                          setErrorMsg(err instanceof Error ? err.message : String(err));
                        }
                      }}
                    >
                      <RotateCcw size={13} /> Restore
                    </button>
                    <button
                      type="button"
                      className="btn-ghost"
                      aria-label={`Delete ${item.name} permanently`}
                      onClick={async () => {
                        setErrorMsg(null);
                        try {
                          const next = await api.vaultPurgeTrashItem(item.id);
                          setTrashItems(next);
                          await refreshTrashAndMeta();
                          setStatusMsg(`Permanently deleted ${item.name}.`);
                        } catch (err) {
                          setErrorMsg(err instanceof Error ? err.message : String(err));
                        }
                      }}
                    >
                      <Trash2 size={13} /> Purge
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : viewMode === "split" ? (
        <div className="vault-explorer-grid">
          <aside className="bento-card vault-tree-pane" aria-label="Vault directory tree">
            <input
              className="field-input"
              placeholder="Filter vault files..."
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
            />
            <div className="vault-tree-list">
              {filteredTree.map((node) => {
                const collapsed = collapsedDirs[node.name] ?? false;
                return (
                  <div key={node.name} className="vault-folder-group">
                    <button
                      type="button"
                      className="btn-ghost"
                      style={{ width: "100%", justifyContent: "space-between", padding: "0.3rem 0.45rem" }}
                      onClick={() =>
                        setCollapsedDirs((prev) => ({ ...prev, [node.name]: !collapsed }))
                      }
                    >
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 650, fontSize: "0.82rem" }}>
                        {collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                        <Folder size={14} style={{ color: "var(--accent)" }} />
                        {node.name}
                      </span>
                      <span className="pill" style={{ fontSize: "0.7rem", padding: "0.1rem 0.45rem" }}>
                        {node.file_count}
                      </span>
                    </button>
                    {!collapsed && (
                      <div style={{ display: "grid", gap: "0.25rem", paddingLeft: "0.55rem" }}>
                        {node.files.length === 0 ? (
                          <span className="muted-copy" style={{ fontSize: "0.74rem", padding: "0.2rem 0.4rem" }}>
                            {node.description}
                          </span>
                        ) : (
                          node.files.map((f) => (
                            <button
                              key={f.rel_path}
                              type="button"
                              className={`vault-file-row ${selectedRel === f.rel_path ? "active" : ""}`}
                              onClick={() => void handleOpenFile(f)}
                            >
                              <div style={{ fontWeight: 600, fontSize: "0.8rem" }}>{f.name}</div>
                              {f.summary && (
                                <div className="muted-copy" style={{ fontSize: "0.72rem", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                                  {f.summary}
                                </div>
                              )}
                            </button>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </aside>
          {renderReaderCard()}
        </div>
      ) : (
        <div className="vault-layout-with-rail">
          <div className="vault-main-col">
            {/* Folder Summary Cards (Overview mode) */}
            {viewMode === "overview" && (
              <section className="vault-folder-cards" aria-label="Vault folders">
                {folderNodes.map((node) => {
                  const bytes = node.files.reduce((acc, f) => acc + f.size_bytes, 0);
                  const active = folderFilter === node.rel_path;
                  return (
                    <button
                      key={node.rel_path}
                      type="button"
                      className={`vault-folder-card ${active ? "active" : ""}`}
                      onClick={() =>
                        setFolderFilter((cur) => (cur === node.rel_path ? "all" : node.rel_path))
                      }
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <Folder size={16} strokeWidth={1.6} style={{ color: "var(--accent)" }} />
                        <span className="meta-stat">{formatBytes(bytes)}</span>
                      </div>
                      <strong style={{ fontSize: "0.84rem" }}>{node.name}</strong>
                      <span className="muted-copy" style={{ fontSize: "0.74rem" }}>
                        {node.file_count} {node.file_count === 1 ? "file" : "files"}
                      </span>
                    </button>
                  );
                })}
              </section>
            )}

            {/* Inline Drag & Drop / Upload Zone */}
            {viewMode !== "list" && (
              <div
                className={`vault-upload-dropzone ${dropActive ? "active" : ""}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDropActive(true);
                }}
                onDragLeave={() => setDropActive(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDropActive(false);
                  void handleUploadFiles(e.dataTransfer.files);
                }}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  aria-label="Upload file to vault"
                  style={{ display: "none" }}
                  accept=".md,.markdown,.txt,.pdf,.csv,.json,.html,.htm,.eml,.emlx"
                  onChange={(e) => void handleUploadFiles(e.target.files)}
                />
                <button
                  type="button"
                  className="btn-ghost"
                  style={{ width: "100%", justifyContent: "center", gap: "0.5rem" }}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload size={15} strokeWidth={1.6} />
                  <span>Click to upload or drop files into Vault</span>
                  <span className="muted-copy" style={{ fontSize: "0.75rem" }}>
                    (.md, .txt, .pdf, .eml, .csv, .json)
                  </span>
                </button>
              </div>
            )}

            {/* File List / Cards + Reader */}
            <section className="bento-card" style={{ display: "grid", gap: "0.65rem" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "0.45rem" }}>
                  <h2 className="section-title">Vault Files</h2>
                  <span className="pill">{visibleFiles.length} total</span>
                  {folderFilter !== "all" && (
                    <button
                      type="button"
                      className="btn-ghost"
                      style={{ fontSize: "0.74rem", padding: "0.2rem 0.45rem" }}
                      onClick={() => setFolderFilter("all")}
                    >
                      Show all folders ×
                    </button>
                  )}
                </div>
                <input
                  className="field-input"
                  style={{ maxWidth: 240, padding: "0.35rem 0.6rem", fontSize: "0.8rem" }}
                  placeholder="Filter vault files..."
                  value={filterText}
                  onChange={(e) => setFilterText(e.target.value)}
                />
              </div>

              {viewMode === "cards" ? (
                <div className="vault-cards-grid">
                  {visibleFiles.map((f) => (
                    <button
                      key={f.rel_path}
                      type="button"
                      className={`vault-file-card ${selectedRel === f.rel_path ? "active" : ""}`}
                      onClick={() => void handleOpenFile(f)}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <FileText size={15} style={{ color: "var(--accent)" }} />
                        <span className="meta-stat">{formatBytes(f.size_bytes)}</span>
                      </div>
                      <strong style={{ fontSize: "0.82rem", textAlign: "left" }}>{f.name}</strong>
                      {f.summary && (
                        <span className="muted-copy" style={{ fontSize: "0.74rem", textAlign: "left" }}>
                          {f.summary}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="vault-file-table">
                  {visibleFiles.map((f) => (
                    <button
                      key={f.rel_path}
                      type="button"
                      className={`vault-table-row ${selectedRel === f.rel_path ? "active" : ""}`}
                      onClick={() => void handleOpenFile(f)}
                    >
                      <span style={{ display: "flex", alignItems: "center", gap: "0.45rem", minWidth: 0 }}>
                        <FileText size={14} style={{ color: "var(--accent)", flexShrink: 0 }} />
                        <span style={{ fontWeight: 600, fontSize: "0.82rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {f.name}
                        </span>
                      </span>
                      <span className="meta-stat">{formatBytes(f.size_bytes)}</span>
                      <span className="meta-stat">{formatShortDate(f.updated_at)}</span>
                    </button>
                  ))}
                </div>
              )}
            </section>

            {renderReaderCard()}
          </div>

          {/* Right Rail: Local Context Tray + Vault Storage + Recent Activity */}
          <aside className="vault-right-rail" aria-label="Vault storage and activity">
            {(stats || onResync || onDropTextOrFiles) && (
              <section
                className={`bento-card vault-context-tray ${trayDropActive ? "drop-card active" : ""}`}
                onDragOver={(e) => {
                  if (!onDropTextOrFiles) return;
                  e.preventDefault();
                  setTrayDropActive(true);
                }}
                onDragLeave={() => setTrayDropActive(false)}
                onDrop={(e) => {
                  if (!onDropTextOrFiles) return;
                  e.preventDefault();
                  setTrayDropActive(false);
                  const text = e.dataTransfer.getData("text/plain");
                  onDropTextOrFiles(text, e.dataTransfer.files);
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                  <h2 className="section-title" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <FolderPlus size={15} strokeWidth={1.6} /> Local Context Tray
                  </h2>
                  {onGoSources && (
                    <button type="button" className="btn-ghost" style={{ padding: "2px 6px", fontSize: "0.75rem" }} onClick={onGoSources}>
                      Manage
                    </button>
                  )}
                </div>

                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {onResync && (
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ flex: 1, fontSize: "0.78rem", padding: "6px 10px" }}
                      onClick={onResync}
                      disabled={syncing}
                    >
                      <RefreshCw
                        size={13}
                        strokeWidth={1.5}
                        className={syncing ? "icon-spin" : undefined}
                      />{" "}
                      {syncing ? "Syncing" : "Resync Vault"}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-ghost"
                    style={{ fontSize: "0.78rem", padding: "6px 10px" }}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Upload size={13} /> Upload
                  </button>
                </div>

                {stats && (
                  <>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <span className="muted-copy" style={{ fontSize: "0.76rem" }}>Watched Folders</span>
                      <span className="meta-stat">{stats.watched_folders.length} linked</span>
                    </div>
                    {stats.watched_folders.length === 0 ? (
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                        <span className="muted-copy" style={{ fontSize: "0.75rem" }}>
                          No linked folders yet.
                        </span>
                        {onGoSources && (
                          <button type="button" className="btn-ghost" style={{ fontSize: "0.75rem", padding: "2px 6px" }} onClick={onGoSources}>
                            Add Folder
                          </button>
                        )}
                      </div>
                    ) : (
                      <ul className="vault-watched-list">
                        {stats.watched_folders.slice(0, 6).map((folder) => (
                          <li key={folder} className="vault-watched-item" title={folder}>
                            {folder}
                          </li>
                        ))}
                      </ul>
                    )}
                  </>
                )}
              </section>
            )}

            <section className="bento-card" style={{ display: "grid", gap: "0.6rem" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <h2 className="section-title" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <HardDrive size={15} strokeWidth={1.6} /> Vault Storage
                </h2>
                <span className="meta-stat">{formatBytes(computedStorage.total_bytes)}</span>
              </div>

              <div className="vault-storage-bar" aria-hidden="true">
                {computedStorage.by_folder.map((stat, idx) => {
                  const pct =
                    computedStorage.total_bytes > 0
                      ? Math.max(4, Math.round((stat.size_bytes / computedStorage.total_bytes) * 100))
                      : 0;
                  if (stat.size_bytes === 0) return null;
                  return (
                    <span
                      key={stat.folder}
                      className={`vault-storage-seg seg-${idx % 5}`}
                      style={{ width: `${pct}%` }}
                    />
                  );
                })}
              </div>

              <div style={{ display: "grid", gap: "0.35rem" }}>
                {computedStorage.by_folder.map((stat) => (
                  <div
                    key={stat.folder}
                    style={{ display: "flex", justifyContent: "space-between", fontSize: "0.78rem" }}
                  >
                    <span className="muted-copy">
                      {FOLDER_FRIENDLY_LABELS[stat.folder] ?? stat.label} ({stat.file_count})
                    </span>
                    <span className="meta-stat">{formatBytes(stat.size_bytes)}</span>
                  </div>
                ))}
              </div>
            </section>

            <section className="bento-card" style={{ display: "grid", gap: "0.55rem" }}>
              <h2 className="section-title" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <Clock size={15} strokeWidth={1.6} /> Recent Activity
              </h2>
              {computedStorage.recent_activity.length === 0 ? (
                <p className="muted-copy" style={{ margin: 0, fontSize: "0.78rem" }}>
                  Creates, edits, uploads, deletes, and restores appear here.
                </p>
              ) : (
                <div className="vault-activity-list">
                  {computedStorage.recent_activity.slice(0, 8).map((act) => (
                    <div key={act.id} className="vault-activity-row">
                      <span style={{ fontSize: "0.79rem", fontWeight: 550 }}>{act.detail}</span>
                      <span className="meta-stat">{formatShortDate(act.timestamp)}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </aside>
        </div>
      )}

      {(errorMsg || statusMsg) && (
        <div
          role={errorMsg ? "alert" : "status"}
          aria-live="polite"
          className={`settings-toast ${errorMsg ? "is-error" : ""}`}
        >
          {errorMsg ? (
            <AlertCircle size={15} style={{ color: "var(--warning)", flexShrink: 0 }} />
          ) : (
            <CheckCircle2 size={15} style={{ color: "var(--accent)", flexShrink: 0 }} />
          )}
          <span>{errorMsg ?? statusMsg}</span>
          <button
            type="button"
            className="btn-ghost settings-toast-close"
            aria-label="Dismiss notification"
            onClick={() => {
              setErrorMsg(null);
              setStatusMsg(null);
            }}
          >
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  );
};
