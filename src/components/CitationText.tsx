import React, { useState } from "react";
import type { Citation } from "../types";

interface CitationTextProps {
  text: string;
  citations: Citation[];
}

export function parseCitationSegments(
  text: string,
): Array<{ kind: "text"; value: string } | { kind: "cite"; id: string }> {
  const parts: Array<{ kind: "text"; value: string } | { kind: "cite"; id: string }> = [];
  const regex = /\[([SW]\d+)\]/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIdx) {
      parts.push({ kind: "text", value: text.slice(lastIdx, match.index) });
    }
    parts.push({ kind: "cite", id: match[1] });
    lastIdx = regex.lastIndex;
  }
  if (lastIdx < text.length) {
    parts.push({ kind: "text", value: text.slice(lastIdx) });
  }
  return parts;
}

export const CitationText: React.FC<CitationTextProps> = ({ text, citations }) => {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const byId = new Map(citations.map((c) => [c.citation_id, c]));
  const segments = parseCitationSegments(text);
  const activeCite = selectedId ? byId.get(selectedId) : undefined;

  return (
    <div>
      <div>
        {segments.map((seg, i) => {
          if (seg.kind === "text") {
            return <React.Fragment key={i}>{seg.value}</React.Fragment>;
          }
          const matched = byId.get(seg.id);
          if (!matched) {
            return <React.Fragment key={i}>[{seg.id}]</React.Fragment>;
          }
          return (
            <button
              key={i}
              type="button"
              className="cite-pill"
              aria-label={`Inspect source ${seg.id}: ${matched.doc_title}`}
              onClick={() =>
                setSelectedId((prev) => (prev === seg.id ? null : seg.id))
              }
            >
              {seg.id}
            </button>
          );
        })}
      </div>

      {activeCite && (
        <div
          role="region"
          aria-label={`Source ${activeCite.citation_id}`}
          style={{
            marginTop: "0.6rem",
            padding: "0.65rem 0.8rem",
            borderRadius: "12px",
            background: "var(--bg-card)",
            border: "1px solid var(--border-subtle)",
            fontSize: "0.82rem",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem", marginBottom: "0.3rem" }}>
            <strong>
              [{activeCite.citation_id}] {activeCite.doc_title} · {activeCite.heading}
            </strong>
            <span className="muted-copy">
              L{activeCite.start_line}–{activeCite.end_line}
            </span>
          </div>
          <div className="muted-copy" style={{ fontSize: "0.75rem", marginBottom: "0.35rem" }}>
            {activeCite.path_or_ref}
          </div>
          <div style={{ whiteSpace: "pre-wrap", fontSize: "0.8rem" }}>
            {activeCite.snippet}
          </div>
        </div>
      )}
    </div>
  );
};
