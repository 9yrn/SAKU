export type SlashMode = "brief" | "think" | "deep" | "ghost";
export type ModelTier = "fast" | "reasoning" | "heavy";
export type ProviderId = "local" | "ollama" | "openai" | "anthropic" | "gemini";

export type AvatarId = "saku" | "mika" | "ren" | "nori" | "kumo";
export type AvatarExpression = "default" | "wink" | "happy" | "focused";
export type AvatarEyewear = "auto" | "none" | "round" | "square";
export type AvatarShape = "squircle" | "circle" | "card";
export type FontPreset = "rounded" | "humanist" | "editorial" | "system";
export type WorkspaceLayout = "tabs" | "split";
export type WebAccessMode = "auto" | "on" | "off";

export interface AvatarCustomization {
  characterId: AvatarId;
  bgColor: string;
  shape: AvatarShape;
  expression: AvatarExpression;
  eyewear: AvatarEyewear;
  flair: boolean;
}

export type AvatarState =
  | "idle"
  | "typing"
  | "retrieving"
  | "generating"
  | "vault_locked"
  | "drop_active"
  | "error";

export interface BehaviorConfig {
  mode: SlashMode;
  directness: number;
  proactivity: number;
  recency_bias: number;
  rigor: number;
  model_tier: ModelTier;
  temperature_override: number | null;
  max_tokens_override: number | null;
  reasoning_effort: "low" | "medium" | "high";
  avatar_id?: AvatarId;
  personality_prompt?: string;
}

export interface SlashPreset {
  mode: SlashMode;
  label: string;
  tagline: string;
  directness: number;
  proactivity: number;
  recency_bias: number;
  rigor: number;
  model_tier: ModelTier;
}

export const SLASH_MODE_PRESETS: Record<SlashMode, SlashPreset> = {
  brief: {
    mode: "brief",
    label: "Chief of Staff",
    tagline: "Concise, bullet-first, deadlines & actions",
    directness: 88,
    proactivity: 85,
    recency_bias: 85,
    rigor: 85,
    model_tier: "fast",
  },
  think: {
    mode: "think",
    label: "Thought Partner",
    tagline: "Balanced synthesis & targeted follow-ups",
    directness: 45,
    proactivity: 55,
    recency_bias: 55,
    rigor: 60,
    model_tier: "reasoning",
  },
  deep: {
    mode: "deep",
    label: "Analyst",
    tagline: "Thorough cross-source synthesis & strict citations",
    directness: 25,
    proactivity: 50,
    recency_bias: 15,
    rigor: 95,
    model_tier: "heavy",
  },
  ghost: {
    mode: "ghost",
    label: "Pure Utility",
    tagline: "Zero pleasantries; strictly requested output",
    directness: 98,
    proactivity: 5,
    recency_bias: 50,
    rigor: 85,
    model_tier: "fast",
  },
};

export interface RoutingConfig {
  default_provider: ProviderId;
  default_model: string;
  ollama_url: string;
  local_url?: string;
  fast_model: string;
  reasoning_model: string;
  heavy_model: string;
  enabled_providers: ProviderId[];
  provider_models: Partial<Record<ProviderId, string[]>>;
  selected_models: Partial<Record<ProviderId, string>>;
}

export interface ProviderAuthStatus {
  provider: ProviderId;
  cli_name: string;
  cli_installed: boolean;
  authenticated: boolean;
  status_label: string;
  login_command: string;
  install_hint: string;
}

export interface LocalModelSpec {
  id: string;
  label: string;
  filename?: string;
  url?: string;
  size_label: string;
  min_ram_gb: number;
  installed: boolean;
}

export interface LocalRuntimeStatus {
  total_ram_gb: number;
  recommended_model_id: string;
  binary_installed: boolean;
  running: boolean;
  running_model_id: string | null;
  endpoint_url: string | null;
  catalog: LocalModelSpec[];
}

export interface LocalRuntimeProgress {
  stage: string;
  message: string;
  downloaded_bytes: number;
  total_bytes: number;
  percent: number;
}

export interface LocalSetupResult {
  routing: RoutingConfig;
  status: LocalRuntimeStatus;
}

export interface SemanticEmbeddingStatus {
  installed: boolean;
  loaded: boolean;
  model_name: string;
  dim: number;
  semantic_chunks: number;
  total_chunks: number;
}

export interface PendingToolApproval {
  id: string;
  conversation_id: string;
  tool_name: string;
  server_id: string | null;
  summary: string;
  arguments_json: string;
  tainted: boolean;
  created_at: number;
}

export interface McpToolInfo {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
  read_only: boolean;
}

export interface McpServerConfig {
  id: string;
  name: string;
  transport: "stdio" | "http";
  command: string;
  args: string[];
  url: string;
  enabled: boolean;
  pinned_schema_hash: string | null;
  schema_drifted: boolean;
  tools: McpToolInfo[];
  last_checked_at: number | null;
}

export interface McpServerInput {
  id?: string;
  name: string;
  transport: "stdio" | "http";
  command: string;
  args: string[];
  url: string;
  auth_token?: string;
  enabled: boolean;
}

export interface McpAppPreset {
  id: string;
  app_kind: string;
  label: string;
  description: string;
  transport: "stdio" | "http";
  command: string;
  args: string[];
  url: string;
  runtime_ready: boolean;
  runtime_hint: string;
}

export interface McpBenchmarkResult {
  server_id: string;
  server_name: string;
  transport: string;
  connected: boolean;
  tool_count: number;
  read_only_tool_count: number;
  init_and_list_ms: number;
  schema_hash_ms: number;
  sample_tool_name: string | null;
  call_iterations: number;
  single_session_p50_ms: number | null;
  single_session_p95_ms: number | null;
  cold_spawn_call_ms: number | null;
  payload_bytes: number;
  error: string | null;
}

export interface OsSyncSummary {
  events_count: number;
  reminders_count: number;
  calendar_path: string;
  reminders_path: string;
}

export interface ClipboardSanitizeResult {
  text: string;
  blocked: boolean;
  redacted_count: number;
  truncated: boolean;
  reason: string | null;
}

export interface VerifyProviderResult {
  provider: ProviderId;
  models: string[];
  selected_model: string;
  routing: RoutingConfig;
  provider_auth: ProviderAuthStatus[];
}

export interface SharedNote {
  id: string;
  author_name: string;
  avatar_id: AvatarId;
  content: string;
}

export interface ContextScope {
  doc_ids?: number[];
  folders?: string[];
  shared_notes: SharedNote[];
}

export interface LearnedMemory {
  id: string;
  note: string;
  kind: string;
  created_at: number;
}

export interface CollaborationTurn {
  from_avatar: string;
  to_avatar: string;
  request: string;
  response: string;
  depth?: number;
  handoff?: boolean;
}

export interface VaultActionRecord {
  title: string;
  bucket: string;
  path: string;
}

export interface QuickAccessStatus {
  menu_bar_active: boolean;
  shortcut_active: boolean;
  shortcut_label: string;
  note: string;
}

export interface VaultAuthStatus {
  configured: boolean;
  unlocked: boolean;
  auto_lock_minutes: number;
  shield_ai_when_locked: boolean;
  locked_until_unix: number | null;
}

export interface VaultFsEntry {
  name: string;
  rel_path: string;
  kind: string;
  folder: string;
  size_bytes: number;
  updated_at: number;
  summary: string;
}

export interface VaultTreeNode {
  name: string;
  rel_path: string;
  description: string;
  file_count: number;
  files: VaultFsEntry[];
}

export interface VaultTrashItem {
  id: string;
  name: string;
  original_rel_path: string;
  original_folder: string;
  deleted_at: number;
  expires_at: number;
  size_bytes: number;
  summary: string;
}

export interface VaultActivityEntry {
  id: string;
  action: string;
  target_rel: string;
  detail: string;
  timestamp: number;
}

export interface VaultFolderStat {
  folder: string;
  label: string;
  file_count: number;
  size_bytes: number;
}

export interface VaultOverviewMeta {
  total_bytes: number;
  total_files: number;
  trash_bytes: number;
  trash_files: number;
  by_folder: VaultFolderStat[];
  recent_activity: VaultActivityEntry[];
}

export interface EmailAccountInput {
  id?: string;
  label: string;
  email: string;
  imap_host: string;
  imap_port: number;
  password: string;
  folder: string;
  max_messages: number;
}

export interface EmailAccountSummary {
  id: string;
  label: string;
  email: string;
  imap_host: string;
  imap_port: number;
  folder: string;
  max_messages: number;
  configured: boolean;
  password_hint: string;
  last_synced_at?: number | null;
}

export interface EmailSyncResponse {
  synced_count: number;
  skipped_blocked: number;
  sync: SyncResult;
  accounts: EmailAccountSummary[];
}

export interface PlaybookRule {
  id: string;
  avatar_id: string;
  rule_text: string;
  category: string;
  score: number;
  helpful_count: number;
  harmful_count: number;
  updated_at: number;
}

export interface AgentLearningState {
  avatar_id: string;
  rules: PlaybookRule[];
  exemplar_count: number;
  positive_feedback: number;
  negative_feedback: number;
}

export interface ConsolidationReport {
  merged_count: number;
  pruned_count: number;
  active_rules: number;
  exemplar_count: number;
}

export interface AgentGrowth {
  avatar_id: AvatarId;
  xp: number;
  level: number;
  level_title: string;
  tasks_completed: number;
  memories: LearnedMemory[];
}

export interface PersonaDoc {
  avatar_id: AvatarId;
  markdown: string;
}

export interface DetectedAppSource {
  app_kind: string;
  label: string;
  path: string;
}

export interface BenchmarkReport {
  chunks_per_sec: number;
  search_p50_ms: number;
  search_p95_ms: number;
  router_accuracy_pct: number;
  router_passed: number;
  router_total: number;
}

export interface DocumentSummary {
  id: number;
  source_kind: string;
  path_or_ref: string;
  title: string;
  updated_at: number;
  byte_len: number;
  chunk_count: number;
  category?: string;
}

export interface IndexStats {
  doc_count: number;
  chunk_count: number;
  watched_folders: string[];
  embedding_backend: string;
}

export interface ConversationSummary {
  id: string;
  title: string;
  mode: SlashMode;
  updated_at: number;
  summary?: string;
  message_count?: number;
  agent_id?: string | null;
}

export interface Citation {
  citation_id: string;
  doc_id: number;
  doc_title: string;
  path_or_ref: string;
  source_kind: string;
  heading: string;
  start_line: number;
  end_line: number;
  snippet: string;
  score: number;
  updated_at: number;
}

export interface ChatMessage {
  id: number;
  conversation_id: string;
  role: "user" | "assistant";
  content: string;
  citations: Citation[];
  created_at: number;
  agent_id?: string | null;
  route_reason?: string | null;
  collab_turns?: CollaborationTurn[];
  vault_actions?: VaultActionRecord[];
}

export interface ThemeTokens {
  id: string;
  name: string;
  appearance: "dark" | "light";
  colors: {
    bgCanvas: string;
    bgCard: string;
    bgCardMuted: string;
    bgRail: string;
    bgChrome: string;
    borderSubtle: string;
    textPrimary: string;
    textMuted: string;
    textOnRail: string;
    textOnAccent: string;
    accent: string;
    accentSoft: string;
    accentFeature: string;
    vaultAccent: string;
    warning: string;
  };
  radii: {
    card: number;
    pill: number;
  };
  spacing: {
    cardPad: number;
  };
}

export interface UserProfileContext {
  profession?: string;
  location?: string;
  timezone?: string;
  age?: string;
  interests?: string;
}

/** True on Windows/Linux desktops; false on macOS and JSDOM tests so macOS defaults stay intact. */
export function isNonMacDesktop(): boolean {
  if (typeof navigator === "undefined") return false;
  const plat = navigator.platform || "";
  return /Win|Linux/i.test(plat) && !/Mac/i.test(plat);
}

export type AppIconId =
  | "default"
  | "grid-saku"
  | "midnight-chat"
  | "lavender-saku"
  | "squad-prism"
  | "glossy-saku"
  | "pixel-terminal";

export interface UiPrefs {
  active_theme: string;
  custom_themes: ThemeTokens[];
  density: "spacious" | "compact";
  rail_expanded: boolean;
  mode_reactive_accent: boolean;
  reduced_motion: boolean;
  user_name: string;
  user_profile?: UserProfileContext;
  onboarding_completed: boolean;
  font_preset: FontPreset;
  default_avatar: AvatarId;
  app_icon?: AppIconId;
  avatar_customizations: Record<AvatarId, AvatarCustomization>;
  workspace_layout: WorkspaceLayout;
  menu_bar_enabled: boolean;
  quick_shortcut_enabled: boolean;
  autonomous_handoffs: boolean;
  allow_vault_writes: boolean;
}

export const DEFAULT_AVATAR_CUSTOMIZATIONS: Record<AvatarId, AvatarCustomization> = {
  saku: {
    characterId: "saku",
    bgColor: "#EDE9FE",
    shape: "squircle",
    expression: "happy",
    eyewear: "round",
    flair: true,
  },
  mika: {
    characterId: "mika",
    bgColor: "#E0F2FE",
    shape: "squircle",
    expression: "focused",
    eyewear: "square",
    flair: true,
  },
  ren: {
    characterId: "ren",
    bgColor: "#FEF3C7",
    shape: "circle",
    expression: "wink",
    eyewear: "round",
    flair: true,
  },
  nori: {
    characterId: "nori",
    bgColor: "#DCFCE7",
    shape: "squircle",
    expression: "focused",
    eyewear: "round",
    flair: true,
  },
  kumo: {
    characterId: "kumo",
    bgColor: "#F3F4F6",
    shape: "card",
    expression: "default",
    eyewear: "none",
    flair: false,
  },
};

export const DEFAULT_UI_PREFS: UiPrefs = {
  active_theme: "cupertino-daylight",
  custom_themes: [],
  density: "spacious",
  rail_expanded: true,
  mode_reactive_accent: true,
  reduced_motion: false,
  user_name: "",
  onboarding_completed: false,
  font_preset: "rounded",
  default_avatar: "saku",
  app_icon: "default",
  avatar_customizations: DEFAULT_AVATAR_CUSTOMIZATIONS,
  workspace_layout: "tabs",
  menu_bar_enabled: true,
  quick_shortcut_enabled: true,
  autonomous_handoffs: true,
  allow_vault_writes: true,
};

export type AppView = "home" | "workspace" | "vault" | "sources" | "settings";

export interface BootstrapState {
  conversations: ConversationSummary[];
  stats: IndexStats;
  documents: DocumentSummary[];
  behavior: BehaviorConfig;
  routing: RoutingConfig;
  ui_prefs: Partial<UiPrefs>;
  provider_auth: ProviderAuthStatus[];
  blocklist: string[];
  agent_growth?: AgentGrowth[];
  vault_path?: string;
}

export interface SyncResult {
  indexed: number;
  skipped: number;
  stats: IndexStats;
  documents: DocumentSummary[];
}

export interface StreamEventPayload {
  conversation_id: string;
  state:
    | "retrieving"
    | "searching_web"
    | "assigned"
    | "collab_start"
    | "collab"
    | "vault_action"
    | "verifying"
    | "generating"
    | "delta"
    | "done"
    | "error";
  delta?: string | null;
  citations?: Citation[] | null;
  error?: string | null;
  agent_id?: string | null;
  route_reason?: string | null;
  collab_turn?: CollaborationTurn | null;
  vault_action?: VaultActionRecord | null;
}

export function isPresetModified(behavior: BehaviorConfig): boolean {
  const preset = SLASH_MODE_PRESETS[behavior.mode];
  return (
    behavior.directness !== preset.directness ||
    behavior.proactivity !== preset.proactivity ||
    behavior.recency_bias !== preset.recency_bias ||
    behavior.rigor !== preset.rigor ||
    behavior.model_tier !== preset.model_tier
  );
}
