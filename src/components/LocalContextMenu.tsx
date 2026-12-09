import React, { useState } from "react";
import { FolderOpen, Layers, Pin, Plus, Trash2, X } from "lucide-react";
import { getFriendProfile } from "../avatars/friends";
import type { DocumentSummary, IndexStats, SharedNote } from "../types";

interface LocalContextMenuProps {
  stats: IndexStats;
  documents: DocumentSummary[];
  selectedDocIds: number[];
  selectedFolders: string[];
  sharedNotes: SharedNote[];
  onToggleDoc: (docId: number) => void;
  onToggleFolder: (folder: string) => void;
  onSelectAll: () => void;
  onAddSharedNote: (content: string) => void;
  onRemoveSharedNote: (id: string) => void;
  onGoSources: () => void;
  onClose: () => void;
}

export const LocalContextMenu: React.FC<LocalContextMenuProps> = ({
  stats,
  documents,
  selectedDocIds,
  selectedFolders,
  sharedNotes,
  onToggleDoc,
  onToggleFolder,
  onSelectAll,
  onAddSharedNote,
  onRemoveSharedNote,
  onGoSources,
  onClose,
}) => {
  const [noteInput, setNoteInput] = useState("");
  const usingAll = selectedDocIds.length === 0 && selectedFolders.length === 0;

  return (
    <div className="context-menu-panel" role="dialog" aria-label="Local Context Menu">
      <div className="context-menu-header">
        <div style={{ display: "flex", alignItems: "center", gap: "0.45rem" }}>
          <Layers size={15} />
          <strong>Shared Local Context</strong>
        </div>
        <button
          type="button"
          className="btn-ghost"
          aria-label="Close context menu"
          onClick={onClose}
          style={{ padding: "0.25rem" }}
        >
          <X size={15} />
        </button>
      </div>

      <p className="muted-copy" style={{ margin: 0, fontSize: "0.78rem" }}>
        All open friend panes read from the same selected sources and pinned takeaways.
      </p>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span className="studio-label" style={{ marginBottom: 0 }}>
          Active Sources ({usingAll ? "All" : `${selectedDocIds.length + selectedFolders.length} scoped`})
        </span>
        <div style={{ display: "flex", gap: "0.35rem" }}>
          {!usingAll && (
            <button type="button" className="btn-ghost" style={{ fontSize: "0.75rem" }} onClick={onSelectAll}>
              Use All
            </button>
          )}
          <button type="button" className="btn-ghost" style={{ fontSize: "0.75rem" }} onClick={onGoSources}>
            Manage
          </button>
        </div>
      </div>

      <div className="context-checklist">
        {stats.watched_folders.map((folder) => (
          <label key={folder} className="context-check-item">
            <input
              type="checkbox"
              checked={selectedFolders.includes(folder)}
              onChange={() => onToggleFolder(folder)}
            />
            <FolderOpen size={13} />
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {folder}
            </span>
          </label>
        ))}

        {documents.length === 0 ? (
          <p className="muted-copy" style={{ margin: "0.25rem 0", fontSize: "0.78rem" }}>
            No documents indexed yet.
          </p>
        ) : (
          documents.map((doc) => (
            <label key={doc.id} className="context-check-item">
              <input
                type="checkbox"
                checked={selectedDocIds.includes(doc.id)}
                onChange={() => onToggleDoc(doc.id)}
              />
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {doc.title}
              </span>
              <span className="muted-copy" style={{ marginLeft: "auto", fontSize: "0.72rem" }}>
                {doc.source_kind}
              </span>
            </label>
          ))
        )}
      </div>

      <hr className="hairline-sep" />

      <div className="studio-label" style={{ display: "flex", alignItems: "center", gap: 5, marginBottom: 0 }}>
        <Pin size={13} /> Shared Team Takeaways ({sharedNotes.length})
      </div>

      {sharedNotes.length > 0 && (
        <div style={{ display: "grid", gap: "0.35rem", maxHeight: 130, overflowY: "auto" }}>
          {sharedNotes.map((note) => {
            const friend = getFriendProfile(note.avatar_id);
            return (
              <div key={note.id} className="shared-note-row">
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: "0.72rem", fontWeight: 650, color: "var(--accent)" }}>
                    {friend.name}
                  </div>
                  <div style={{ fontSize: "0.78rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {note.content}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn-ghost"
                  aria-label={`Remove shared note from ${friend.name}`}
                  onClick={() => onRemoveSharedNote(note.id)}
                  style={{ padding: "0.2rem" }}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            );
          })}
        </div>
      )}

      <div style={{ display: "flex", gap: "0.4rem" }}>
        <input
          className="field-input"
          style={{ fontSize: "0.8rem", padding: "0.4rem 0.65rem" }}
          placeholder="Add shared goal or constraint..."
          value={noteInput}
          onChange={(e) => setNoteInput(e.target.value)}
        />
        <button
          type="button"
          className="btn-secondary"
          disabled={!noteInput.trim()}
          onClick={() => {
            onAddSharedNote(noteInput.trim());
            setNoteInput("");
          }}
        >
          <Plus size={14} /> Add
        </button>
      </div>
    </div>
  );
};
