import React, { useEffect, useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Edit3,
  Eye,
  FilePlus2,
  Folder,
  KeyRound,
  Lock,
  RefreshCw,
  Save,
  ShieldCheck,
  Trash2,
  Unlock,
} from "lucide-react";
import { api } from "../bridge";
import type { UiPrefs, VaultAuthStatus, VaultFsEntry, VaultTreeNode } from "../types";
import { CharacterAvatar } from "./CharacterAvatar";
import { MarkdownMessage } from "./MarkdownMessage";

interface VaultExplorerViewProps {
  vaultPath: string;
  uiPrefs: UiPrefs;
  onVaultMutated: () => Promise<void>;
}

const FOLDER_OPTIONS = [
  "00-inbox",
  "01-daily",
  "02-projects",
  "03-knowledge",
  "04-apps/web-clips",
  "04-apps/calendar",
  "04-apps/chat-exports",
];

export const VaultExplorerView: React.FC<VaultExplorerViewProps> = ({
  vaultPath,
  uiPrefs,
  onVaultMutated,
}) => {
  const [auth, setAuth] = useState<VaultAuthStatus | null>(null);
  const [tree, setTree] = useState<VaultTreeNode[]>([]);
  const [selectedRel, setSelectedRel] = useState<string>("INDEX.md");
  const [content, setContent] = useState<string>("");
  const [draftContent, setDraftContent] = useState<string>("");
  const [editMode, setEditMode] = useState(false);
  const [filterText, setFilterText] = useState("");
  const [collapsedDirs, setCollapsedDirs] = useState<Record<string, boolean>>({});
  const [passcodeInput, setPasscodeInput] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Security setup/policy popover
  const [securityOpen, setSecurityOpen] = useState(false);
  const [newPasscode, setNewPasscode] = useState("");
  const [removePasscode, setRemovePasscode] = useState("");
  const [autoLockMinutes, setAutoLockMinutes] = useState(15);
  const [shieldAi, setShieldAi] = useState(false);

  // New note modal/inline composer
  const [creating, setCreating] = useState(false);
  const [newFolder, setNewFolder] = useState("00-inbox");
  const [newTitle, setNewTitle] = useState("");
  const [newBody, setNewBody] = useState("");
  const [renameDraft, setRenameDraft] = useState("");

  const loadTreeAndFile = async (preferredRel?: string) => {
    const nodes = await api.vaultListTree();
    setTree(nodes);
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
        setAuth(st);
        setAutoLockMinutes(st.auto_lock_minutes);
        setShieldAi(st.shield_ai_when_locked);
        if (st.unlocked) {
          await loadTreeAndFile("INDEX.md");
        }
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

      {(errorMsg || statusMsg) && (
        <div
          role={errorMsg ? "alert" : "status"}
          className={errorMsg ? "pane-error" : "bento-card"}
          style={{ padding: "0.55rem 0.85rem" }}
        >
          {errorMsg ?? statusMsg}
        </div>
      )}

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
                  {f}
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

      <div className="vault-explorer-grid">
        <aside className="bento-card vault-tree-pane" aria-label="Vault directory tree">
          <input
            className="field-input"
            placeholder="Filter vault files..."
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
          />
          <div style={{ display: "grid", gap: "0.55rem", overflowY: "auto" }}>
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

        <section className="bento-card vault-reader-pane">
          {selectedRel ? (
            <>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem", flexWrap: "wrap", borderBottom: "1px solid var(--border-subtle)", paddingBottom: "0.55rem" }}>
                <div>
                  <strong style={{ fontSize: "0.94rem" }}>{selectedRel}</strong>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
                  {!isIndex && (
                    <>
                      <select
                        aria-label="Move file to folder"
                        className="pane-model-select"
                        value={currentFolder}
                        onChange={async (e) => {
                          setErrorMsg(null);
                          try {
                            const [nextRel] = await api.vaultMoveFile(
                              selectedRel,
                              e.target.value,
                            );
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
                            await api.vaultDeleteFile(selectedRel);
                            await loadTreeAndFile("INDEX.md");
                            await onVaultMutated();
                            setStatusMsg(`Deleted ${selectedRel}`);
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
                    rows={16}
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
            <p className="muted-copy">Select a file from the vault tree to inspect or edit.</p>
          )}
        </section>
      </div>
    </div>
  );
};
