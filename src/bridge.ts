import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  AgentGrowth,
  AgentLearningState,
  AppIconId,
  BehaviorConfig,
  BenchmarkReport,
  BootstrapState,
  ChatMessage,
  Citation,
  ClipboardSanitizeResult,
  ConsolidationReport,
  ContextScope,
  ConversationSummary,
  DetectedAppSource,
  EmailAccountInput,
  EmailAccountSummary,
  EmailSyncResponse,
  LocalRuntimeProgress,
  LocalRuntimeStatus,
  LocalSetupResult,
  McpAppPreset,
  McpBenchmarkResult,
  McpServerConfig,
  McpServerInput,
  OsSyncSummary,
  PendingToolApproval,
  PersonaDoc,
  ProviderAuthStatus,
  QuickAccessStatus,
  RoutingConfig,
  SemanticEmbeddingStatus,
  StreamEventPayload,
  SyncResult,
  UiPrefs,
  VaultAuthStatus,
  VaultOverviewMeta,
  VaultTrashItem,
  VaultTreeNode,
  VerifyProviderResult,
  WebAccessMode,
} from "./types";

export const api = {
  getBootstrap: () => invoke<BootstrapState>("get_bootstrap"),
  addWatchedFolder: (folderPath: string) =>
    invoke<SyncResult>("add_watched_folder", { folderPath }),
  removeWatchedFolder: (folderPath: string) =>
    invoke<SyncResult>("remove_watched_folder", { folderPath }),
  resyncSources: () => invoke<SyncResult>("resync_sources"),
  ingestDropboxText: (title: string, text: string) =>
    invoke<SyncResult>("ingest_dropbox_text", { title, text }),
  ingestDropboxFile: (filePath: string) =>
    invoke<SyncResult>("ingest_dropbox_file", { filePath }),
  ingestDropboxBytes: (title: string, ext: string, bytes: number[]) =>
    invoke<SyncResult>("ingest_dropbox_bytes", { title, ext, bytes }),
  sanitizeClipboardContext: (text?: string) =>
    invoke<ClipboardSanitizeResult>("sanitize_clipboard_context", { text: text ?? null }),
  deleteDocument: (docId: number) => invoke<SyncResult>("delete_document", { docId }),
  updateBlocklist: (patterns: string[]) => invoke<string[]>("update_blocklist", { patterns }),
  saveSettings: (payload: {
    behavior?: BehaviorConfig;
    routing?: RoutingConfig;
    uiPrefs?: UiPrefs;
  }) => invoke<void>("save_settings", payload),
  checkSubscriptionProviders: () =>
    invoke<ProviderAuthStatus[]>("check_subscription_providers"),
  launchSubscriptionLogin: (provider: string) =>
    invoke<string>("launch_subscription_login", { provider }),
  verifyProvider: (provider: string, baseUrl?: string) =>
    invoke<VerifyProviderResult>("verify_provider", {
      provider,
      baseUrl: baseUrl ?? null,
    }),
  disableProvider: (provider: string) =>
    invoke<BootstrapState>("disable_provider", { provider }),
  getConversationMessages: (conversationId: string) =>
    invoke<ChatMessage[]>("get_conversation_messages", { conversationId }),
  deleteConversation: (conversationId: string) =>
    invoke<ConversationSummary[]>("delete_conversation", { conversationId }),
  summarizeConversationSession: (conversationId: string) =>
    invoke<ConversationSummary>("summarize_conversation_session", { conversationId }),
  globalSearch: (query: string, recencyBias?: number) =>
    invoke<Citation[]>("global_search", { query, recencyBias }),
  sendChatMessage: (
    conversationId: string,
    prompt: string,
    behavior: BehaviorConfig,
    options?: {
      providerOverride?: string;
      modelOverride?: string;
      contextScope?: ContextScope;
      autoRoute?: boolean;
      autonomousHandoffs?: boolean;
      allowVaultWrites?: boolean;
      verifyPass?: boolean;
      webMode?: WebAccessMode;
    },
  ) =>
    invoke<ChatMessage>("send_chat_message", {
      conversationId,
      prompt,
      behavior,
      providerOverride: options?.providerOverride ?? null,
      modelOverride: options?.modelOverride ?? null,
      contextScope: options?.contextScope ?? null,
      autoRoute: options?.autoRoute ?? null,
      autonomousHandoffs: options?.autonomousHandoffs ?? null,
      allowVaultWrites: options?.allowVaultWrites ?? null,
      verifyPass: options?.verifyPass ?? null,
      webMode: options?.webMode ?? null,
    }),
  autoClassifyPrompt: (prompt: string) =>
    invoke<{ avatar_id: string; reason: string }>("auto_classify_prompt", { prompt }),
  getPersonaProfiles: () => invoke<PersonaDoc[]>("get_persona_profiles"),
  teachFriendMemory: (avatarId: string, note: string) =>
    invoke<AgentGrowth[]>("teach_friend_memory", { avatarId, note }),
  deleteFriendMemory: (avatarId: string, memoryId: string) =>
    invoke<AgentGrowth[]>("delete_friend_memory", { avatarId, memoryId }),
  detectEverydaySources: () => invoke<DetectedAppSource[]>("detect_everyday_sources"),
  connectWebUrl: (url: string) => invoke<SyncResult>("connect_web_url", { url }),
  importAppContextFile: (appKind: string, filePath: string) =>
    invoke<SyncResult>("import_app_context_file", { appKind, filePath }),
  connectCodeProject: (folderPath: string) =>
    invoke<SyncResult>("connect_code_project", { folderPath }),
  captureDailyNote: (title: string, text: string, bucket?: string) =>
    invoke<SyncResult>("capture_daily_note", { title, text, bucket: bucket ?? null }),
  runBenchmarks: () => invoke<BenchmarkReport>("run_benchmarks"),
  toggleQuickWindow: () => invoke<void>("toggle_quick_window"),
  openMainWindow: () => invoke<void>("open_main_window"),
  configureQuickAccess: (menuBarEnabled: boolean, shortcutEnabled: boolean) =>
    invoke<QuickAccessStatus>("configure_quick_access", { menuBarEnabled, shortcutEnabled }),
  vaultAuthStatus: () => invoke<VaultAuthStatus>("vault_auth_status"),
  vaultAuthSetup: (passcode: string, autoLockMinutes: number, shieldAiWhenLocked: boolean) =>
    invoke<VaultAuthStatus>("vault_auth_setup", {
      passcode,
      autoLockMinutes,
      shieldAiWhenLocked,
    }),
  vaultAuthUnlock: (passcode: string) =>
    invoke<VaultAuthStatus>("vault_auth_unlock", { passcode }),
  vaultAuthLock: () => invoke<VaultAuthStatus>("vault_auth_lock"),
  vaultAuthUpdatePolicy: (autoLockMinutes: number, shieldAiWhenLocked: boolean) =>
    invoke<VaultAuthStatus>("vault_auth_update_policy", {
      autoLockMinutes,
      shieldAiWhenLocked,
    }),
  vaultAuthDisable: (currentPasscode: string) =>
    invoke<VaultAuthStatus>("vault_auth_disable", { currentPasscode }),
  vaultListTree: () => invoke<VaultTreeNode[]>("vault_list_tree"),
  vaultReadFile: (relPath: string) => invoke<string>("vault_read_file", { relPath }),
  vaultWriteFile: (relPath: string, content: string) =>
    invoke<VaultTreeNode[]>("vault_write_file", { relPath, content }),
  vaultCreateFile: (folderRel: string, title: string, body: string) =>
    invoke<[string, VaultTreeNode[]]>("vault_create_file", { folderRel, title, body }),
  vaultMoveFile: (fromRel: string, toFolderRel: string, newName?: string) =>
    invoke<[string, VaultTreeNode[]]>("vault_move_file", {
      fromRel,
      toFolderRel,
      newName: newName ?? null,
    }),
  vaultDeleteFile: (relPath: string) => invoke<VaultTreeNode[]>("vault_delete_file", { relPath }),
  vaultRebuildIndex: () => invoke<VaultTreeNode[]>("vault_rebuild_index"),
  vaultListTrash: () => invoke<VaultTrashItem[]>("vault_list_trash"),
  vaultRestoreFile: (trashId: string) =>
    invoke<[string, VaultTreeNode[]]>("vault_restore_file", { trashId }),
  vaultPurgeTrashItem: (trashId: string) =>
    invoke<VaultTrashItem[]>("vault_purge_trash_item", { trashId }),
  vaultEmptyTrash: () => invoke<VaultTrashItem[]>("vault_empty_trash"),
  vaultGetOverview: () => invoke<VaultOverviewMeta>("vault_get_overview"),
  vaultUploadBytes: (folderRel: string, filename: string, bytes: number[]) =>
    invoke<[string, VaultTreeNode[]]>("vault_upload_bytes", { folderRel, filename, bytes }),
  listEmailAccounts: () => invoke<EmailAccountSummary[]>("list_email_accounts"),
  saveEmailAccount: (account: EmailAccountInput) =>
    invoke<EmailAccountSummary[]>("save_email_account", { account }),
  deleteEmailAccount: (accountId: string) =>
    invoke<EmailAccountSummary[]>("delete_email_account", { accountId }),
  syncEmailAccount: (accountId: string) =>
    invoke<EmailSyncResponse>("sync_email_account", { accountId }),
  connectRssFeed: (url: string) => invoke<SyncResult>("connect_rss_feed", { url }),
  getLearningState: (avatarId: string) =>
    invoke<AgentLearningState>("get_learning_state", { avatarId }),
  submitMessageFeedback: (payload: {
    avatarId: string;
    promptText: string;
    responseText: string;
    rating: number;
    correctionNote?: string;
    modelUsed: string;
  }) =>
    invoke<AgentLearningState>("submit_message_feedback", {
      avatarId: payload.avatarId,
      promptText: payload.promptText,
      responseText: payload.responseText,
      rating: payload.rating,
      correctionNote: payload.correctionNote ?? null,
      modelUsed: payload.modelUsed,
    }),
  deletePlaybookRule: (avatarId: string, ruleId: string) =>
    invoke<AgentLearningState>("delete_playbook_rule", { avatarId, ruleId }),
  consolidateAgentPlaybook: (avatarId: string) =>
    invoke<[ConsolidationReport, AgentLearningState]>("consolidate_agent_playbook", {
      avatarId,
    }),
  getSemanticEmbeddingStatus: () =>
    invoke<SemanticEmbeddingStatus>("get_semantic_embedding_status"),
  installSemanticEmbeddings: () =>
    invoke<SemanticEmbeddingStatus>("install_semantic_embeddings"),
  getLocalRuntimeStatus: () => invoke<LocalRuntimeStatus>("get_local_runtime_status"),
  setupLocalModel: (modelId?: string) =>
    invoke<LocalSetupResult>("setup_local_model", { modelId: modelId ?? null }),
  stopLocalRuntime: () => invoke<LocalRuntimeStatus>("stop_local_runtime"),
  onLocalRuntimeProgress: (
    handler: (payload: LocalRuntimeProgress) => void,
  ): Promise<UnlistenFn> =>
    listen<LocalRuntimeProgress>("saku://local-runtime-progress", (e) => handler(e.payload)),
  listPendingToolApprovals: () =>
    invoke<PendingToolApproval[]>("list_pending_tool_approvals"),
  resolveToolApproval: (approvalId: string, approved: boolean) =>
    invoke<string>("resolve_tool_approval", { approvalId, approved }),
  onToolApproval: (handler: (payload: PendingToolApproval) => void): Promise<UnlistenFn> =>
    listen<PendingToolApproval>("saku://tool-approval", (e) => handler(e.payload)),
  listMcpServers: () => invoke<McpServerConfig[]>("list_mcp_servers"),
  saveMcpServer: (input: McpServerInput) =>
    invoke<McpServerConfig[]>("save_mcp_server", { input }),
  deleteMcpServer: (serverId: string) =>
    invoke<McpServerConfig[]>("delete_mcp_server", { serverId }),
  refreshMcpServerTools: (serverId: string) =>
    invoke<McpServerConfig[]>("refresh_mcp_server_tools", { serverId }),
  repinMcpServerSchema: (serverId: string) =>
    invoke<McpServerConfig[]>("repin_mcp_server_schema", { serverId }),
  detectMcpAppPresets: () => invoke<McpAppPreset[]>("detect_mcp_app_presets"),
  benchmarkMcpServer: (serverId: string, iterations?: number) =>
    invoke<McpBenchmarkResult>("benchmark_mcp_server", {
      serverId,
      iterations: iterations ?? null,
    }),
  syncMacosCalendarReminders: () =>
    invoke<OsSyncSummary>("sync_macos_calendar_reminders"),
  ingestSakuClipUrl: (clipUrl: string) =>
    invoke<SyncResult>("ingest_saku_clip_url", { clipUrl }),
  getClipBookmarklet: () => invoke<string>("get_clip_bookmarklet"),
  setAppIcon: (iconId: AppIconId) => invoke<void>("set_app_icon", { iconId }),
  onChatStream: (handler: (payload: StreamEventPayload) => void): Promise<UnlistenFn> =>
    listen<StreamEventPayload>("saku://chat-stream", (e) => handler(e.payload)),
};
