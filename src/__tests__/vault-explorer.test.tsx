import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DEFAULT_UI_PREFS, type VaultAuthStatus, type VaultTreeNode } from "../types";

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
        size_bytes: 120,
        updated_at: 1700000000,
        summary: "Voice note draft",
      },
    ],
  },
  {
    name: "02-projects",
    rel_path: "02-projects",
    description: "Active projects, specs & drafts",
    file_count: 0,
    files: [],
  },
];

describe("VaultExplorerView Authentication & Organized File System", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("gates file access behind passcode unlock, reads/edits/creates/moves files, and locks cleanly", async () => {
    mockApi.vaultAuthStatus.mockResolvedValue({
      configured: true,
      unlocked: false,
      auto_lock_minutes: 15,
      shield_ai_when_locked: true,
      locked_until_unix: null,
    });
    mockApi.vaultAuthUnlock
      .mockRejectedValueOnce(new Error("Incorrect passcode (4 attempts left before cooldown)."))
      .mockResolvedValueOnce({
        configured: true,
        unlocked: true,
        auto_lock_minutes: 15,
        shield_ai_when_locked: true,
        locked_until_unix: null,
      });
    mockApi.vaultListTree.mockResolvedValue(SAMPLE_TREE);
    mockApi.vaultReadFile
      .mockResolvedValueOnce("# SAKU Context Vault — Index\n\n- `00-inbox/morning-idea.md` — Voice note draft")
      .mockResolvedValueOnce("# Morning Idea\n\nBuild an organized local vault.")
      .mockResolvedValue("# Morning Idea\n\nUpdated organized note.");
    mockApi.vaultWriteFile.mockResolvedValue(SAMPLE_TREE);
    mockApi.vaultCreateFile.mockResolvedValue(["02-projects/spec.md", SAMPLE_TREE]);
    mockApi.vaultMoveFile.mockResolvedValue(["02-projects/morning-idea.md", SAMPLE_TREE]);
    mockApi.vaultAuthLock.mockResolvedValue({
      configured: true,
      unlocked: false,
      auto_lock_minutes: 15,
      shield_ai_when_locked: true,
      locked_until_unix: null,
    });

    const onVaultMutated = vi.fn().mockResolvedValue(undefined);
    render(
      <VaultExplorerView
        vaultPath="/Users/demo/context-vault"
        uiPrefs={DEFAULT_UI_PREFS}
        onVaultMutated={onVaultMutated}
      />,
    );

    // Initially locked
    await waitFor(() => expect(screen.getByPlaceholderText(/Enter vault passcode/i)).toBeTruthy());
    expect(mockApi.vaultListTree).not.toHaveBeenCalled();

    // Wrong passcode shows alert
    fireEvent.change(screen.getByPlaceholderText(/Enter vault passcode/i), {
      target: { value: "wrong" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Unlock Vault/i }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/Incorrect passcode/i));

    // Correct passcode unlocks & loads organized tree
    fireEvent.change(screen.getByPlaceholderText(/Enter vault passcode/i), {
      target: { value: "saku-pass" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Unlock Vault/i }));

    await waitFor(() => expect(screen.getByText("00-inbox")).toBeTruthy());
    expect(screen.getByText("morning-idea.md")).toBeTruthy();

    // Select a file and switch to Edit -> Save
    fireEvent.click(screen.getByText("morning-idea.md"));
    await waitFor(() => expect(screen.getByText(/Build an organized local vault\./i)).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: /^Edit$/i }));
    fireEvent.change(screen.getByLabelText(/Vault Markdown Editor/i), {
      target: { value: "# Morning Idea\n\nUpdated organized note." },
    });
    fireEvent.click(screen.getByRole("button", { name: /Save File/i }));
    await waitFor(() =>
      expect(mockApi.vaultWriteFile).toHaveBeenCalledWith(
        "00-inbox/morning-idea.md",
        "# Morning Idea\n\nUpdated organized note.",
      ),
    );

    // Move to 02-projects
    fireEvent.change(screen.getByLabelText(/Move file to folder/i), {
      target: { value: "02-projects" },
    });
    await waitFor(() =>
      expect(mockApi.vaultMoveFile).toHaveBeenCalledWith("00-inbox/morning-idea.md", "02-projects"),
    );

    // Create new note
    fireEvent.click(screen.getByRole("button", { name: /\+ New Note/i }));
    fireEvent.change(screen.getByPlaceholderText(/Note title/i), { target: { value: "Spec" } });
    fireEvent.change(screen.getByPlaceholderText(/Write concise Markdown/i), {
      target: { value: "Structured content." },
    });
    fireEvent.click(screen.getByRole("button", { name: /Create Note/i }));
    await waitFor(() =>
      expect(mockApi.vaultCreateFile).toHaveBeenCalledWith("00-inbox", "Spec", "Structured content."),
    );

    // Manual lock immediately restores gate
    fireEvent.click(screen.getByRole("button", { name: /Lock Vault/i }));
    await waitFor(() => expect(screen.getByPlaceholderText(/Enter vault passcode/i)).toBeTruthy());
  });

  it("allows setting up a passcode with AI shielding when vault is unprotected", async () => {
    mockApi.vaultAuthStatus.mockResolvedValue({
      configured: false,
      unlocked: true,
      auto_lock_minutes: 15,
      shield_ai_when_locked: false,
      locked_until_unix: null,
    });
    mockApi.vaultListTree.mockResolvedValue(SAMPLE_TREE);
    mockApi.vaultReadFile.mockResolvedValue("# SAKU Context Vault — Index");
    mockApi.vaultAuthSetup.mockResolvedValue({
      configured: true,
      unlocked: true,
      auto_lock_minutes: 5,
      shield_ai_when_locked: true,
      locked_until_unix: null,
    });

    render(
      <VaultExplorerView
        vaultPath="/Users/demo/context-vault"
        uiPrefs={DEFAULT_UI_PREFS}
        onVaultMutated={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    await waitFor(() => expect(screen.getByRole("button", { name: /Protect Vault/i })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /Protect Vault/i }));

    fireEvent.change(screen.getByPlaceholderText(/New passcode/i), {
      target: { value: "secret42" },
    });
    fireEvent.change(screen.getByLabelText(/Auto-lock timer/i), {
      target: { value: "5" },
    });
    fireEvent.click(screen.getByLabelText(/Shield vault from AI while locked/i));
    fireEvent.click(screen.getByRole("button", { name: /Enable Vault Lock/i }));

    await waitFor(() =>
      expect(mockApi.vaultAuthSetup).toHaveBeenCalledWith("secret42", 5, true),
    );
  });
});
