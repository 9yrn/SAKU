import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SourcesView } from "../components/SourcesView";
import { WorkspaceView, type AgentPaneState } from "../components/WorkspaceView";
import { MarkdownMessage } from "../components/MarkdownMessage";
import {
  DEFAULT_AVATAR_CUSTOMIZATIONS,
  type BehaviorConfig,
  type EmailAccountSummary,
  type RoutingConfig,
} from "../types";

const BASE_BEHAVIOR: BehaviorConfig = {
  mode: "think",
  directness: 50,
  proactivity: 50,
  recency_bias: 50,
  rigor: 60,
  model_tier: "reasoning",
  temperature_override: null,
  max_tokens_override: null,
  reasoning_effort: "medium",
  avatar_id: "saku",
  personality_prompt: "",
};

const BASE_ROUTING: RoutingConfig = {
  default_provider: "gemini",
  default_model: "gemini-2.5-flash",
  ollama_url: "http://127.0.0.1:11434",
  openai_base_url: "https://api.openai.com/v1",
  fast_model: "gemini-2.5-flash",
  reasoning_model: "gemini-2.5-flash",
  heavy_model: "gemini-2.5-pro",
  enabled_providers: ["gemini"],
  provider_models: { gemini: ["gemini-2.5-flash"] },
  selected_models: { gemini: "gemini-2.5-flash" },
};

describe("Email/Personal Connectors & Live Web Access", () => {
  it("supports Email (.eml/.mbox + IMAP preset/sync/remove), RSS Feeds, and Browser Bookmarks in SourcesView", async () => {
    const onImportAppFile = vi.fn().mockResolvedValue(undefined);
    const onSaveEmailAccount = vi.fn().mockResolvedValue(undefined);
    const onSyncEmailAccount = vi.fn().mockResolvedValue(undefined);
    const onDeleteEmailAccount = vi.fn().mockResolvedValue(undefined);
    const onConnectRssFeed = vi.fn().mockResolvedValue(undefined);

    const accounts: EmailAccountSummary[] = [
      {
        id: "imap-1",
        label: "Personal Gmail",
        email: "user@gmail.com",
        imap_host: "imap.gmail.com",
        imap_port: 993,
        folder: "INBOX",
        max_messages: 20,
        configured: true,
        password_hint: "••••abcd",
        last_synced_at: 1700000100,
      },
    ];

    render(
      <SourcesView
        stats={{ doc_count: 1, chunk_count: 1, watched_folders: [], embedding_backend: "local-hash" }}
        documents={[]}
        blocklist={["*.env", "otp"]}
        detectedSources={[]}
        vaultPath="/tmp/saku-vault"
        syncing={false}
        emailAccounts={accounts}
        onAddFolderPath={vi.fn().mockResolvedValue(undefined)}
        onPickFolder={vi.fn().mockResolvedValue(undefined)}
        onRemoveFolder={vi.fn().mockResolvedValue(undefined)}
        onResync={vi.fn().mockResolvedValue(undefined)}
        onDropText={vi.fn().mockResolvedValue(undefined)}
        onPickDropFile={vi.fn().mockResolvedValue(undefined)}
        onDeleteDoc={vi.fn().mockResolvedValue(undefined)}
        onUpdateBlocklist={vi.fn().mockResolvedValue(undefined)}
        onConnectWebUrl={vi.fn().mockResolvedValue(undefined)}
        onImportAppFile={onImportAppFile}
        onConnectCodeProject={vi.fn().mockResolvedValue(undefined)}
        onRefreshDetected={vi.fn().mockResolvedValue(undefined)}
        onSaveEmailAccount={onSaveEmailAccount}
        onSyncEmailAccount={onSyncEmailAccount}
        onDeleteEmailAccount={onDeleteEmailAccount}
        onConnectRssFeed={onConnectRssFeed}
      />,
    );

    // Local email import button
    fireEvent.click(screen.getByRole("button", { name: /Import \.eml \/ \.mbox/i }));
    await waitFor(() => expect(onImportAppFile).toHaveBeenCalledWith("email"));

    // Bookmarks import button
    fireEvent.click(screen.getByRole("button", { name: /Browser Bookmarks/i }));
    await waitFor(() => expect(onImportAppFile).toHaveBeenCalledWith("bookmarks"));

    // RSS feed input + button
    fireEvent.change(screen.getByPlaceholderText(/rss|feed\.xml|atom/i), {
      target: { value: "https://example.com/feed.xml" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Add Feed/i }));
    await waitFor(() =>
      expect(onConnectRssFeed).toHaveBeenCalledWith("https://example.com/feed.xml"),
    );

    // IMAP Sync button on existing account
    fireEvent.click(screen.getByRole("button", { name: /Sync Now/i }));
    await waitFor(() => expect(onSyncEmailAccount).toHaveBeenCalledWith("imap-1"));

    // Add IMAP account form (preset autofill + save)
    fireEvent.change(screen.getByLabelText(/Email provider preset/i), {
      target: { value: "icloud" },
    });
    expect((screen.getByLabelText(/IMAP host/i) as HTMLInputElement).value).toBe(
      "imap.mail.me.com",
    );
    fireEvent.change(screen.getByPlaceholderText(/you@example\.com/i), {
      target: { value: "alex@icloud.com" },
    });
    fireEvent.change(screen.getByPlaceholderText(/App password/i), {
      target: { value: "xxxx-yyyy-zzzz" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Connect & Sync Email/i }));
    await waitFor(() => expect(onSaveEmailAccount).toHaveBeenCalled());

    // Delete account
    fireEvent.click(screen.getByRole("button", { name: /Remove email Personal Gmail/i }));
    await waitFor(() => expect(onDeleteEmailAccount).toHaveBeenCalledWith("imap-1"));
  });

  it("cycles Web access mode in WorkspaceView and renders interactive [W1] web citations", async () => {
    const onCyclePaneWebMode = vi.fn();
    const pane: AgentPaneState = {
      paneId: "p1",
      conversationId: "c1",
      avatarId: "saku",
      providerOverride: "gemini",
      modelOverride: "gemini-2.5-flash",
      behavior: BASE_BEHAVIOR,
      messages: [],
      streamingText: "",
      streamingCitations: [],
      streamingCollabTurns: [],
      avatarState: "idle",
      sending: false,
      errorMsg: null,
      webMode: "auto",
    };

    render(
      <WorkspaceView
        layout="tabs"
        panes={[pane]}
        autoPane={{ ...pane, paneId: "auto", conversationId: "auto-c", isAuto: true }}
        activeTabId="p1"
        routing={BASE_ROUTING}
        stats={{ doc_count: 1, chunk_count: 1, watched_folders: [], embedding_backend: "local-hash" }}
        documents={[]}
        conversations={[]}
        avatarCustomizations={DEFAULT_AVATAR_CUSTOMIZATIONS}
        agentGrowth={[]}
        reducedMotion={true}
        selectedDocIds={[]}
        selectedFolders={[]}
        sharedNotes={[]}
        onSelectTab={vi.fn()}
        onToggleLayout={vi.fn()}
        onAddPane={vi.fn()}
        onClosePane={vi.fn()}
        onChangePaneFriend={vi.fn()}
        onChangePaneBehavior={vi.fn()}
        onChangePaneModel={vi.fn()}
        onNewPaneChat={vi.fn()}
        onCyclePaneWebMode={onCyclePaneWebMode}
        onLoadConversationInPane={vi.fn()}
        onSendInPane={vi.fn()}
        onBroadcastPrompt={vi.fn()}
        onTypingPulse={vi.fn()}
        onPinMessage={vi.fn()}
        onTeachMemory={vi.fn().mockResolvedValue(undefined)}
        onDeleteMemory={vi.fn().mockResolvedValue(undefined)}
        onToggleDoc={vi.fn()}
        onToggleFolder={vi.fn()}
        onSelectAllDocs={vi.fn()}
        onAddSharedNote={vi.fn()}
        onRemoveSharedNote={vi.fn()}
        onAttachFile={vi.fn()}
        onOpenSettings={vi.fn()}
        onOpenSources={vi.fn()}
      />,
    );

    const webChip = screen.getByRole("button", { name: /Web access mode for Saku/i });
    expect(webChip.textContent).toMatch(/Web:\s*Auto/i);
    fireEvent.click(webChip);
    expect(onCyclePaneWebMode).toHaveBeenCalledWith("p1");

    // [W1] Web Citation rendering + click-to-inspect
    render(
      <MarkdownMessage
        text="Tokyo weather right now is 18°C and clear [W1], matching your itinerary [S1]."
        citations={[
          {
            citation_id: "W1",
            doc_id: 0,
            doc_title: "Weather: Tokyo, Japan",
            path_or_ref: "https://api.open-meteo.com/v1/forecast",
            source_kind: "web-weather",
            heading: "Current Weather",
            start_line: 1,
            end_line: 4,
            snippet: "Temperature: 18.2 C, Wind: 11 km/h",
            score: 1,
            updated_at: 1700000000,
          },
          {
            citation_id: "S1",
            doc_id: 1,
            doc_title: "tokyo-trip.md",
            path_or_ref: "/vault/02-projects/tokyo-trip.md",
            source_kind: "note",
            heading: "Plan",
            start_line: 1,
            end_line: 3,
            snippet: "Pack light jacket.",
            score: 0.9,
            updated_at: 1700000000,
          },
        ]}
      />,
    );

    const w1Btn = screen.getByRole("button", { name: /Inspect source W1/i });
    fireEvent.click(w1Btn);
    expect(screen.getByText(/Weather: Tokyo, Japan/i)).toBeTruthy();
    expect(screen.getByText(/https:\/\/api\.open-meteo\.com\/v1\/forecast/i)).toBeTruthy();
  });
});
