import React, { useEffect, useState } from "react";
import {
  Bookmark,
  Calendar,
  CheckCircle2,
  Code2,
  Eye,
  EyeOff,
  FileUp,
  FolderPlus,
  Globe,
  Mail,
  MessageSquareText,
  RefreshCw,
  Rss,
  ShieldBan,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../bridge";
import { CopyConfirmButton } from "./CopyConfirmButton";
import {
  isNonMacDesktop,
  type DetectedAppSource,
  DocumentSummary,
  EmailAccountInput,
  EmailAccountSummary,
  IndexStats,
} from "../types";

interface SourcesViewProps {
  stats: IndexStats;
  documents: DocumentSummary[];
  blocklist: string[];
  detectedSources: DetectedAppSource[];
  vaultPath: string;
  syncing: boolean;
  emailAccounts?: EmailAccountSummary[];
  onAddFolderPath: (path: string) => Promise<void>;
  onPickFolder: () => Promise<void>;
  onRemoveFolder: (path: string) => Promise<void>;
  onResync: () => Promise<void>;
  onDropText: (title: string, text: string, bucket?: "inbox" | "daily") => Promise<void>;
  onPickDropFile: () => Promise<void>;
  onDeleteDoc: (docId: number) => Promise<void>;
  onUpdateBlocklist: (patterns: string[]) => Promise<void>;
  onConnectWebUrl: (url: string) => Promise<void>;
  onImportAppFile: (appKind: string) => Promise<void>;
  onConnectCodeProject: () => Promise<void>;
  onRefreshDetected: () => Promise<void>;
  onSaveEmailAccount?: (account: EmailAccountInput) => Promise<void>;
  onSyncEmailAccount?: (accountId: string) => Promise<void>;
  onDeleteEmailAccount?: (accountId: string) => Promise<void>;
  onConnectRssFeed?: (url: string) => Promise<void>;
}

const EMAIL_PRESETS: Record<string, { label: string; host: string; port: number }> = {
  gmail: { label: "Gmail (App Password)", host: "imap.gmail.com", port: 993 },
  icloud: { label: "iCloud Mail (App Password)", host: "imap.mail.me.com", port: 993 },
  outlook: { label: "Outlook / Microsoft 365", host: "outlook.office365.com", port: 993 },
  fastmail: { label: "Fastmail", host: "imap.fastmail.com", port: 993 },
  custom: { label: "Custom IMAP", host: "", port: 993 },
};

const VAULT_CATEGORIES: Array<{ id: string; label: string }> = [
  { id: "all", label: "All" },
  { id: "inbox", label: "Inbox" },
  { id: "daily", label: "Daily" },
  { id: "projects", label: "Projects" },
  { id: "apps", label: "Connected Apps" },
  { id: "email", label: "Email" },
  { id: "feeds", label: "Feeds" },
  { id: "growth", label: "Growth" },
  { id: "note", label: "Notes" },
];

export const SourcesView: React.FC<SourcesViewProps> = ({
  stats,
  documents,
  blocklist,
  detectedSources,
  vaultPath,
  syncing,
  emailAccounts = [],
  onAddFolderPath,
  onPickFolder,
  onRemoveFolder,
  onResync,
  onDropText,
  onPickDropFile,
  onDeleteDoc,
  onUpdateBlocklist,
  onConnectWebUrl,
  onImportAppFile,
  onConnectCodeProject,
  onRefreshDetected,
  onSaveEmailAccount,
  onSyncEmailAccount,
  onDeleteEmailAccount,
  onConnectRssFeed,
}) => {
  const [folderInput, setFolderInput] = useState("");
  const [noteTitle, setNoteTitle] = useState("");
  const [noteBody, setNoteBody] = useState("");
  const [noteBucket, setNoteBucket] = useState<"inbox" | "daily">("inbox");
  const [webUrl, setWebUrl] = useState("");
  const [rssUrl, setRssUrl] = useState("");
  const [clipLink, setClipLink] = useState("");
  const [newPattern, setNewPattern] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [status, setStatus] = useState<string | null>(null);

  // Email IMAP connector state
  const [emailPreset, setEmailPreset] = useState("gmail");
  const [emailLabel, setEmailLabel] = useState("");
  const [emailAddress, setEmailAddress] = useState("");
  const [imapHost, setImapHost] = useState(EMAIL_PRESETS.gmail.host);
  const [imapPort, setImapPort] = useState(EMAIL_PRESETS.gmail.port);
  const [imapPassword, setImapPassword] = useState("");
  const [showImapPass, setShowImapPass] = useState(false);
  const [emailBusy, setEmailBusy] = useState<string | null>(null);

  const runAction = async (fn: () => Promise<void>, okMsg?: string) => {
    setStatus(null);
    try {
      await fn();
      if (okMsg) setStatus(okMsg);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const filteredDocs = documents.filter((d) => {
    if (categoryFilter === "all") return true;
    if (categoryFilter === "email") {
      return d.path_or_ref.toLowerCase().includes("/04-apps/email/");
    }
    if (categoryFilter === "feeds") {
      return d.path_or_ref.toLowerCase().includes("/04-apps/feeds/");
    }
    const cat = d.category ?? (d.source_kind === "dropbox" ? "inbox" : "note");
    if (categoryFilter === "inbox") return cat === "inbox" || cat === "dropbox";
    return cat === categoryFilter;
  });

  useEffect(() => {
    if (!status) return;
    const timer = window.setTimeout(() => setStatus(null), 5000);
    return () => window.clearTimeout(timer);
  }, [status]);

  return (
    <div className="bento-grid">
      {/* Everyday App Connectors Hub */}
      <section className="bento-card span-12">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
          <div>
            <h2 className="section-title" style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <FolderPlus size={16} strokeWidth={1.5} /> Connect Everyday Apps & Context Vault
            </h2>
            <p className="muted-copy" style={{ margin: "0.2rem 0 0", fontSize: "0.8rem" }}>
              Files are organized into <code>00-inbox/</code>, <code>01-daily/</code>, <code>02-projects/</code>, <code>03-knowledge/</code>, <code>04-apps/</code>, and <code>05-agents/</code>.
            </p>
            {vaultPath && (
              <div className="vault-path-strip">
                <code className="vault-path-code">{vaultPath}</code>
                <CopyConfirmButton
                  value={vaultPath}
                  copyText="Copy Path"
                  copiedText="Copied"
                  ariaLabel="Copy Vault Path"
                  onCopied={() => setStatus("Vault path copied to clipboard.")}
                />
              </div>
            )}
          </div>
          <button type="button" className="btn-secondary" onClick={() => runAction(onRefreshDetected)}>
            <RefreshCw size={14} /> Scan Local Apps
          </button>
        </div>

        <div className="sources-connector-grid">
          <div className="connector-tile">
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 650, fontSize: "0.86rem" }}>
              <Globe size={15} style={{ color: "var(--accent)" }} /> Web Clipper
            </div>
            <div style={{ display: "flex", gap: "0.4rem" }}>
              <input
                className="field-input"
                style={{ fontSize: "0.8rem", padding: "0.4rem 0.65rem" }}
                placeholder="https://example.com/article"
                value={webUrl}
                onChange={(e) => setWebUrl(e.target.value)}
              />
              <button
                type="button"
                className="btn-primary"
                disabled={!webUrl.trim()}
                style={{ padding: "0.4rem 0.75rem", fontSize: "0.8rem" }}
                onClick={() =>
                  runAction(async () => {
                    await onConnectWebUrl(webUrl.trim());
                    setWebUrl("");
                  }, "Webpage clipped to apps/web-clips/.")
                }
              >
                Clip URL
              </button>
            </div>
          </div>

          <div className="connector-tile">
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 650, fontSize: "0.86rem" }}>
              <Calendar size={15} style={{ color: "var(--accent)" }} />{" "}
              {isNonMacDesktop() ? "Browser & URL Clips" : "Mac Calendar & Clips"}
            </div>
            <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
              {!isNonMacDesktop() && (
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ padding: "0.35rem 0.65rem", fontSize: "0.78rem" }}
                  onClick={() =>
                    runAction(async () => {
                      const summary = await api.syncMacosCalendarReminders();
                      await onResync();
                      setStatus(
                        `Synced ${summary.events_count} events and ${summary.reminders_count} reminders to Vault.`,
                      );
                    })
                  }
                >
                  <Calendar size={13} /> Sync Mac Calendar &amp; Reminders
                </button>
              )}
              <CopyConfirmButton
                copyText="Copy Browser Bookmarklet"
                copiedText="Copied"
                className="btn-ghost copy-confirm-btn"
                style={{ padding: "0.32rem 0.6rem", fontSize: "0.76rem" }}
                getValue={() => api.getClipBookmarklet()}
                onCopied={() =>
                  setStatus(
                    "Copied browser bookmarklet (or use saku://clip?source=apple-notes&title=...&text=...).",
                  )
                }
              />
            </div>
            <div style={{ display: "flex", gap: "0.4rem" }}>
              <input
                className="field-input"
                style={{ fontSize: "0.8rem", padding: "0.4rem 0.65rem" }}
                placeholder="saku://clip?title=...&text=..."
                value={clipLink}
                onChange={(e) => setClipLink(e.target.value)}
              />
              <button
                type="button"
                className="btn-secondary"
                style={{ padding: "0.4rem 0.75rem", fontSize: "0.8rem" }}
                disabled={!clipLink.trim()}
                onClick={() =>
                  runAction(async () => {
                    await api.ingestSakuClipUrl(clipLink.trim());
                    setClipLink("");
                    await onResync();
                  }, "Clipped saku:// link into Vault.")
                }
              >
                Clip Link
              </button>
            </div>
          </div>

          <button
            type="button"
            className="connector-tile btn-tile"
            onClick={() => runAction(() => onImportAppFile("bookmarks"), "Bookmarks imported into 04-apps/bookmarks/.")}
          >
            <Bookmark size={16} style={{ color: "var(--accent)" }} />
            <div style={{ textAlign: "left" }}>
              <div style={{ fontWeight: 650, fontSize: "0.85rem" }}>Browser Bookmarks</div>
              <div className="muted-copy" style={{ fontSize: "0.75rem" }}>Chrome, Safari, Firefox .html</div>
            </div>
          </button>

          <div className="connector-tile">
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 650, fontSize: "0.86rem" }}>
              <Rss size={15} style={{ color: "var(--accent)" }} /> RSS / Atom Feeds
            </div>
            <div style={{ display: "flex", gap: "0.4rem" }}>
              <input
                className="field-input"
                style={{ fontSize: "0.8rem", padding: "0.4rem 0.65rem" }}
                placeholder="https://feeds.example.org/rss.xml"
                value={rssUrl}
                onChange={(e) => setRssUrl(e.target.value)}
              />
              <button
                type="button"
                className="btn-secondary"
                disabled={!rssUrl.trim() || !onConnectRssFeed}
                style={{ padding: "0.4rem 0.75rem", fontSize: "0.8rem" }}
                onClick={() =>
                  runAction(async () => {
                    if (!onConnectRssFeed) return;
                    await onConnectRssFeed(rssUrl.trim());
                    setRssUrl("");
                  }, "RSS feed synced to 04-apps/feeds/.")
                }
              >
                Add Feed
              </button>
            </div>
          </div>

          <button
            type="button"
            className="connector-tile btn-tile"
            onClick={() => runAction(() => onImportAppFile("calendar"), "Calendar imported into apps/calendar/.")}
          >
            <Calendar size={16} style={{ color: "var(--accent)" }} />
            <div style={{ textAlign: "left" }}>
              <div style={{ fontWeight: 650, fontSize: "0.85rem" }}>Calendar (.ics)</div>
              <div className="muted-copy" style={{ fontSize: "0.75rem" }}>Apple / Google Calendar export</div>
            </div>
          </button>

          <button
            type="button"
            className="connector-tile btn-tile"
            onClick={() => runAction(() => onImportAppFile("chat-exports"), "App notes imported into apps/chat-exports/.")}
          >
            <MessageSquareText size={16} style={{ color: "var(--accent)" }} />
            <div style={{ textAlign: "left" }}>
              <div style={{ fontWeight: 650, fontSize: "0.85rem" }}>Chats & Notion Exports</div>
              <div className="muted-copy" style={{ fontSize: "0.75rem" }}>Import .txt, .json, .csv, .md</div>
            </div>
          </button>

          <button
            type="button"
            className="connector-tile btn-tile"
            onClick={() => runAction(onConnectCodeProject, "Repo docs indexed into projects/.")}
          >
            <Code2 size={16} style={{ color: "var(--accent)" }} />
            <div style={{ textAlign: "left" }}>
              <div style={{ fontWeight: 650, fontSize: "0.85rem" }}>Code / Project Folder</div>
              <div className="muted-copy" style={{ fontSize: "0.75rem" }}>Pull README, SPEC & docs/</div>
            </div>
          </button>

          <button
            type="button"
            className="connector-tile btn-tile"
            onClick={() =>
              document
                .getElementById("watched-folders-section")
                ?.scrollIntoView?.({ behavior: "smooth" })
            }
          >
            <FolderPlus size={16} style={{ color: "var(--accent)" }} />
            <div style={{ textAlign: "left" }}>
              <div style={{ fontWeight: 650, fontSize: "0.85rem" }}>Local Context Folders</div>
              <div className="muted-copy" style={{ fontSize: "0.75rem" }}>
                {stats.watched_folders.length} watched folder{stats.watched_folders.length === 1 ? "" : "s"} linked
              </div>
            </div>
          </button>
        </div>

        {/* Email & Direct IMAP Sync */}
        <div className="email-connector-panel">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 650, fontSize: "0.9rem" }}>
                <Mail size={16} style={{ color: "var(--accent)" }} /> Email & Mailbox Context
              </div>
              <p className="muted-copy" style={{ margin: "0.15rem 0 0", fontSize: "0.76rem" }}>
                Import `.eml` / `.mbox` / Apple Mail archives or sync via read-only IMAP App Password. OTPs and blocklist matches are skipped automatically.
              </p>
            </div>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => runAction(() => onImportAppFile("email"), "Email export imported into 04-apps/email/.")}
            >
              <Mail size={14} /> Import .eml / .mbox / Apple Mail
            </button>
          </div>

          <div className="email-form-grid">
            <div className="email-form-row-3">
              <label className="email-field">
                <span>Provider</span>
                <select
                  aria-label="Email provider preset"
                  className="field-input"
                  value={emailPreset}
                  onChange={(e) => {
                    const val = e.target.value;
                    setEmailPreset(val);
                    const preset = EMAIL_PRESETS[val];
                    if (preset) {
                      if (preset.host) setImapHost(preset.host);
                      setImapPort(preset.port);
                    }
                  }}
                >
                  {Object.entries(EMAIL_PRESETS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="email-field">
                <span>Account Label</span>
                <input
                  className="field-input"
                  placeholder="Account label (e.g. Work)"
                  value={emailLabel}
                  onChange={(e) => setEmailLabel(e.target.value)}
                />
              </label>

              <label className="email-field">
                <span>Email Address</span>
                <input
                  className="field-input"
                  placeholder="you@example.com"
                  value={emailAddress}
                  onChange={(e) => setEmailAddress(e.target.value)}
                />
              </label>
            </div>

            <div className="email-form-row-bottom">
              <label className="email-field">
                <span>App Password</span>
                <div className="input-with-action">
                  <input
                    type={showImapPass ? "text" : "password"}
                    className="field-input"
                    placeholder="App password (stored locally 0600)"
                    value={imapPassword}
                    onChange={(e) => setImapPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn-ghost input-inline-btn"
                    aria-label={showImapPass ? "Hide app password" : "Show app password"}
                    onClick={() => setShowImapPass((v) => !v)}
                  >
                    {showImapPass ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
              </label>

              <label className="email-field">
                <span>IMAP Host</span>
                <input
                  aria-label="IMAP host"
                  className="field-input"
                  placeholder="imap.gmail.com"
                  value={imapHost}
                  onChange={(e) => setImapHost(e.target.value)}
                />
              </label>

              <label className="email-field">
                <span>Port</span>
                <input
                  aria-label="IMAP port"
                  type="number"
                  className="field-input"
                  value={String(imapPort)}
                  onChange={(e) => setImapPort(Number(e.target.value) || 993)}
                />
              </label>

              <button
                type="button"
                className="btn-primary email-submit-btn"
                disabled={
                  emailBusy === "save" ||
                  !emailAddress.trim() ||
                  !imapHost.trim() ||
                  !imapPassword.trim() ||
                  !onSaveEmailAccount
                }
                onClick={() =>
                  runAction(async () => {
                    if (!onSaveEmailAccount) return;
                    setEmailBusy("save");
                    try {
                      await onSaveEmailAccount({
                        label: emailLabel.trim() || emailAddress.trim(),
                        email: emailAddress.trim(),
                        imap_host: imapHost.trim(),
                        imap_port: imapPort,
                        password: imapPassword.trim(),
                        folder: "INBOX",
                        max_messages: 20,
                      });
                      setImapPassword("");
                    } finally {
                      setEmailBusy(null);
                    }
                  }, "Email account saved & synced.")
                }
              >
                {emailBusy === "save" ? "Connecting…" : "Connect & Sync Email"}
              </button>
            </div>
          </div>

          {emailAccounts.length > 0 && (
            <div style={{ display: "grid", gap: "0.4rem" }}>
              {emailAccounts.map((acc) => (
                <div key={acc.id} className="email-account-row">
                  <div style={{ minWidth: 0 }}>
                    <strong style={{ fontSize: "0.83rem" }}>{acc.label}</strong>
                    <div className="muted-copy" style={{ fontSize: "0.74rem", fontFamily: "var(--font-mono)" }}>
                      {acc.email} · {acc.imap_host}:{acc.imap_port} · Key {acc.password_hint || "configured"}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: "0.35rem", alignItems: "center" }}>
                    {onSyncEmailAccount && (
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{ padding: "0.3rem 0.65rem", fontSize: "0.76rem" }}
                        disabled={emailBusy === acc.id}
                        onClick={() =>
                          runAction(async () => {
                            setEmailBusy(acc.id);
                            try {
                              await onSyncEmailAccount(acc.id);
                            } finally {
                              setEmailBusy(null);
                            }
                          }, `Synced recent emails for ${acc.label}.`)
                        }
                      >
                        <RefreshCw size={13} className={emailBusy === acc.id ? "icon-spin" : undefined} />{" "}
                        Sync Now
                      </button>
                    )}
                    {onDeleteEmailAccount && (
                      <button
                        type="button"
                        className="btn-ghost"
                        aria-label={`Remove email ${acc.label}`}
                        onClick={() =>
                          runAction(() => onDeleteEmailAccount(acc.id), `Removed ${acc.label}.`)
                        }
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {detectedSources.length > 0 && (
          <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap", alignItems: "center" }}>
            <span className="muted-copy" style={{ fontSize: "0.78rem" }}>Detected on this Mac:</span>
            {detectedSources.map((src) => {
              const already = stats.watched_folders.includes(src.path);
              return (
                <button
                  key={src.path}
                  type="button"
                  className={already ? "pill" : "btn-secondary"}
                  style={{ padding: "0.3rem 0.65rem", fontSize: "0.78rem" }}
                  disabled={already}
                  onClick={() => runAction(() => onAddFolderPath(src.path), `Connected ${src.label}.`)}
                >
                  {src.app_kind}: {src.label} {already ? "✓" : "+ Connect"}
                </button>
              );
            })}
          </div>
        )}
      </section>

      <section id="watched-folders-section" className="bento-card span-6">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 className="section-title">Markdown / Obsidian Folders</h2>
          <button
            type="button"
            className="btn-secondary"
            disabled={syncing}
            onClick={() => runAction(onResync, "Sources re-synced.")}
          >
            <RefreshCw size={14} /> {syncing ? "Syncing..." : "Resync"}
          </button>
        </div>

        <div style={{ display: "flex", gap: "0.5rem" }}>
          <input
            className="field-input"
            placeholder="/Users/you/Notes"
            value={folderInput}
            onChange={(e) => setFolderInput(e.target.value)}
          />
          <button
            type="button"
            className="btn-primary"
            onClick={() =>
              runAction(async () => {
                if (!folderInput.trim()) return;
                await onAddFolderPath(folderInput.trim());
                setFolderInput("");
              }, "Folder indexed & watched.")
            }
          >
            Add
          </button>
          <button type="button" className="btn-secondary" onClick={() => runAction(onPickFolder)}>
            <FolderPlus size={15} /> Browse
          </button>
        </div>

        {stats.watched_folders.length === 0 ? (
          <p className="muted-copy" style={{ margin: 0 }}>
            No watched folders yet.
          </p>
        ) : (
          <div className="sources-folder-list">
            {stats.watched_folders.map((folder) => (
              <div
                key={folder}
                className="indexed-vault-row"
              >
                <span style={{ fontSize: "0.82rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {folder}
                </span>
                <button
                  type="button"
                  className="btn-ghost"
                  aria-label={`Remove ${folder}`}
                  onClick={() => runAction(() => onRemoveFolder(folder), "Folder removed.")}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="bento-card span-6 drop-card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 className="section-title">Quick Vault Capture</h2>
          <button type="button" className="btn-secondary" onClick={() => runAction(onPickDropFile)}>
            <FileUp size={15} /> Pick .md / .txt / .pdf
          </button>
        </div>
        <div style={{ display: "flex", gap: "0.5rem" }}>
          <input
            className="field-input"
            placeholder="Title (e.g. Daily Log, Flight Receipt)"
            value={noteTitle}
            onChange={(e) => setNoteTitle(e.target.value)}
          />
          <select
            className="field-input"
            aria-label="Vault folder bucket"
            style={{ width: 130, flexShrink: 0 }}
            value={noteBucket}
            onChange={(e) => setNoteBucket(e.target.value as "inbox" | "daily")}
          >
            <option value="inbox">Inbox</option>
            <option value="daily">Daily</option>
          </select>
        </div>
        <textarea
          className="field-input"
          rows={3}
          placeholder="Paste text, thoughts, receipts, or quick context..."
          value={noteBody}
          onChange={(e) => setNoteBody(e.target.value)}
        />
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <button
            type="button"
            className="btn-primary"
            disabled={!noteBody.trim()}
            onClick={() =>
              runAction(async () => {
                await onDropText(noteTitle, noteBody, noteBucket);
                setNoteTitle("");
                setNoteBody("");
              }, `Saved & indexed in ${noteBucket}/.`)
            }
          >
            Save to Vault
          </button>
        </div>
      </section>

      <section className="bento-card span-7">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.45rem" }}>
          <h2 className="section-title">Indexed Vault ({filteredDocs.length})</h2>
          <span className="muted-copy">{stats.chunk_count} chunks</span>
        </div>

        <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
          {VAULT_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              className={categoryFilter === cat.id ? "btn-primary" : "btn-secondary"}
              style={{ padding: "0.24rem 0.62rem", fontSize: "0.75rem" }}
              onClick={() => setCategoryFilter(cat.id)}
            >
              {cat.label}
            </button>
          ))}
        </div>

        {filteredDocs.length === 0 ? (
          <p className="muted-copy" style={{ margin: 0 }}>
            No documents in this category yet.
          </p>
        ) : (
          <div className="indexed-vault-list">
            {filteredDocs.map((doc) => (
              <div
                key={doc.id}
                className="indexed-vault-row"
              >
                <div style={{ minWidth: 0, overflow: "hidden" }}>
                  <div style={{ fontWeight: 600, fontSize: "0.86rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {doc.title}
                  </div>
                  <div className="muted-copy" style={{ fontSize: "0.75rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {doc.category ?? doc.source_kind} · {doc.chunk_count} chunks · {doc.path_or_ref}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn-ghost"
                  aria-label={`Delete ${doc.title}`}
                  onClick={() => runAction(() => onDeleteDoc(doc.id), "Document removed.")}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="bento-card span-5">
        <h2 className="section-title" style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <ShieldBan size={16} /> Ingestion Blocklist
        </h2>
        <p className="muted-copy" style={{ margin: 0 }}>
          Files or snippets matching these patterns are never indexed.
        </p>
        <div style={{ display: "flex", gap: "0.45rem" }}>
          <input
            className="field-input"
            placeholder="Add pattern (e.g. *.key, private/)"
            value={newPattern}
            onChange={(e) => setNewPattern(e.target.value)}
          />
          <button
            type="button"
            className="btn-secondary"
            onClick={() =>
              runAction(async () => {
                const pat = newPattern.trim();
                if (!pat || blocklist.includes(pat)) return;
                await onUpdateBlocklist([...blocklist, pat]);
                setNewPattern("");
              })
            }
          >
            Add
          </button>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
          {blocklist.map((pat) => (
            <button
              key={pat}
              type="button"
              className="pill"
              title="Click to remove pattern"
              onClick={() =>
                runAction(() => onUpdateBlocklist(blocklist.filter((p) => p !== pat)))
              }
            >
              {pat} ×
            </button>
          ))}
        </div>
      </section>

      {status && (
        <div className="settings-toast" role="status" aria-live="polite">
          <CheckCircle2 size={15} style={{ color: "var(--accent)", flexShrink: 0 }} />
          <span>{status}</span>
          <button
            type="button"
            className="btn-ghost settings-toast-close"
            aria-label="Dismiss status"
            onClick={() => setStatus(null)}
          >
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  );
};
