import React, { useState } from "react";
import { Check, Copy } from "lucide-react";
import type { Citation } from "../types";
import { parseCitationSegments } from "./CitationText";

interface MarkdownMessageProps {
  text: string;
  citations: Citation[];
}

function renderInline(
  line: string,
  byId: Map<string, Citation>,
  selectedId: string | null,
  onSelectCite: (id: string) => void,
): React.ReactNode[] {
  const tokens = line.split(/(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[[SW]\d+\])/g);
  return tokens.map((tok, idx) => {
    if (!tok) return null;
    if (tok.startsWith("`") && tok.endsWith("`") && tok.length >= 2) {
      return (
        <code key={idx} className="md-inline-code">
          {tok.slice(1, -1)}
        </code>
      );
    }
    if (tok.startsWith("**") && tok.endsWith("**") && tok.length >= 4) {
      return <strong key={idx}>{tok.slice(2, -2)}</strong>;
    }
    if (tok.startsWith("*") && tok.endsWith("*") && tok.length >= 2) {
      return <em key={idx}>{tok.slice(1, -1)}</em>;
    }
    const citeSeg = parseCitationSegments(tok);
    if (citeSeg.length === 1 && citeSeg[0].kind === "cite") {
      const id = citeSeg[0].id;
      const matched = byId.get(id);
      if (!matched) return <React.Fragment key={idx}>{tok}</React.Fragment>;
      return (
        <button
          key={idx}
          type="button"
          className={`cite-pill ${id.startsWith("W") ? "web" : ""} ${selectedId === id ? "active" : ""}`}
          aria-label={`Inspect source ${id}: ${matched.doc_title}`}
          onClick={() => onSelectCite(id)}
        >
          {id}
        </button>
      );
    }
    return <React.Fragment key={idx}>{tok}</React.Fragment>;
  });
}

export const MarkdownMessage: React.FC<MarkdownMessageProps> = React.memo(({ text, citations }) => {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [copiedBlock, setCopiedBlock] = useState<number | null>(null);
  const byId = new Map(citations.map((c) => [c.citation_id, c]));

  const toggleCite = (id: string) => setSelectedId((prev) => (prev === id ? null : id));
  const activeCite = selectedId ? byId.get(selectedId) : undefined;

  const copyCode = async (code: string, idx: number) => {
    try {
      await navigator.clipboard?.writeText(code);
    } catch {
      // Clipboard may be unavailable in headless tests
    }
    setCopiedBlock(idx);
    window.setTimeout(() => setCopiedBlock((cur) => (cur === idx ? null : cur)), 1500);
  };

  // Split into fenced code blocks and prose sections
  const blocks = text.split(/(```[\s\S]*?```)/g);

  return (
    <div className="md-prose">
      {blocks.map((block, blockIdx) => {
        if (block.startsWith("```") && block.endsWith("```")) {
          const inner = block.slice(3, -3);
          const firstNewline = inner.indexOf("\n");
          const lang = firstNewline >= 0 ? inner.slice(0, firstNewline).trim() : "";
          const code = (firstNewline >= 0 ? inner.slice(firstNewline + 1) : inner).replace(/\n$/, "");
          return (
            <div key={blockIdx} className="md-code-block">
              <div className="md-code-header">
                <span>{lang || "code"}</span>
                <button
                  type="button"
                  className="btn-ghost"
                  aria-label="Copy code"
                  style={{ padding: "0.15rem 0.45rem", fontSize: "0.72rem" }}
                  onClick={() => copyCode(code, blockIdx)}
                >
                  {copiedBlock === blockIdx ? <Check size={12} /> : <Copy size={12} />}
                  {copiedBlock === blockIdx ? "Copied" : "Copy"}
                </button>
              </div>
              <pre>
                <code>{code}</code>
              </pre>
            </div>
          );
        }

        const lines = block.split("\n");
        const nodes: React.ReactNode[] = [];
        let listItems: string[] = [];
        let listOrdered = false;

        const flushList = (keySeed: number) => {
          if (listItems.length === 0) return;
          const Tag = listOrdered ? "ol" : "ul";
          nodes.push(
            <Tag key={`list-${blockIdx}-${keySeed}`} className="md-list">
              {listItems.map((item, j) => (
                <li key={j}>{renderInline(item, byId, selectedId, toggleCite)}</li>
              ))}
            </Tag>,
          );
          listItems = [];
        };

        lines.forEach((line, lineIdx) => {
          const trimmed = line.trim();
          const ulMatch = /^[-*]\s+(.+)$/.exec(trimmed);
          const olMatch = /^\d+\.\s+(.+)$/.exec(trimmed);

          if (ulMatch) {
            if (listItems.length > 0 && listOrdered) flushList(lineIdx);
            listOrdered = false;
            listItems.push(ulMatch[1]);
            return;
          }
          if (olMatch) {
            if (listItems.length > 0 && !listOrdered) flushList(lineIdx);
            listOrdered = true;
            listItems.push(olMatch[1]);
            return;
          }

          flushList(lineIdx);
          if (!trimmed) return;

          const headingMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed);
          if (headingMatch) {
            const level = headingMatch[1].length;
            const content = renderInline(headingMatch[2], byId, selectedId, toggleCite);
            if (level === 1) {
              nodes.push(
                <h3 key={`h-${lineIdx}`} className="md-h1">
                  {content}
                </h3>,
              );
            } else if (level === 2) {
              nodes.push(
                <h4 key={`h-${lineIdx}`} className="md-h2">
                  {content}
                </h4>,
              );
            } else {
              nodes.push(
                <h5 key={`h-${lineIdx}`} className="md-h3">
                  {content}
                </h5>,
              );
            }
            return;
          }

          if (trimmed.startsWith("> ")) {
            nodes.push(
              <blockquote key={`bq-${lineIdx}`} className="md-quote">
                {renderInline(trimmed.slice(2), byId, selectedId, toggleCite)}
              </blockquote>,
            );
            return;
          }

          nodes.push(
            <p key={`p-${lineIdx}`} className="md-p">
              {renderInline(line, byId, selectedId, toggleCite)}
            </p>,
          );
        });

        flushList(lines.length);
        return <React.Fragment key={blockIdx}>{nodes}</React.Fragment>;
      })}

      {activeCite && (
        <div
          role="region"
          aria-label={`Source ${activeCite.citation_id}`}
          className="md-citation-drawer"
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
          <div style={{ whiteSpace: "pre-wrap", fontSize: "0.8rem" }}>{activeCite.snippet}</div>
        </div>
      )}
    </div>
  );
});
