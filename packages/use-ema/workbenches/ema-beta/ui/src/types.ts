export type StudioStep = "use" | "kernel" | "world" | "budget" | "persona" | "create" | "train";
export type PersonaSubTab = "create" | "train";
export type IdentityMode = "edit" | "create";
export type ArchiveTab = "memory" | "loops" | "journal" | "memos";
export type SessionFilter = "all" | "playscript" | "training";
export type PersonaModelSource = "override" | "configured" | "recommended" | "fallback";
export type PersonaLightModelSource = "configured" | "auto_light" | "recommended" | "fallback";

export interface PersonaModelConfig {
  provider: string;
  modelId: string;
}

export interface PersonaEffectiveModel extends PersonaModelConfig {
  source: PersonaModelSource;
}

export interface PersonaEffectiveLightModel extends PersonaModelConfig {
  source: PersonaLightModelSource;
}

export interface ChatModelOption {
  provider: string;
  modelId: string;
  displayName?: string;
  configured?: boolean;
}

export interface PersonaCardItem {
  id: string;
  name?: string;
  displayName?: string;
  description?: string;
  packageName?: string;
  avatarUrl?: string;
  avatarDataUrl?: string;
  installed?: boolean;
  tags?: string[];
  [key: string]: unknown;
}

export interface PersonaListItem {
  id: string;
  name: string;
  displayName?: string;
  avatarUrl?: string;
  avatarDataUrl?: string;
  summary?: string;
  trained?: boolean;
  model?: PersonaModelConfig;
  lightModel?: PersonaModelConfig;
  [key: string]: unknown;
}

export interface TrainingSessionItem {
  sessionId: string;
  type?: string;
  label?: string;
  title?: string;
  summary?: string;
  createdAt?: string;
  status?: string;
  scoreSummary?: string;
}

export interface BenchCurvePoint {
  label?: string;
  score: number;
  isCheckpoint?: boolean;
}

export interface TrainingArtifactItem {
  file: string;
  label: string;
  highlightInCurve?: boolean;
  exists?: boolean;
}

export interface PersonaTrainingInfo {
  sessions?: TrainingSessionItem[];
  scores?: {
    overall?: {
      finalMeanScore?: number;
      initialMeanScore?: number;
    };
    benchCurve?: BenchCurvePoint[];
  };
  artifacts?: TrainingArtifactItem[];
}

export interface PersonaDetail extends PersonaListItem {
  identity?: Record<string, unknown>;
  profile?: {
    displayName?: string;
    name?: string;
    summary?: string;
    role?: string;
    protagonist?: string;
    speakingStyle?: string;
    [key: string]: unknown;
  };
  trainedSummary?: {
    syncedAgentExists?: boolean;
    [key: string]: unknown;
  };
  stats?: {
    chapterCount?: number;
    [key: string]: unknown;
  };
  skills?: unknown[];
  sessions?: TrainingSessionItem[];
  training?: PersonaTrainingInfo;
  artifacts?: TrainingArtifactItem[];
  memories?: Array<{ id?: string; title?: string; content?: string; at?: string; [key: string]: unknown }>;
  workspace?: {
    enabled?: boolean;
    path?: string;
    mode?: string;
    [key: string]: unknown;
  };
}

export interface ChatMessageItem {
  id?: string;
  role: "user" | "assistant" | "companion" | string;
  speaker?: string;
  text: string;
  os?: string;
  action?: string;
  at?: string;
  timestamp?: string;
  model?: string;
}

export interface ChatSessionState {
  messages: ChatMessageItem[];
  sessionId?: string | null;
  model?: ChatModelOption | null;
}

export interface ArchiveSceneEntry {
  sceneId: string;
  title?: string;
  summary?: string;
  timestamp?: string;
  scope?: string;
  setting?: string;
  chapter?: string;
  salience?: number;
  keyFacts?: string[];
  rolledUpIntoEpochId?: string | null;
  forgotten?: boolean;
  archived?: boolean;
  [key: string]: unknown;
}

export interface ArchiveL1EpochEntry {
  epochId?: string;
  title?: string;
  timeSpan?: string;
  summary?: string;
  [key: string]: unknown;
}

export interface ArchiveOpenLoopItem {
  id: string;
  scope?: string;
  channelId?: string;
  status?: string;
  title?: string;
  summary?: string;
  dueAtMs?: number | null;
  createdAtMs?: number | null;
  updatedAtMs?: number | null;
  [key: string]: unknown;
}

export interface ArchiveJournalItem {
  id?: string;
  title?: string;
  kind?: string;
  note?: string;
  summary?: string;
  content?: string;
  mood?: string;
  activityId?: string;
  createdAt?: string;
  createdAtMs?: number | null;
  scope?: string;
  [key: string]: unknown;
}

export interface ArchiveMemoItem {
  id?: string;
  title?: string;
  content?: string;
  kind?: string;
  status?: string;
  priority?: string;
  scope?: string;
  category?: string;
  dueAtMs?: number | null;
  createdAtMs?: number | null;
  updatedAtMs?: number | null;
  [key: string]: unknown;
}

export interface ArchivePayload {
  ok?: boolean;
  personaId?: string;
  memory?: {
    state?: string;
    scenes?: ArchiveSceneEntry[];
    l1Epochs?: ArchiveL1EpochEntry[];
    indexBytes?: number;
    maxIndexBytes?: number;
    targetIndexBytes?: number;
    overBudget?: boolean;
    coldArchiveCount?: number;
    [key: string]: unknown;
  };
  activities?: {
    state?: string;
    openLoops?: ArchiveOpenLoopItem[];
    dreamJournal?: ArchiveJournalItem[];
    status?: Record<string, unknown>;
    [key: string]: unknown;
  };
  personalMemos?: {
    state?: string;
    items?: ArchiveMemoItem[];
    count?: number;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface BudgetBreakdownItem {
  category: string;
  count: number;
  costUsd: number;
}

export interface BudgetApprovalItem {
  id: string;
  title?: string;
  itemId?: string;
  modality?: string;
  estimatedUsd?: number;
  reason?: string;
}

export interface BudgetLedgerEntry {
  track: string;
  category: string;
  summary?: string;
  createdAtMs?: number;
  model?: string;
  audioSeconds?: number;
  frameCount?: number;
  costUsd?: number;
}

export interface BudgetSummaryData {
  essential: {
    todayUsd: number;
    monthUsd: number;
    dailyWarnUsd: number;
    monthlyWarnUsd: number;
    todayPercent: number;
    monthPercent: number;
    dailyWarnTriggered?: boolean;
    monthlyWarnTriggered?: boolean;
    todayBreakdown?: BudgetBreakdownItem[];
  };
  leisure: {
    todayUsd: number;
    monthUsd: number;
    dailyCapUsd: number;
    monthlyCapUsd: number;
    dailyRemainingUsd: number;
    dailyPercent: number;
    monthPercent: number;
    dailyCapped?: boolean;
    monthlyCapped?: boolean;
    watchFramesToday: number;
    maxWatchFramesPerDay: number;
    listenClipsToday: number;
    maxListenClipsPerDay: number;
    listenSecondsToday: number;
    todayBreakdown?: BudgetBreakdownItem[];
  };
  imageGen?: {
    enabled: boolean;
    todayUsd: number;
    monthUsd: number;
    countToday: number;
    maxPerDay: number;
    dailyCapUsd: number;
    monthlyCapUsd: number;
    dailyRemainingUsd: number;
    monthlyRemainingUsd: number;
    dailyPercent: number;
    monthPercent: number;
    dailyCapped?: boolean;
    monthlyCapped?: boolean;
    countCapped?: boolean;
    unitCostUsd?: number;
    todayBreakdown?: BudgetBreakdownItem[];
  };
  policy: {
    mode: string;
    leisureDailyCapUsd: number;
    leisureMonthlyCapUsd: number;
    essentialDailyWarnUsd: number;
    essentialMonthlyWarnUsd: number;
    maxWatchFramesPerDay: number;
    maxListenClipsPerDay: number;
    maxListenClipSeconds: number;
    confirmThresholdUsd: number;
    audioProvider: string;
    audioModel: string;
    visionProvider: string;
    visionModel: string;
    imageGenEnabled?: boolean;
    imageGenDailyCapUsd?: number;
    imageGenMonthlyCapUsd?: number;
    maxImageGenPerDay?: number;
    imageGenUnitCostUsd?: number;
    imageGenProvider?: string;
    imageGenModel?: string;
  };
  estimatedUnitCosts?: {
    watchFramesUsd?: number;
    listenClip45sUsd?: number;
    listenFull240sUsd?: number;
  };
  cacheCount?: number;
  pendingApprovals?: BudgetApprovalItem[];
  recentEntries?: BudgetLedgerEntry[];
}

export interface BudgetSummaryPayload {
  ok?: boolean;
  personaId?: string;
  summary?: BudgetSummaryData;
  recommendedSenseModels?: Record<string, unknown>;
  message?: string;
  error?: string;
}

export interface WorldCatalogEntry {
  key: string;
  name: string;
  desc: string;
  hasTest: boolean;
}

export interface WorldSummaryStatus {
  active: boolean;
  isError?: boolean;
  statusText: string;
  summary: string;
}

export interface WorldAlertItem {
  code?: string;
  severity?: string;
  message?: string;
  title?: string;
  hint?: string;
  action?: string;
}

export interface BilibiliAuthState {
  authenticated?: boolean;
  uname?: string;
  uid?: string;
  userDataDir?: string;
  message?: string;
  qr?: {
    active?: boolean;
    state?: string;
    qrDataUrl?: string | null;
    message?: string;
  } | null;
}

export interface WorldState {
  installed: string[];
  connectors: Record<string, Record<string, unknown>>;
  bindings: Record<string, string>;
  personas: PersonaListItem[];
  live: Record<string, Record<string, unknown> | null>;
  expandedKey: string | null;
  inlineErrorByKey: Record<string, string>;
  draftByKey: Record<string, Record<string, unknown>>;
  savingKey: string | null;
  pollTimer: ReturnType<typeof setTimeout> | null;
  biliAuth: BilibiliAuthState | null;
  biliAuthBusy: boolean;
  biliBrowseBusy: boolean;
  biliQrPollTimer: ReturnType<typeof setTimeout> | null;
}

export interface CropperState {
  img: HTMLImageElement | null;
  zoom: number;
  offsetX: number;
  offsetY: number;
  rotation: number;
  flipX: boolean;
  dragging: boolean;
  startX: number;
  startY: number;
  cropBoxSize: number;
  stageSize: number;
}

export interface AppState {
  step: StudioStep;
  personaSubTab: PersonaSubTab;
  identityMode: IdentityMode;
  createTemplate: string;
  personas: PersonaListItem[];
  personasLoaded: boolean;
  personaCards: PersonaCardItem[];
  currentId: string;
  persona: PersonaDetail | null;
  sessionFilter: SessionFilter;
  selectedEpochs: number;
  chat: ChatSessionState | null;
  chatSending: boolean;
  models: ChatModelOption[];
  loadingPersonaId: string | null;
  personaRequestSeq: number;
  personaAbortController: AbortController | null;
  chatRequestSeq: number;
  chatAbortController: AbortController | null;
  personaModelRequestSeq: number;
  personaModelAbortController: AbortController | null;
  recommendedModel: ChatModelOption | null;
  recommendedLight: ChatModelOption | null;
  selectedModel: ChatModelOption | null;
  selectedLightModel: PersonaModelConfig | null;
  personaModelSource: PersonaModelSource | null;
  personaLightModelSource: PersonaLightModelSource | null;
  savingModelPersonaIds: Set<string>;
  createModel: ChatModelOption | null;
  createModelPreset: boolean;
  showOsByDefault: boolean;
  expandedOsIds: Set<string>;
  pendingCreateAvatarDataUrl: string | null;
  archive: ArchivePayload | null;
  archivePersonaId: string;
  archiveTab: ArchiveTab;
  archiveRequestSeq: number;
  archiveAbortController: AbortController | null;
  editingSceneId: string | null;
  budget: BudgetSummaryPayload | null;
  budgetMode: string;
  activitySummary: Record<string, unknown> | null;
}
