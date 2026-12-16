import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const { mockApi } = vi.hoisted(() => ({
  mockApi: {
    syncMacosCalendarReminders: vi.fn(),
    getClipBookmarklet: vi.fn(),
    ingestSakuClipUrl: vi.fn(),
  },
}));

vi.mock("../bridge", () => ({ api: mockApi }));

import { SourcesView } from "../components/SourcesView";

describe("Phase 3 Milestone 3: Mac Calendar/Reminders Sync & saku://clip Clipper", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("syncs Mac Calendar/Reminders, copies bookmarklet, and clips saku://clip URLs from SourcesView", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    mockApi.syncMacosCalendarReminders.mockResolvedValue({
      events_count: 3,
      reminders_count: 2,
      calendar_path: "/vault/04-apps/calendar/macos-calendar.md",
      reminders_path: "/vault/04-apps/calendar/macos-reminders.md",
    });
    mockApi.getClipBookmarklet.mockResolvedValue(
      "javascript:(()=>{location.href='saku://clip?title=test'})()",
    );
    mockApi.ingestSakuClipUrl.mockResolvedValue({
      indexed: 1,
      skipped: 0,
      stats: { doc_count: 1, chunk_count: 2, watched_folders: [], embedding_backend: "local-hash" },
      documents: [],
    });

    render(
      <SourcesView
        stats={{ doc_count: 0, chunk_count: 0, watched_folders: [], embedding_backend: "local-hash" }}
        documents={[]}
        blocklist={[]}
        detectedSources={[]}
        vaultPath="/vault"
        syncing={false}
        onAddFolderPath={vi.fn()}
        onPickFolder={vi.fn()}
        onRemoveFolder={vi.fn()}
        onResync={vi.fn()}
        onDropText={vi.fn()}
        onPickDropFile={vi.fn()}
        onDeleteDoc={vi.fn()}
        onUpdateBlocklist={vi.fn()}
        onConnectWebUrl={vi.fn()}
        onImportAppFile={vi.fn()}
        onConnectCodeProject={vi.fn()}
        onRefreshDetected={vi.fn()}
      />,
    );

    fireEvent.click(await screen.findByRole("button", { name: /Sync Mac Calendar & Reminders/i }));
    await waitFor(() => {
      expect(mockApi.syncMacosCalendarReminders).toHaveBeenCalled();
    });

    fireEvent.click(screen.getByRole("button", { name: /Copy Browser Bookmarklet/i }));
    await waitFor(() => {
      expect(mockApi.getClipBookmarklet).toHaveBeenCalled();
      expect(writeText).toHaveBeenCalledWith(
        "javascript:(()=>{location.href='saku://clip?title=test'})()",
      );
    });

    fireEvent.change(screen.getByPlaceholderText(/saku:\/\/clip\?title=/i), {
      target: { value: "saku://clip?title=Article&text=Summary" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Clip Link/i }));
    await waitFor(() => {
      expect(mockApi.ingestSakuClipUrl).toHaveBeenCalledWith(
        "saku://clip?title=Article&text=Summary",
      );
    });
  });
});
