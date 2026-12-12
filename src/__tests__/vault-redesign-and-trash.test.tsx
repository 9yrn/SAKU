import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  DEFAULT_UI_PREFS,
  type VaultAuthStatus,
  type VaultOverviewMeta,
  type VaultTrashItem,
  type VaultTreeNode,
} from "../types";

const { mockApi } = vi.hoisted(() => ({
  mockApi: {
    vaultAuthStatus: vi.fn<() => Promise<VaultAuthStatus>>(),
    vaultAuthSetup: vi.fn(),
    vaultAuthUnlock: vi.fn(),
    vaultAuthLock: vi.fn(),
    vaultAuthUpdatePolicy: vi.fn(),
    vaultAuthDisable: vi.fn(),
    vaultListTree: vi.fn<() => Promise<VaultTreeNode[]>>(),
    vaultReadFile: vi.fn(),
    vaultWriteFile: vi.fn(),
    vaultCreateFile: vi.fn(),
    vaultMoveFile: vi.fn(),
    vaultDeleteFile: vi.fn(),
    vaultRebuildIndex: vi.fn(),
    vaultListTrash: vi.fn<() => Promise<VaultTrashItem[]>>(),
    vaultRestoreFile: vi.fn(),
    vaultPurgeTrashItem: vi.fn(),
    vaultEmptyTrash: vi.fn(),
    vaultGetOverview: vi.fn<() => Promise<VaultOverviewMeta>>(),
    vaultUploadBytes: vi.fn(),
  },
}));

vi.mock("../bridge", () => ({
  api: mockApi,
}));

import { VaultExplorerView } from "../components/VaultExplorerView";

const SAMPLE_TREE: VaultTreeNode[] = [
  {
    name: "Vault Overview",
    rel_path: "",
    description: "Auto-generated readable map",
    file_count: 1,
    files: [
      {
        name: "INDEX.md",
        rel_path: "INDEX.md",
        kind: "md",
        folder: "",
        size_bytes: 240,
        updated_at: 1700000000,
        summary: "Concise directory overview",
      },
    ],
  },
  {
    name: "00-inbox",
    rel_path: "00-inbox",
    description: "Quick captures & unsorted notes",
    file_count: 1,
    files: [
      {
        name: "morning-idea.md",
        rel_path: "00-inbox/morning-idea.md",
        kind: "md",
        folder: "00-inbox",
        size_bytes: 1200,
        updated_at: 1700000100,
        summary: "Voice note draft",
      },
    ],
  },
  {
    name: "02-projects",
    rel_path: "02-projects",
    description: "Active projects, specs & drafts",
    file_count: 1,
    files: [
      {
        name: "roadmap.md",
        rel_path: "02-projects/roadmap.md",
        kind: "md",
        folder: "02-projects",
        size_bytes: 4096,
        updated_at: 1700000200,
        summary: "Q1 product milestones",
      },
    ],
  },
];

const SAMPLE_OVERVIEW: VaultOverviewMeta = {
  total_bytes: 5536,
  total_files: 3,
  trash_bytes: 640,
  trash_files: 1,
  by_folder: [
    { folder: "00-inbox", label: "00-inbox", file_count: 1, size_bytes: 1200 },
    { folder: "02-projects", label: "02-projects", file_count: 1, size_bytes: 4096 },
  ],
  recent_activity: [
    {
      id: "act-1",
      action: "created",
      target_rel: "02-projects/roadmap.md",
      detail: "Created roadmap.md",
      timestamp: 1700000200,
    },
  ],
};

const SAMPLE_TRASH: VaultTrashItem[] = [
  {
    id: "trash-1",
    name: "old-scratch.md",
    original_rel_path: "00-inbox/old-scratch.md",
    original_folder: "00-inbox",
    deleted_at: 1700000050,
    expires_at: 1700000050 + 30 * 86400,
    size_bytes: 640,
    summary: "Archived brainstorm",
  },
];

describe("VaultExplorerView Redesign & Recently Deleted Trash", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockApi.vaultAuthStatus.mockResolvedValue({
      configured: false,
      unlocked: true,
      auto_lock_minutes: 15,
      shield_ai_when_locked: false,
      locked_until_unix: null,
    });
    mockApi.vaultListTree.mockResolvedValue(SAMPLE_TREE);
    mockApi.vaultReadFile.mockResolvedValue("# SAKU Context Vault — Index");
    mockApi.vaultListTrash.mockResolvedValue(SAMPLE_TRASH);
    mockApi.vaultGetOverview.mockResolvedValue(SAMPLE_OVERVIEW);
  });

  it("renders view switcher, folder cards, upload zone, and right rail storage & activity", async () => {
    render(
      <VaultExplorerView
        vaultPath="/Users/demo/context-vault"
        uiPrefs={DEFAULT_UI_PREFS}
        onVaultMutated={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    await waitFor(() => expect(screen.getByRole("tab", { name: /Overview/i })).toBeTruthy());
    expect(screen.getByRole("tab", { name: /List/i })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /Cards/i })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /Split Reader/i })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /Recently Deleted/i })).toBeTruthy();

    // Right rail Storage & Recent Activity
    expect(screen.getByText(/Vault Storage/i)).toBeTruthy();
    expect(screen.getByText(/Recent Activity/i)).toBeTruthy();
    expect(screen.getByText(/Created roadmap\.md/i)).toBeTruthy();

    // Inline drop/upload zone
    expect(screen.getByLabelText(/Upload file to vault/i)).toBeTruthy();
  });

  it("supports soft-delete to Recently Deleted, restoring, permanently deleting, and emptying trash", async () => {
    mockApi.vaultDeleteFile.mockResolvedValue(SAMPLE_TREE);
    mockApi.vaultRestoreFile.mockResolvedValue(["00-inbox/old-scratch.md", SAMPLE_TREE]);
    mockApi.vaultPurgeTrashItem.mockResolvedValue([]);
    mockApi.vaultEmptyTrash.mockResolvedValue([]);

    const onVaultMutated = vi.fn().mockResolvedValue(undefined);
    render(
      <VaultExplorerView
        vaultPath="/Users/demo/context-vault"
        uiPrefs={DEFAULT_UI_PREFS}
        onVaultMutated={onVaultMutated}
      />,
    );

    await waitFor(() => expect(screen.getByText("morning-idea.md")).toBeTruthy());

    // Open file then delete (soft delete)
    mockApi.vaultReadFile.mockResolvedValueOnce("# Morning Idea\n\nContent");
    fireEvent.click(screen.getByText("morning-idea.md"));
    await waitFor(() => expect(screen.getByRole("button", { name: /Delete vault file/i })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /Delete vault file/i }));
    await waitFor(() =>
      expect(mockApi.vaultDeleteFile).toHaveBeenCalledWith("00-inbox/morning-idea.md"),
    );

    // Switch to Recently Deleted tab
    fireEvent.click(screen.getByRole("tab", { name: /Recently Deleted/i }));
    await waitFor(() => expect(screen.getByText("old-scratch.md")).toBeTruthy());
    expect(screen.getByText(/00-inbox\/old-scratch\.md/i)).toBeTruthy();

    // Restore item
    fireEvent.click(screen.getByRole("button", { name: /Restore old-scratch\.md/i }));
    await waitFor(() => expect(mockApi.vaultRestoreFile).toHaveBeenCalledWith("trash-1"));

    // Purge single item
    fireEvent.click(screen.getByRole("button", { name: /Delete old-scratch\.md permanently/i }));
    await waitFor(() => expect(mockApi.vaultPurgeTrashItem).toHaveBeenCalledWith("trash-1"));

    // Empty trash (requires confirm click)
    mockApi.vaultListTrash.mockResolvedValueOnce(SAMPLE_TRASH);
    const emptyBtn = screen.getByRole("button", { name: /Empty Trash/i });
    fireEvent.click(emptyBtn);
    const confirmBtn = screen.getByRole("button", { name: /Confirm Empty Trash/i });
    fireEvent.click(confirmBtn);
    await waitFor(() => expect(mockApi.vaultEmptyTrash).toHaveBeenCalled());
  });
});
