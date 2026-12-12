import React, { useState } from "react";
import {
  Calendar,
  Code2,
  FileUp,
  FolderPlus,
  Globe,
  MessageSquareText,
  RefreshCw,
  ShieldBan,
  Trash2,
} from "lucide-react";
import type { DetectedAppSource, DocumentSummary, IndexStats } from "../types";

interface SourcesViewProps {
  stats: IndexStats;
  documents: DocumentSummary[];
  blocklist: string[];
  detectedSources: DetectedAppSource[];
  vaultPath: string;
  syncing: boolean;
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
}

const VAULT_CATEGORIES: Array<{ id: string; label: string }> = [
  { id: "all", label: "All" },
  { id: "inbox", label: "Inbox" },
  { id: "daily", label: "Daily" },
  { id: "projects", label: "Projects" },
  { id: "apps", label: "Connected Apps" },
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
}) => {
  const [folderInput, setFolderInput] = useState("");
  const [noteTitle, setNoteTitle] = useState("");
  const [noteBody, setNoteBody] = useState("");
  const [noteBucket, setNoteBucket] = useState<"inbox" | "daily">("inbox");
  const [webUrl, setWebUrl] = useState("");
  const [newPattern, setNewPattern] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [status, setStatus] = useState<string | null>(null);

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
    const cat = d.category ?? (d.source_kind === "dropbox" ? "inbox" : "note");
    if (categoryFilter === "inbox") return cat === "inbox" || cat === "dropbox";
    return cat === categoryFilter;
  });

  return (
    <div className="bento-grid">
      {status && (
        <div className="bento-card span-12" role="status">
          <span>{status}</span>
        </div>
      )}

      {/* Everyday App Connectors Hub */}
      <section className="bento-card span-12">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
          <div>
            <h2 className="section-title" style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <FolderPlus size={16} strokeWidth={1.5} /> Connect Everyday Apps & Context Vault
            </h2>
            <p className="muted-copy" style={{ margin: "0.2rem 0 0", fontSize: "0.8rem" }}>
              Files are organized into <code>00-inbox/</code>, <code>01-daily/</code>, <code>02-projects/</code>, <code>03-knowledge/</code>, <code>04-apps/</code>, and <code>05-agents/</code>
              {vaultPath ? ` (${vaultPath})` : ""}.
            </p>
          </div>
          <button type="button" className="btn-secondary" onClick={() => runAction(onRefreshDetected)}>
            <RefreshCw size={14} /> Scan Local Apps
          </button>
        </div>

        <div className="connector-grid">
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
              <div style={{ fontWeight: 650, fontSize: "0.85rem" }}>Chats, Notion & Bookmarks</div>
              <div className="muted-copy" style={{ fontSize: "0.75rem" }}>Import .txt, .json, .csv, .html</div>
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

      <section className="bento-card span-6">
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
          <div style={{ display: "grid", gap: "0.45rem", maxHeight: 170, overflowY: "auto" }}>
            {stats.watched_folders.map((folder) => (
              <div
                key={folder}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  padding: "0.5rem 0.7rem",
                  borderRadius: 10,
                  background: "var(--bg-card-muted)",
                  gap: "0.5rem",
                }}
              >
                <span style={{ fontSize: "0.82rem", overflow: "hidden", textOverflow: "ellipsis" }}>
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
          <div style={{ display: "grid", gap: "0.45rem", maxHeight: 320, overflowY: "auto" }}>
            {filteredDocs.map((doc) => (
              <div
                key={doc.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "0.6rem",
                  padding: "0.55rem 0.75rem",
                  borderRadius: 12,
                  background: "var(--bg-card-muted)",
                }}
              >
                <div style={{ minWidth: 0 }}>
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
    </div>
  );
};
