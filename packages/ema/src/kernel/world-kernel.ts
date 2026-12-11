import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { getLocalTimeParts } from "../activities/quiet-policy.js";

export type EpistemicStatus = "observed" | "reported" | "unknown";
export type ActorPosture = "idle" | "reading" | "resting" | "walking" | "organizing" | "sleeping";
export type GoalStatus = "active" | "paused" | "achieved" | "abandoned";
export type ProposalStatus = "pending" | "accepted" | "rejected" | "rescheduled";
export type ActivityStatus = "planned" | "completed" | "partial" | "cancelled" | "needs_attention";
export type GuardAttemptStatus = "leased" | "completed" | "failed" | "delivery_unknown";

export interface KernelInvalidationHint {
  personaId: string;
  revision: number;
  factToken: string;
  reason: string;
}

export const KILL_SWITCH_KEYS = [
  "autonomous_cycle",
  "proactive_outbound",
  "proactive_candidate",
  "bilibili_sense",
  "bilibili_write",
  "qq_proactive",
  "qq_group_observer",
  "world_evolution",
  "dreaming",
  "sse",
] as const;

export type KillSwitchKey = (typeof KILL_SWITCH_KEYS)[number];

export type TaskBudgetType =
  | "subjective_review"
  | "proactive_candidate"
  | "autonomous_life"
  | "recovery";

export interface TaskBudgetCaps {
  textAttempts: number;
  embeddingAttempts: number;
  inputTokens: number;
  outputTokens: number;
  retrievalTokens: number;
  contextItems: number;
}

export const TASK_BUDGET_CAPS: Record<TaskBudgetType, TaskBudgetCaps> = {
  subjective_review: {
    textAttempts: 2,
    embeddingAttempts: 2,
    inputTokens: 64000,
    outputTokens: 8000,
    retrievalTokens: 16000,
    contextItems: 64,
  },
  proactive_candidate: {
    textAttempts: 2,
    embeddingAttempts: 0,
    inputTokens: 32000,
    outputTokens: 4000,
    retrievalTokens: 8000,
    contextItems: 48,
  },
  autonomous_life: {
    textAttempts: 6,
    embeddingAttempts: 4,
    inputTokens: 64000,
    outputTokens: 8000,
    retrievalTokens: 16000,
    contextItems: 192,
  },
  recovery: {
    textAttempts: 0,
    embeddingAttempts: 0,
    inputTokens: 0,
    outputTokens: 0,
    retrievalTokens: 0,
    contextItems: 0,
  },
};

export interface TaskBudgetDelta {
  textAttempts?: number;
  embeddingAttempts?: number;
  inputTokens?: number;
  outputTokens?: number;
  retrievalTokens?: number;
  contextItems?: number;
  costUsd?: number;
}

export interface TaskBudgetLedgerEntry {
  naturalKey: string;
  taskType: TaskBudgetType;
  personaId: string;
  textAttempts: number;
  embeddingAttempts: number;
  inputTokens: number;
  outputTokens: number;
  retrievalTokens: number;
  contextItems: number;
  costUsd: number;
  exhausted: boolean;
  updatedAt: number;
}

export interface DailyBudgetTotalEntry {
  dayDate: string;
  scopeKey: string;
  textAttempts: number;
  embeddingAttempts: number;
  inputTokens: number;
  outputTokens: number;
  retrievalTokens: number;
  contextItems: number;
  costUsd: number;
  updatedAt: number;
}

export interface ConsumeTaskBudgetInput {
  naturalKey: string;
  taskType: TaskBudgetType;
  personaId: string;
  delta: TaskBudgetDelta;
  dayDate?: string;
  activeActorsCount?: number;
}

export interface ConsumeTaskBudgetResult {
  allowed: boolean;
  reasonCode: string;
  ledger?: TaskBudgetLedgerEntry;
  actorDaily?: DailyBudgetTotalEntry;
  worldDaily?: DailyBudgetTotalEntry;
}

export type BilibiliEvidenceTier = "title_only" | "metadata_only" | "frames" | "audio_clip";

export interface RecordBilibiliObservationInput {
  personaId: string;
  bvid: string;
  title: string;
  author: string;
  evidenceTier: BilibiliEvidenceTier;
  summary: string;
  idempotencyKey: string;
  expectedFactToken?: string;
}

export const PROACTIVE_CATEGORIES = [
  "commitment_followup",
  "life_share",
  "thought_share",
  "user_checkin",
  "social_chat",
] as const;

export type ProactiveCategory = (typeof PROACTIVE_CATEGORIES)[number];

export interface ProactivePreference {
  personaId: string;
  category: ProactiveCategory;
  enabled: boolean;
  pausedUntilMs: number | null;
  consecutiveUnanswered: number;
  pauseReason: string | null;
  updatedAt: number;
}

export type ProactiveReplyOutcome =
  | "sent"
  | "user_replied"
  | "unanswered"
  | "natural_unsubscribe";

export interface ProactiveCandidateRecord {
  candidateId: string;
  personaId: string;
  category: ProactiveCategory;
  dayDate: string;
  sourceType: "proposal" | "goal" | "committed_event";
  sourceId: string;
  sourceDigest: string;
  businessNaturalKey: string;
  title: string;
  reason: string;
  status: "admitted" | "suppressed" | "shadow" | "deduplicated";
  createdAt: number;
}

export interface NotificationDecisionRecord {
  decisionId: string;
  candidateId: string;
  personaId: string;
  category: ProactiveCategory;
  channelId: string;
  businessNaturalKey: string;
  decision: "admit" | "suppress" | "shadow" | "deduplicate";
  reasonCode: string;
  requiresModelCall: boolean;
  shadowOnly: boolean;
  createdAt: number;
}

export interface EvaluateProactiveCandidatesOptions {
  nowMs?: number;
  shadowOnly?: boolean;
  channelId?: string;
  isQuietHours?: boolean;
  categoryOrder?: ProactiveCategory[];
}

export interface EvaluateProactiveCandidatesResult {
  candidates: ProactiveCandidateRecord[];
  decisions: NotificationDecisionRecord[];
  admittedCandidate: ProactiveCandidateRecord | null;
  modelCallsRequired: number;
}

export interface ProactiveAuditSnapshot {
  preferences: ProactivePreference[];
  candidates: ProactiveCandidateRecord[];
  decisions: NotificationDecisionRecord[];
}

export interface MultiParticipantJointActivityInput {
  participantPersonaIds: string[];
  actionId: string;
  locationId?: string;
  idempotencyKey?: string;
  w8Approved?: boolean;
  providerCall?: () => unknown;
}

export interface MultiParticipantJointActivityResult {
  accepted: boolean;
  reasonCode: string;
  authorityDelta: 0;
  providerCalls: number;
}


export interface WorldPlace {
  placeId: string;
  name: string;
  kind: string;
  description: string;
  isPrivate: boolean;
  connections: string[];
}

export interface DailyPlanItem {
  itemId: string;
  scheduledMinute: number;
  timeLabel: string;
  placeId: string;
  actionId: string;
  note: string;
  status: "pending" | "completed" | "rejected";
  rejectReason?: string;
  executedAt?: number;
  receiptFactToken?: string;
}

export interface DailyPlanRecord {
  planId: string;
  personaId: string;
  dayDate: string;
  items: DailyPlanItem[];
  model?: string;
  source: "llm" | "fallback";
  createdAt: number;
  updatedAt: number;
}

export interface CustomWorldAction {
  actionId: string;
  title: string;
  posture: ActorPosture;
  allowedLocations?: string[];
  animId?: string;
  createdAt: number;
}

export interface WorldObject {
  objectId: string;
  placeId: string;
  name: string;
  description: string;
  stateText: string;
  interactionCount: number;
  lastInteractedBy?: string;
  lastInteractedAt?: number;
}

export interface ActorPresence {
  personaId: string;
  currentLocationId: string;
  posture: ActorPosture;
  factToken: string;
  authorityEpoch: number;
  runtimeGeneration: number;
  enabled: boolean;
  updatedAt: number;
}

export interface AllowedTransition {
  actionId: string;
  kind: "move" | "activity" | "interact" | "evolve" | "rest" | "no_action";
  label: string;
  targetLocationId?: string;
  targetObjectId?: string;
}

export interface DecisionOpportunity {
  opportunityId: string;
  personaId: string;
  factToken: string;
  authorityEpoch: number;
  runtimeGeneration: number;
  enabled: boolean;
  currentLocation: WorldPlace;
  posture: ActorPosture;
  allowedTransitions: AllowedTransition[];
  activeGoals: KernelGoal[];
  pendingProposals: KernelProposal[];
  createdAt: number;
}

export interface KernelGoal {
  goalId: string;
  personaId: string;
  title: string;
  category: string;
  status: GoalStatus;
  progressCount: number;
  targetCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface KernelProposal {
  proposalId: string;
  personaId: string;
  title: string;
  suggestedActionId: string;
  targetLocationId?: string;
  reason: string;
  status: ProposalStatus;
  rescheduledNote?: string;
  createdAt: number;
  updatedAt: number;
}

export interface KernelActivity {
  activityId: string;
  personaId: string;
  actionId: string;
  title: string;
  locationId: string;
  status: ActivityStatus;
  attemptCount: number;
  lastError?: string;
  goalId?: string;
  proposalId?: string;
  factToken: string;
  createdAt: number;
  updatedAt: number;
}

export interface KernelCommittedEvent {
  eventId: string;
  personaId: string;
  kind: string;
  summary: string;
  locationId: string;
  factToken: string;
  authorityEpoch: number;
  activityId?: string;
  goalId?: string;
  occurredAt: number;
}

export interface KernelSharedEpisode {
  episodeId: string;
  naturalKey: string;
  personaId: string;
  dayDate: string;
  title: string;
  summary: string;
  surfaces: string[];
  factToken: string;
  createdAt: number;
  updatedAt: number;
}

export interface KernelKnowledgeEntry {
  personaId: string;
  topicKey: string;
  statement: string;
  epistemicStatus: EpistemicStatus;
  evidenceId?: string;
  updatedAt: number;
}

export interface SubmitIntentInput {
  personaId: string;
  opportunityId?: string;
  actionId: string;
  targetLocationId?: string;
  targetObjectId?: string;
  goalId?: string;
  proposalId?: string;
  idempotencyKey: string;
  expectedFactToken: string;
  expectedGeneration?: number;
  note?: string;
  /** Untrusted model hints that MUST be ignored by the deterministic reducer. */
  forgedOutcome?: unknown;
  forgedRetryAt?: unknown;
}

export interface CommitReceipt {
  receiptId: string;
  personaId: string;
  idempotencyKey: string;
  actionId: string;
  accepted: boolean;
  replayed: boolean;
  reasonCode: string;
  authorityDelta: 0 | 1;
  factToken: string;
  authorityEpoch: number;
  runtimeGeneration: number;
  forgedAttemptIgnored: boolean;
  activity?: KernelActivity;
  event?: KernelCommittedEvent;
  episode?: KernelSharedEpisode;
  updatedObject?: WorldObject;
  updatedPlace?: WorldPlace;
  knowledge?: KernelKnowledgeEntry;
  createdAt: number;
}

export interface ExecutionLeaseResult {
  admitted: boolean;
  reasonCode: string;
  tokenId?: string;
  attemptNumber: number;
  maximumAttempts: number;
  status?: GuardAttemptStatus;
}

export interface KernelSnapshot {
  places: WorldPlace[];
  presence: ActorPresence;
  opportunity: DecisionOpportunity;
  objects: WorldObject[];
  allPublicObjects: WorldObject[];
  goals: KernelGoal[];
  proposals: KernelProposal[];
  recentActivities: KernelActivity[];
  recentEvents: KernelCommittedEvent[];
  episodes: KernelSharedEpisode[];
  knowledge: KernelKnowledgeEntry[];
  guardSummary: {
    totalRecords: number;
    completed: number;
    deliveryUnknown: number;
    leased: number;
    needsAttentionActivities: number;
  };
}

const DEFAULT_PLACES: WorldPlace[] = [
  {
    placeId: "home-living-room",
    name: "客厅",
    kind: "home",
    description: "日常共同生活的客厅，光线柔和，书桌和沙发都在视野内。",
    isPrivate: false,
    connections: ["study-desk", "kitchen", "balcony", "lighthouse-square"],
  },
  {
    placeId: "study-desk",
    name: "书房与书桌",
    kind: "room",
    description: "摆着台灯、笔记本和未读完的短篇书。",
    isPrivate: false,
    connections: ["home-living-room"],
  },
  {
    placeId: "kitchen",
    name: "厨房与餐台",
    kind: "room",
    description: "可以泡茶或准备简单点心的小厨房。",
    isPrivate: false,
    connections: ["home-living-room"],
  },
  {
    placeId: "balcony",
    name: "阳台",
    kind: "outdoor_home",
    description: "通风安静的阳台，能看到街区灯光和天气变化。",
    isPrivate: false,
    connections: ["home-living-room"],
  },
  {
    placeId: "lighthouse-square",
    name: "不打烊的灯塔广场",
    kind: "square",
    description: "街区中心的开放广场，可以散步和观察天气。",
    isPrivate: false,
    connections: ["home-living-room", "bookshop"],
  },
  {
    placeId: "bookshop",
    name: "街角书店",
    kind: "shop",
    description: "安静的独立书店，适合挑选下一本想读的书。",
    isPrivate: false,
    connections: ["lighthouse-square"],
  },
  {
    placeId: "private-storage",
    name: "未授权私密储藏室",
    kind: "private",
    description: "受权限隔离的私密空间，不可由模型随意到达或枚举。",
    isPrivate: true,
    connections: ["home-living-room"],
  },
];

interface DefaultObjectSeed {
  objectId: string;
  placeId: string;
  name: string;
  description: string;
  stateText: string;
}

const DEFAULT_OBJECTS: DefaultObjectSeed[] = [
  {
    objectId: "obj:window-plant",
    placeId: "home-living-room",
    name: "窗台绿植",
    description: "摆在客厅窗台的一盆常绿小盆栽，阳光照过来时叶片很精神。",
    stateText: "叶片舒展，泥土微微湿润",
  },
  {
    objectId: "obj:floor-lamp",
    placeId: "home-living-room",
    name: "暖黄落地灯",
    description: "沙发旁的米白色布艺灯罩落地灯。",
    stateText: "灯开关合着，静静立在沙发一侧",
  },
  {
    objectId: "obj:piano",
    placeId: "home-living-room",
    name: "旧钢琴",
    description: "客厅角落里陪伴多年的立式旧钢琴，琴盖擦得很干净。",
    stateText: "琴盖合着，谱架上放着翻旧的乐谱",
  },
  {
    objectId: "obj:desk-lamp",
    placeId: "study-desk",
    name: "台灯",
    description: "书桌左上角的金属折叠台灯。",
    stateText: "灯头朝向桌面，处于待用状态",
  },
  {
    objectId: "obj:short-story-book",
    placeId: "study-desk",
    name: "短篇集",
    description: "摊在书桌上的日常短篇小说集。",
    stateText: "夹着一枚纸质书签，停在第三章",
  },
  {
    objectId: "obj:journal-book",
    placeId: "study-desk",
    name: "牛皮纸手账本",
    description: "用来记录每日零碎念头与发现的厚实手账本。",
    stateText: "摊开在空白新页旁，钢笔压在折痕上",
  },
  {
    objectId: "obj:tea-set",
    placeId: "kitchen",
    name: "陶瓷茶具",
    description: "一套素雅的米色陶瓷茶壶与两个小茶杯。",
    stateText: "洗净晾干，整齐摆在木质茶盘上",
  },
  {
    objectId: "obj:dessert-plate",
    placeId: "kitchen",
    name: "点心盘",
    description: "餐台中央的小白瓷盘，常用来放小饼干或水果。",
    stateText: "盘面干净，放在餐台一角",
  },
  {
    objectId: "obj:rattan-chair",
    placeId: "balcony",
    name: "藤椅",
    description: "阳台角落一把编织细密的休闲藤椅。",
    stateText: "椅垫蓬松，面向街区灯光的方向",
  },
  {
    objectId: "obj:wind-chime",
    placeId: "balcony",
    name: "玻璃风铃",
    description: "挂在阳台屋檐下的透明玻璃风铃。",
    stateText: "随微风轻轻晃动，偶尔发出清脆声响",
  },
  {
    objectId: "obj:lighthouse-vane",
    placeId: "lighthouse-square",
    name: "夜光风向标",
    description: "灯塔广场边缘带有淡青夜光涂层的铁艺风向标。",
    stateText: "指针平稳地朝向东南方",
  },
  {
    objectId: "obj:square-bench",
    placeId: "lighthouse-square",
    name: "广场长椅",
    description: "面对广场中央灯塔的木质长椅。",
    stateText: "木面干净，上面落着几片树叶",
  },
  {
    objectId: "obj:new-books-shelf",
    placeId: "bookshop",
    name: "新书展示台",
    description: "书店入口处陈列近期推荐书目的木质展示台。",
    stateText: "新书按主题码放得整整齐齐",
  },
  {
    objectId: "obj:bookstore-board",
    placeId: "bookshop",
    name: "店长留言板",
    description: "贴着手写书评与近期读书会预告的小黑板。",
    stateText: "写着本周推荐的几句手写随笔",
  },
  {
    objectId: "obj:private-box",
    placeId: "private-storage",
    name: "私密收纳盒",
    description: "受权限隔离的私密收纳盒，禁止对外暴露或交互。",
    stateText: "上锁封存中",
  },
];

const ACTIVITY_META: Record<
  string,
  { title: string; posture: ActorPosture; allowedLocations?: string[] }
> = {
  "action:read_book": {
    title: "阅读短篇书籍",
    posture: "reading",
    allowedLocations: ["home-living-room", "study-desk", "bookshop", "balcony"],
  },
  "action:journal": {
    title: "整理今日随笔与思考",
    posture: "reading",
    allowedLocations: ["home-living-room", "study-desk"],
  },
  "action:tidy_room": {
    title: "整理客厅与桌面",
    posture: "organizing",
    allowedLocations: ["home-living-room", "study-desk", "kitchen"],
  },
  "action:brew_tea": {
    title: "泡一杯热茶休息片刻",
    posture: "resting",
    allowedLocations: ["kitchen", "home-living-room", "balcony"],
  },
  "action:stroll_square": {
    title: "在广场散步观察周边",
    posture: "walking",
    allowedLocations: ["lighthouse-square", "balcony"],
  },
  "action:sleep": {
    title: "回卧室上床安心入睡",
    posture: "sleeping",
    allowedLocations: ["study-desk"],
  },
  "action:wake_up": {
    title: "清晨醒来整理精神",
    posture: "idle",
    allowedLocations: ["study-desk", "home-living-room"],
  },
};

function stableDigest(value: unknown): string {
  const canonical = (v: unknown): string => {
    if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
    if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
    return `{${Object.entries(v as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, item]) => `${JSON.stringify(k)}:${canonical(item)}`)
      .join(",")}}`;
  };
  return crypto.createHash("sha256").update(canonical(value)).digest("hex");
}

function newToken(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
}

function dayString(ms: number, timeZone = "Asia/Shanghai"): string {
  return getLocalTimeParts(ms, timeZone).localTimeText.slice(0, 10);
}

function sanitizeBoundedNote(raw: string | undefined, maxLen = 120): string {
  if (typeof raw !== "string") return "";
  const normalized = raw
    .replace(/[\r\n\t\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!normalized) return "";
  return normalized.slice(0, maxLen).trim();
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export class EmaBetaWorldKernelStore {
  private readonly db: DatabaseSync;
  private readonly invalidationListeners = new Set<(hint: KernelInvalidationHint) => void>();
  private txDepth = 0;
  private pendingHints: KernelInvalidationHint[] = [];

  constructor(readonly dbPath: string) {
    if (dbPath !== ":memory:") {
      fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    if (dbPath !== ":memory:") {
      this.db.exec("PRAGMA journal_mode = WAL;");
    }
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.initSchema();
    this.seedKernelMeta();
    this.seedDefaultKillSwitches();
    for (const ddl of [
      "ALTER TABLE proactive_preferences ADD COLUMN awaiting_reply INTEGER NOT NULL DEFAULT 0",
      "ALTER TABLE proactive_preferences ADD COLUMN last_sent_at_ms INTEGER",
    ]) {
      try { this.db.exec(ddl); } catch {}
    }
    this.seedDefaultPlaces();
    this.seedDefaultObjects();
  }

  close(): void {
    this.db.close();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS world_places (
        place_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        description TEXT NOT NULL,
        is_private INTEGER NOT NULL DEFAULT 0,
        connections_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS world_objects (
        object_id TEXT PRIMARY KEY,
        place_id TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        state_text TEXT NOT NULL,
        interaction_count INTEGER NOT NULL DEFAULT 0,
        last_interacted_by TEXT,
        last_interacted_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS actor_presence (
        persona_id TEXT PRIMARY KEY,
        current_location_id TEXT NOT NULL,
        posture TEXT NOT NULL,
        fact_token TEXT NOT NULL,
        authority_epoch INTEGER NOT NULL DEFAULT 1,
        runtime_generation INTEGER NOT NULL DEFAULT 1,
        enabled INTEGER NOT NULL DEFAULT 1,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS actor_knowledge (
        persona_id TEXT NOT NULL,
        topic_key TEXT NOT NULL,
        statement TEXT NOT NULL,
        epistemic_status TEXT NOT NULL,
        evidence_id TEXT,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (persona_id, topic_key)
      );

      CREATE TABLE IF NOT EXISTS s3_goals (
        goal_id TEXT PRIMARY KEY,
        persona_id TEXT NOT NULL,
        title TEXT NOT NULL,
        category TEXT NOT NULL,
        status TEXT NOT NULL,
        progress_count INTEGER NOT NULL DEFAULT 0,
        target_count INTEGER NOT NULL DEFAULT 3,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS s3_proposals (
        proposal_id TEXT PRIMARY KEY,
        persona_id TEXT NOT NULL,
        title TEXT NOT NULL,
        suggested_action_id TEXT NOT NULL,
        target_location_id TEXT,
        reason TEXT NOT NULL,
        status TEXT NOT NULL,
        rescheduled_note TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS life_activities (
        activity_id TEXT PRIMARY KEY,
        persona_id TEXT NOT NULL,
        action_id TEXT NOT NULL,
        title TEXT NOT NULL,
        location_id TEXT NOT NULL,
        status TEXT NOT NULL,
        attempt_count INTEGER NOT NULL DEFAULT 1,
        last_error TEXT,
        goal_id TEXT,
        proposal_id TEXT,
        fact_token TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS committed_events (
        event_id TEXT PRIMARY KEY,
        persona_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        summary TEXT NOT NULL,
        location_id TEXT NOT NULL,
        fact_token TEXT NOT NULL,
        authority_epoch INTEGER NOT NULL,
        activity_id TEXT,
        goal_id TEXT,
        occurred_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS shared_episodes (
        episode_id TEXT PRIMARY KEY,
        natural_key TEXT NOT NULL UNIQUE,
        persona_id TEXT NOT NULL,
        day_date TEXT NOT NULL,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        surfaces_json TEXT NOT NULL,
        fact_token TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS commit_receipts (
        receipt_id TEXT PRIMARY KEY,
        persona_id TEXT NOT NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        payload_digest TEXT NOT NULL,
        receipt_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS execution_guard (
        token_id TEXT PRIMARY KEY,
        natural_key TEXT NOT NULL,
        attempt_number INTEGER NOT NULL,
        maximum_attempts INTEGER NOT NULL,
        status TEXT NOT NULL,
        lease_expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        settled_at INTEGER,
        UNIQUE (natural_key, attempt_number)
      );

      CREATE TABLE IF NOT EXISTS kernel_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS daily_plans (
        plan_id TEXT PRIMARY KEY,
        persona_id TEXT NOT NULL,
        day_date TEXT NOT NULL,
        items_json TEXT NOT NULL,
        model TEXT,
        source TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE (persona_id, day_date)
      );

      CREATE TABLE IF NOT EXISTS custom_world_actions (
        action_id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        posture TEXT NOT NULL,
        allowed_locations_json TEXT,
        anim_id TEXT,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS kill_switches (
        switch_key TEXT PRIMARY KEY,
        disabled INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS task_budget_ledger (
        natural_key TEXT PRIMARY KEY,
        task_type TEXT NOT NULL,
        persona_id TEXT NOT NULL,
        text_attempts INTEGER NOT NULL DEFAULT 0,
        embedding_attempts INTEGER NOT NULL DEFAULT 0,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        retrieval_tokens INTEGER NOT NULL DEFAULT 0,
        context_items INTEGER NOT NULL DEFAULT 0,
        cost_usd REAL NOT NULL DEFAULT 0,
        exhausted INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS daily_budget_totals (
        day_date TEXT NOT NULL,
        scope_key TEXT NOT NULL,
        text_attempts INTEGER NOT NULL DEFAULT 0,
        embedding_attempts INTEGER NOT NULL DEFAULT 0,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        retrieval_tokens INTEGER NOT NULL DEFAULT 0,
        context_items INTEGER NOT NULL DEFAULT 0,
        cost_usd REAL NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (day_date, scope_key)
      );

      CREATE TABLE IF NOT EXISTS proactive_preferences (
        persona_id TEXT NOT NULL,
        category TEXT NOT NULL,
        enabled INTEGER NOT NULL,
        paused_until_ms INTEGER,
        consecutive_unanswered INTEGER NOT NULL DEFAULT 0,
        pause_reason TEXT,
        awaiting_reply INTEGER NOT NULL DEFAULT 0,
        last_sent_at_ms INTEGER,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (persona_id, category)
      );

      CREATE TABLE IF NOT EXISTS proactive_candidates (
        candidate_id TEXT PRIMARY KEY,
        persona_id TEXT NOT NULL,
        category TEXT NOT NULL,
        day_date TEXT NOT NULL,
        source_type TEXT NOT NULL,
        source_id TEXT NOT NULL,
        source_digest TEXT NOT NULL,
        business_natural_key TEXT NOT NULL,
        title TEXT NOT NULL,
        reason TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS notification_decisions (
        decision_id TEXT PRIMARY KEY,
        candidate_id TEXT NOT NULL,
        persona_id TEXT NOT NULL,
        category TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        business_natural_key TEXT NOT NULL UNIQUE,
        decision TEXT NOT NULL,
        reason_code TEXT NOT NULL,
        requires_model_call INTEGER NOT NULL DEFAULT 0,
        shadow_only INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );
    `);
  }

  private seedDefaultPlaces(): void {
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO world_places (place_id, name, kind, description, is_private, connections_json)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    for (const p of DEFAULT_PLACES) {
      stmt.run(
        p.placeId,
        p.name,
        p.kind,
        p.description,
        p.isPrivate ? 1 : 0,
        JSON.stringify(p.connections),
      );
    }
  }

  private seedDefaultObjects(): void {
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO world_objects (object_id, place_id, name, description, state_text, interaction_count, last_interacted_by, last_interacted_at)
      VALUES (?, ?, ?, ?, ?, 0, NULL, NULL)
    `);
    for (const o of DEFAULT_OBJECTS) {
      stmt.run(o.objectId, o.placeId, o.name, o.description, o.stateText);
    }
  }

  private seedKernelMeta(): void {
    this.db
      .prepare(`INSERT OR IGNORE INTO kernel_meta (key, value) VALUES ('revision', '0')`)
      .run();
  }

  private seedDefaultKillSwitches(): void {
    const now = Date.now();
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO kill_switches (switch_key, disabled, updated_at)
      VALUES (?, ?, ?)
    `);
    for (const key of KILL_SWITCH_KEYS) {
      const defaultDisabled = key === "bilibili_write" || key === "qq_group_observer" ? 1 : 0;
      stmt.run(key, defaultDisabled, now);
    }
  }

  private runInTx<T>(fn: () => T): T {
    const isOuter = this.txDepth === 0;
    if (isOuter) {
      this.db.exec("BEGIN IMMEDIATE;");
    }
    this.txDepth += 1;
    try {
      const result = fn();
      this.txDepth -= 1;
      if (isOuter) {
        this.db.exec("COMMIT;");
        const hints = this.pendingHints.splice(0);
        for (const hint of hints) {
          this.notifyInvalidationListeners(hint);
        }
      }
      return result;
    } catch (err) {
      this.txDepth -= 1;
      if (isOuter) {
        this.pendingHints.length = 0;
        try {
          this.db.exec("ROLLBACK;");
        } catch {
          // ignore rollback error
        }
      }
      throw err;
    }
  }

  private notifyInvalidationListeners(hint: KernelInvalidationHint): void {
    for (const listener of this.invalidationListeners) {
      try {
        listener(hint);
      } catch {
        // Isolate listener failures so kernel commits stay safe.
      }
    }
  }

  getRevision(): number {
    const row = this.db
      .prepare(`SELECT value FROM kernel_meta WHERE key = 'revision'`)
      .get() as Record<string, unknown> | undefined;
    return row ? Number(row.value) || 0 : 0;
  }

  onInvalidate(listener: (hint: KernelInvalidationHint) => void): () => void {
    this.invalidationListeners.add(listener);
    return () => {
      this.invalidationListeners.delete(listener);
    };
  }

  private queueInvalidation(personaId: string, factToken: string, reason: string): number {
    const nextRevision = this.getRevision() + 1;
    this.db
      .prepare(
        `INSERT INTO kernel_meta (key, value) VALUES ('revision', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run(String(nextRevision));
    const hint: KernelInvalidationHint = {
      personaId,
      revision: nextRevision,
      factToken,
      reason,
    };
    if (this.txDepth > 0) {
      this.pendingHints.push(hint);
    } else {
      this.notifyInvalidationListeners(hint);
    }
    return nextRevision;
  }

  listPlaces(options?: { includePrivate?: boolean }): WorldPlace[] {
    const includePrivate = options?.includePrivate ?? false;
    const rows = this.db
      .prepare(
        `SELECT place_id, name, kind, description, is_private, connections_json FROM world_places ORDER BY place_id`,
      )
      .all() as Array<Record<string, unknown>>;
    return rows
      .filter((r) => includePrivate || Number(r.is_private) === 0)
      .map((r) => ({
        placeId: String(r.place_id),
        name: String(r.name),
        kind: String(r.kind),
        description: String(r.description),
        isPrivate: Number(r.is_private) === 1,
        connections: JSON.parse(String(r.connections_json)) as string[],
      }));
  }

  getMeta(key: string): string | null {
    const row = this.db
      .prepare(`SELECT value FROM kernel_meta WHERE key = ?`)
      .get(key) as { value?: string } | undefined;
    return row && typeof row.value === "string" ? row.value : null;
  }

  setMeta(key: string, value: string): void {
    this.db
      .prepare(
        `INSERT INTO kernel_meta (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run(key, value);
  }

  getPlace(placeId: string): WorldPlace | null {
    const row = this.db
      .prepare(
        `SELECT place_id, name, kind, description, is_private, connections_json FROM world_places WHERE place_id = ?`,
      )
      .get(placeId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      placeId: String(row.place_id),
      name: String(row.name),
      kind: String(row.kind),
      description: String(row.description),
      isPrivate: Number(row.is_private) === 1,
      connections: JSON.parse(String(row.connections_json)) as string[],
    };
  }

  private mapObject(row: Record<string, unknown>): WorldObject {
    return {
      objectId: String(row.object_id),
      placeId: String(row.place_id),
      name: String(row.name),
      description: String(row.description),
      stateText: String(row.state_text),
      interactionCount: Number(row.interaction_count),
      lastInteractedBy: row.last_interacted_by ? String(row.last_interacted_by) : undefined,
      lastInteractedAt:
        row.last_interacted_at !== null && row.last_interacted_at !== undefined
          ? Number(row.last_interacted_at)
          : undefined,
    };
  }

  private getObjectRaw(objectId: string): WorldObject | null {
    const row = this.db
      .prepare(`SELECT * FROM world_objects WHERE object_id = ?`)
      .get(objectId) as Record<string, unknown> | undefined;
    return row ? this.mapObject(row) : null;
  }

  getDailyPlan(personaId: string, dayDate: string): DailyPlanRecord | null {
    const row = this.db
      .prepare(`SELECT * FROM daily_plans WHERE persona_id = ? AND day_date = ?`)
      .get(personaId, dayDate) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      planId: String(row.plan_id),
      personaId: String(row.persona_id),
      dayDate: String(row.day_date),
      items: JSON.parse(String(row.items_json || "[]")) as DailyPlanItem[],
      model: row.model ? String(row.model) : undefined,
      source: (String(row.source) === "llm" ? "llm" : "fallback"),
      createdAt: Number(row.created_at || 0),
      updatedAt: Number(row.updated_at || 0),
    };
  }

  adjudicateAndSaveDailyPlan(
    personaId: string,
    dayDate: string,
    rawItems: Array<{
      scheduledMinute?: number;
      timeLabel?: string;
      placeId?: string;
      actionId?: string;
      note?: string;
    }>,
    metadata?: { model?: string; source?: "llm" | "fallback"; replace?: boolean },
  ): DailyPlanRecord {
    return this.runInTx(() => {
      const existing = this.getDailyPlan(personaId, dayDate);
      if (existing && !metadata?.replace) {
        return existing;
      }

      const publicPlaces = new Map(
        this.listPlaces().map((pl) => [pl.placeId, pl]),
      );
      const customActions = new Map(
        this.listCustomActions().map((ca) => [ca.actionId, ca]),
      );

      const adjudicated: DailyPlanItem[] = [];
      for (let i = 0; i < Math.min(12, rawItems.length); i++) {
        const raw = rawItems[i] || {};
        const placeId = String(raw.placeId || "").trim();
        const actionId = String(raw.actionId || "").trim();
        const rawMin =
          typeof raw.scheduledMinute === "number" && Number.isFinite(raw.scheduledMinute)
            ? Math.max(0, Math.min(1439, Math.round(raw.scheduledMinute)))
            : 8 * 60 + i * 90;
        const hh = String(Math.floor(rawMin / 60)).padStart(2, "0");
        const mm = String(rawMin % 60).padStart(2, "0");
        const timeLabel = hh + ":" + mm;
        const note = sanitizeBoundedNote(raw.note, 100) || actionId;

        let status: DailyPlanItem["status"] = "pending";
        let rejectReason: string | undefined;

        const place = publicPlaces.get(placeId);
        if (!place || place.isPrivate) {
          status = "rejected";
          rejectReason = "FORBIDDEN_OR_UNKNOWN_PLACE";
        } else if (actionId.startsWith("interact:")) {
          const objId = actionId.slice("interact:".length);
          const obj = this.getObjectRaw(objId);
          if (!obj || obj.placeId !== placeId) {
            status = "rejected";
            rejectReason = "OBJECT_NOT_IN_PLACE";
          }
        } else if (actionId === "action:sleep" || actionId === "action:wake_up" || actionId === "action:no_action") {
          status = "rejected";
          rejectReason = "RESERVED_SYSTEM_ACTION";
        } else if (actionId in ACTIVITY_META) {
          const meta = ACTIVITY_META[actionId]!;
          if (meta.allowedLocations && !meta.allowedLocations.includes(placeId)) {
            status = "rejected";
            rejectReason = "ACTION_LOCATION_MISMATCH";
          }
        } else if (customActions.has(actionId)) {
          const ca = customActions.get(actionId)!;
          if (ca.allowedLocations && !ca.allowedLocations.includes(placeId)) {
            status = "rejected";
            rejectReason = "CUSTOM_ACTION_LOCATION_MISMATCH";
          }
        } else if (actionId === "action:rest") {
          // allowed everywhere
        } else {
          status = "rejected";
          rejectReason = "UNKNOWN_ACTION_ID";
        }

        adjudicated.push({
          itemId: "dplan_" + (i + 1) + "_" + newToken("it"),
          scheduledMinute: rawMin,
          timeLabel,
          placeId,
          actionId,
          note,
          status,
          ...(rejectReason ? { rejectReason } : {}),
        });
      }

      adjudicated.sort((a, b) => a.scheduledMinute - b.scheduledMinute);

      const now = Date.now();
      const planId = existing?.planId || newToken("plan");
      const source = metadata?.source === "llm" ? "llm" : "fallback";
      this.db
        .prepare(
          `INSERT INTO daily_plans (plan_id, persona_id, day_date, items_json, model, source, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(persona_id, day_date) DO UPDATE SET
             items_json = excluded.items_json,
             model = excluded.model,
             source = excluded.source,
             updated_at = excluded.updated_at`,
        )
        .run(
          planId,
          personaId,
          dayDate,
          JSON.stringify(adjudicated),
          metadata?.model ?? null,
          source,
          existing?.createdAt ?? now,
          now,
        );
      return this.getDailyPlan(personaId, dayDate)!;
    });
  }

  markDailyPlanItemRejected(
    personaId: string,
    dayDate: string,
    itemId: string,
    rejectReason: string,
  ): DailyPlanRecord | null {
    return this.runInTx(() => {
      const plan = this.getDailyPlan(personaId, dayDate);
      if (!plan) return null;
      const now = Date.now();
      const nextItems = plan.items.map((it) =>
        it.itemId === itemId && it.status === "pending"
          ? { ...it, status: "rejected" as const, rejectReason }
          : it,
      );
      this.db
        .prepare(`UPDATE daily_plans SET items_json = ?, updated_at = ? WHERE plan_id = ?`)
        .run(JSON.stringify(nextItems), now, plan.planId);
      return this.getDailyPlan(personaId, dayDate);
    });
  }

  markDailyPlanItemCompleted(
    personaId: string,
    dayDate: string,
    itemId: string,
    factToken: string,
  ): DailyPlanRecord | null {
    return this.runInTx(() => {
      const plan = this.getDailyPlan(personaId, dayDate);
      if (!plan) return null;
      const now = Date.now();
      let changed = false;
      const nextItems = plan.items.map((it) => {
        if (it.itemId === itemId && it.status === "pending") {
          changed = true;
          return { ...it, status: "completed" as const, executedAt: now, receiptFactToken: factToken };
        }
        return it;
      });
      if (!changed) return plan;
      this.db
        .prepare(`UPDATE daily_plans SET items_json = ?, updated_at = ? WHERE plan_id = ?`)
        .run(JSON.stringify(nextItems), now, plan.planId);
      return this.getDailyPlan(personaId, dayDate);
    });
  }

  listCustomActions(): CustomWorldAction[] {
    const rows = this.db
      .prepare(`SELECT * FROM custom_world_actions ORDER BY created_at ASC, action_id ASC`)
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      actionId: String(r.action_id),
      title: String(r.title),
      posture: (String(r.posture || "idle") as ActorPosture),
      allowedLocations: r.allowed_locations_json ? (JSON.parse(String(r.allowed_locations_json)) as string[]) : undefined,
      animId: r.anim_id ? String(r.anim_id) : undefined,
      createdAt: Number(r.created_at || 0),
    }));
  }

  upsertPlace(input: {
    placeId: string;
    name: string;
    kind?: string;
    description: string;
    connections?: string[];
    isPrivate?: boolean;
  }): WorldPlace {
    const placeId = input.placeId.trim();
    if (!placeId || !/^[a-z0-9-]+$/.test(placeId)) {
      throw new Error("Invalid placeId: must match /^[a-z0-9-]+$/");
    }
    const existing = this.getPlace(placeId);
    if (existing?.isPrivate || placeId === "private-storage" || input.isPrivate) {
      throw new Error("FORBIDDEN_PRIVATE_PLACE");
    }
    const connections = Array.from(
      new Set((input.connections && input.connections.length ? input.connections : ["home-living-room"]).map((c) => c.trim()).filter(Boolean)),
    );
    this.runInTx(() => {
      this.db
        .prepare(
          `INSERT INTO world_places (place_id, name, kind, description, is_private, connections_json)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(place_id) DO UPDATE SET
             name = excluded.name,
             kind = excluded.kind,
             description = excluded.description,
             connections_json = excluded.connections_json`,
        )
        .run(
          placeId,
          input.name.trim().slice(0, 60),
          (input.kind || "outdoor").trim().slice(0, 40),
          input.description.trim().slice(0, 220),
          input.isPrivate ? 1 : 0,
          JSON.stringify(connections),
        );
      if (!input.isPrivate) {
        for (const neighborId of connections) {
          const neighbor = this.getPlace(neighborId);
          if (neighbor && !neighbor.isPrivate && !neighbor.connections.includes(placeId)) {
            const nextConns = [...neighbor.connections, placeId];
            this.db
              .prepare(`UPDATE world_places SET connections_json = ? WHERE place_id = ?`)
              .run(JSON.stringify(nextConns), neighborId);
          }
        }
      }
    });
    return this.getPlace(placeId)!;
  }

  upsertObject(input: {
    objectId: string;
    placeId: string;
    name: string;
    description: string;
    stateText?: string;
  }): WorldObject {
    const objectId = input.objectId.trim();
    const placeId = input.placeId.trim();
    if (!objectId || objectId === "obj:") throw new Error("objectId is required");
    if (!input.name || !input.name.trim()) throw new Error("object name is required");
    const place = this.getPlace(placeId);
    if (!place || place.isPrivate) {
      throw new Error(`Unknown or private place: ${placeId}`);
    }
    this.db
      .prepare(
        `INSERT INTO world_objects (object_id, place_id, name, description, state_text, interaction_count)
         VALUES (?, ?, ?, ?, ?, 0)
         ON CONFLICT(object_id) DO UPDATE SET
           place_id = excluded.place_id,
           name = excluded.name,
           description = excluded.description,
           state_text = excluded.state_text`,
      )
      .run(
        objectId,
        placeId,
        input.name.trim().slice(0, 60),
        input.description.trim().slice(0, 220),
        (input.stateText || "安静摆放着，等待互动").trim().slice(0, 120),
      );
    return this.getObjectRaw(objectId)!;
  }

  upsertCustomAction(input: {
    actionId: string;
    title: string;
    posture?: ActorPosture;
    allowedLocations?: string[];
    animId?: string;
  }): CustomWorldAction {
    const rawId = input.actionId.trim();
    if (!rawId || rawId === "action:") throw new Error("actionId is required");
    if (!input.title || !input.title.trim()) throw new Error("action title is required");
    const actionId = rawId.startsWith("action:") ? rawId : `action:${rawId}`;
    const posture: ActorPosture = input.posture || "idle";
    const allowed = input.allowedLocations && input.allowedLocations.length ? input.allowedLocations : null;
    const animId = (input.animId || actionId.replace(/^action:/, "")).trim();
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO custom_world_actions (action_id, title, posture, allowed_locations_json, anim_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(action_id) DO UPDATE SET
           title = excluded.title,
           posture = excluded.posture,
           allowed_locations_json = excluded.allowed_locations_json,
           anim_id = excluded.anim_id`,
      )
      .run(
        actionId,
        input.title.trim().slice(0, 80),
        posture,
        allowed ? JSON.stringify(allowed) : null,
        animId,
        now,
      );
    return this.listCustomActions().find((a) => a.actionId === actionId)!;
  }

  listObjects(placeId?: string, options?: { includePrivate?: boolean }): WorldObject[] {
    const includePrivate = options?.includePrivate ?? false;
    const rows = (
      placeId
        ? this.db
            .prepare(
              `SELECT o.* FROM world_objects o
               JOIN world_places p ON p.place_id = o.place_id
               WHERE o.place_id = ? AND (? = 1 OR p.is_private = 0)
               ORDER BY o.object_id`,
            )
            .all(placeId, includePrivate ? 1 : 0)
        : this.db
            .prepare(
              `SELECT o.* FROM world_objects o
               JOIN world_places p ON p.place_id = o.place_id
               WHERE (? = 1 OR p.is_private = 0)
               ORDER BY o.object_id`,
            )
            .all(includePrivate ? 1 : 0)
    ) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapObject(r));
  }

  private mapCommittedEvent(r: Record<string, unknown>): KernelCommittedEvent {
    return {
      eventId: String(r.event_id),
      personaId: String(r.persona_id),
      kind: String(r.kind),
      summary: String(r.summary),
      locationId: String(r.location_id),
      factToken: String(r.fact_token),
      authorityEpoch: Number(r.authority_epoch),
      activityId: r.activity_id ? String(r.activity_id) : undefined,
      goalId: r.goal_id ? String(r.goal_id) : undefined,
      occurredAt: Number(r.occurred_at),
    };
  }

  listTodayCommittedEvents(
    personaId: string,
    nowMs = Date.now(),
    timeZone = "Asia/Shanghai",
  ): KernelCommittedEvent[] {
    const { dayStartMs: startMs, dayEndMs: endMs } = getLocalTimeParts(nowMs, timeZone);
    const rows = this.db
      .prepare(
        `SELECT * FROM committed_events
         WHERE persona_id = ? AND occurred_at >= ? AND occurred_at < ?
         ORDER BY occurred_at DESC, rowid DESC`,
      )
      .all(personaId, startMs, endMs) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapCommittedEvent(r));
  }

  ensurePresence(personaId: string, defaults?: { enabled?: boolean }): ActorPresence {
    const row = this.db
      .prepare(`SELECT * FROM actor_presence WHERE persona_id = ?`)
      .get(personaId) as Record<string, unknown> | undefined;
    if (row) {
      return this.mapPresence(row);
    }
    const now = Date.now();
    const initial: ActorPresence = {
      personaId,
      currentLocationId: "home-living-room",
      posture: "idle",
      factToken: newToken("fact"),
      authorityEpoch: 1,
      runtimeGeneration: 1,
      enabled: defaults?.enabled ?? true,
      updatedAt: now,
    };
    this.db
      .prepare(
        `INSERT INTO actor_presence (persona_id, current_location_id, posture, fact_token, authority_epoch, runtime_generation, enabled, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        initial.personaId,
        initial.currentLocationId,
        initial.posture,
        initial.factToken,
        initial.authorityEpoch,
        initial.runtimeGeneration,
        initial.enabled ? 1 : 0,
        initial.updatedAt,
      );
    this.upsertKnowledge(personaId, "place:home-living-room", "客厅是日常起居的起点。", "observed", initial.factToken);
    return initial;
  }

  private mapPresence(row: Record<string, unknown>): ActorPresence {
    return {
      personaId: String(row.persona_id),
      currentLocationId: String(row.current_location_id),
      posture: String(row.posture) as ActorPosture,
      factToken: String(row.fact_token),
      authorityEpoch: Number(row.authority_epoch),
      runtimeGeneration: Number(row.runtime_generation),
      enabled: Number(row.enabled) === 1,
      updatedAt: Number(row.updated_at),
    };
  }

  setActorEnabled(personaId: string, enabled: boolean): ActorPresence {
    return this.runInTx(() => {
      const current = this.ensurePresence(personaId);
      const nextGen = current.runtimeGeneration + 1;
      const nextToken = newToken("fact");
      const now = Date.now();
      this.db
        .prepare(
          `UPDATE actor_presence
           SET enabled = ?, runtime_generation = ?, fact_token = ?, updated_at = ?
           WHERE persona_id = ?`,
        )
        .run(enabled ? 1 : 0, nextGen, nextToken, now, personaId);
      this.queueInvalidation(personaId, nextToken, "actor_enabled_changed");
      return this.ensurePresence(personaId);
    });
  }

  upsertKnowledge(
    personaId: string,
    topicKey: string,
    statement: string,
    epistemicStatus: EpistemicStatus,
    evidenceId?: string,
  ): KernelKnowledgeEntry {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO actor_knowledge (persona_id, topic_key, statement, epistemic_status, evidence_id, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(persona_id, topic_key) DO UPDATE SET
           statement = excluded.statement,
           epistemic_status = excluded.epistemic_status,
           evidence_id = excluded.evidence_id,
           updated_at = excluded.updated_at`,
      )
      .run(personaId, topicKey, statement, epistemicStatus, evidenceId ?? null, now);
    return {
      personaId,
      topicKey,
      statement,
      epistemicStatus,
      evidenceId,
      updatedAt: now,
    };
  }

  listKnowledge(personaId: string): KernelKnowledgeEntry[] {
    const rows = this.db
      .prepare(`SELECT * FROM actor_knowledge WHERE persona_id = ? ORDER BY updated_at DESC`)
      .all(personaId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      personaId: String(r.persona_id),
      topicKey: String(r.topic_key),
      statement: String(r.statement),
      epistemicStatus: String(r.epistemic_status) as EpistemicStatus,
      evidenceId: r.evidence_id ? String(r.evidence_id) : undefined,
      updatedAt: Number(r.updated_at),
    }));
  }

  createGoal(input: {
    personaId: string;
    title: string;
    category?: string;
    targetCount?: number;
  }): KernelGoal {
    const title = input.title.trim();
    if (!title) throw new Error("Goal title is required.");
    return this.runInTx(() => {
      const presence = this.ensurePresence(input.personaId);
      const now = Date.now();
      const goal: KernelGoal = {
        goalId: newToken("goal"),
        personaId: input.personaId,
        title,
        category: (input.category || "daily-life").trim(),
        status: "active",
        progressCount: 0,
        targetCount: Math.max(1, Math.min(30, input.targetCount ?? 3)),
        createdAt: now,
        updatedAt: now,
      };
      this.db
        .prepare(
          `INSERT INTO s3_goals (goal_id, persona_id, title, category, status, progress_count, target_count, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          goal.goalId,
          goal.personaId,
          goal.title,
          goal.category,
          goal.status,
          goal.progressCount,
          goal.targetCount,
          goal.createdAt,
          goal.updatedAt,
        );
      this.queueInvalidation(input.personaId, presence.factToken, "goal_created");
      return goal;
    });
  }

  setGoalStatus(personaId: string, goalId: string, status: GoalStatus): KernelGoal | null {
    return this.runInTx(() => {
      const now = Date.now();
      const res = this.db
        .prepare(`UPDATE s3_goals SET status = ?, updated_at = ? WHERE persona_id = ? AND goal_id = ?`)
        .run(status, now, personaId, goalId);
      const row = this.db
        .prepare(`SELECT * FROM s3_goals WHERE persona_id = ? AND goal_id = ?`)
        .get(personaId, goalId) as Record<string, unknown> | undefined;
      if (!row) return null;
      if (Number(res.changes) > 0) {
        const presence = this.ensurePresence(personaId);
        this.queueInvalidation(personaId, presence.factToken, "goal_status_updated");
      }
      return this.mapGoal(row);
    });
  }

  listGoals(personaId: string): KernelGoal[] {
    const rows = this.db
      .prepare(`SELECT * FROM s3_goals WHERE persona_id = ? ORDER BY updated_at DESC`)
      .all(personaId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapGoal(r));
  }

  private mapGoal(r: Record<string, unknown>): KernelGoal {
    return {
      goalId: String(r.goal_id),
      personaId: String(r.persona_id),
      title: String(r.title),
      category: String(r.category),
      status: String(r.status) as GoalStatus,
      progressCount: Number(r.progress_count),
      targetCount: Number(r.target_count),
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    };
  }

  createProposal(input: {
    personaId: string;
    title: string;
    suggestedActionId: string;
    targetLocationId?: string;
    reason?: string;
  }): KernelProposal {
    const title = input.title.trim();
    if (!title) throw new Error("Proposal title is required.");
    return this.runInTx(() => {
      const presence = this.ensurePresence(input.personaId);
      const now = Date.now();
      const proposal: KernelProposal = {
        proposalId: newToken("prop"),
        personaId: input.personaId,
        title,
        suggestedActionId: input.suggestedActionId.trim(),
        targetLocationId: input.targetLocationId?.trim() || undefined,
        reason: (input.reason || "角色主动提出的共同生活建议").trim(),
        status: "pending",
        createdAt: now,
        updatedAt: now,
      };
      this.db
        .prepare(
          `INSERT INTO s3_proposals (proposal_id, persona_id, title, suggested_action_id, target_location_id, reason, status, rescheduled_note, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          proposal.proposalId,
          proposal.personaId,
          proposal.title,
          proposal.suggestedActionId,
          proposal.targetLocationId ?? null,
          proposal.reason,
          proposal.status,
          null,
          proposal.createdAt,
          proposal.updatedAt,
        );
      this.queueInvalidation(input.personaId, presence.factToken, "proposal_created");
      return proposal;
    });
  }

  listProposals(personaId: string): KernelProposal[] {
    const rows = this.db
      .prepare(`SELECT * FROM s3_proposals WHERE persona_id = ? ORDER BY updated_at DESC`)
      .all(personaId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapProposal(r));
  }

  private mapProposal(r: Record<string, unknown>): KernelProposal {
    return {
      proposalId: String(r.proposal_id),
      personaId: String(r.persona_id),
      title: String(r.title),
      suggestedActionId: String(r.suggested_action_id),
      targetLocationId: r.target_location_id ? String(r.target_location_id) : undefined,
      reason: String(r.reason),
      status: String(r.status) as ProposalStatus,
      rescheduledNote: r.rescheduled_note ? String(r.rescheduled_note) : undefined,
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    };
  }

  respondProposal(input: {
    personaId: string;
    proposalId: string;
    decision: "accept" | "reject" | "reschedule";
    rescheduledNote?: string;
    idempotencyKey?: string;
  }): { proposal: KernelProposal; receipt?: CommitReceipt } {
    return this.runInTx(() => {
      const presence = this.ensurePresence(input.personaId);
      const row = this.db
        .prepare(`SELECT * FROM s3_proposals WHERE persona_id = ? AND proposal_id = ?`)
        .get(input.personaId, input.proposalId) as Record<string, unknown> | undefined;
      if (!row) {
        throw new Error(`Proposal "${input.proposalId}" not found.`);
      }
      const existing = this.mapProposal(row);
      if (existing.status === "accepted" || existing.status === "rejected") {
        throw new Error(`PROPOSAL_TERMINAL_STATE: proposal "${existing.proposalId}" is already ${existing.status}.`);
      }
      const now = Date.now();

      if (input.decision === "reject") {
        this.db
          .prepare(`UPDATE s3_proposals SET status = 'rejected', updated_at = ? WHERE proposal_id = ?`)
          .run(now, existing.proposalId);
        this.queueInvalidation(input.personaId, presence.factToken, "proposal_rejected");
        return { proposal: { ...existing, status: "rejected", updatedAt: now } };
      }
      if (input.decision === "reschedule") {
        const note = input.rescheduledNote?.trim() || "稍后再约时间";
        this.db
          .prepare(
            `UPDATE s3_proposals SET status = 'rescheduled', rescheduled_note = ?, updated_at = ? WHERE proposal_id = ?`,
          )
          .run(note, now, existing.proposalId);
        this.queueInvalidation(input.personaId, presence.factToken, "proposal_rescheduled");
        return {
          proposal: { ...existing, status: "rescheduled", rescheduledNote: note, updatedAt: now },
        };
      }

      if (!presence.enabled) {
        throw new Error("ACTOR_DISABLED_FAIL_CLOSED: disabled actor cannot materialize accepted proposal.");
      }

      const receipt = this.submitIntent({
        personaId: input.personaId,
        actionId: existing.suggestedActionId,
        targetLocationId: existing.targetLocationId,
        proposalId: existing.proposalId,
        idempotencyKey: input.idempotencyKey || `proposal:${existing.proposalId}:accept`,
        expectedFactToken: presence.factToken,
        expectedGeneration: presence.runtimeGeneration,
        note: existing.title,
      });

      if (receipt.accepted) {
        this.db
          .prepare(`UPDATE s3_proposals SET status = 'accepted', updated_at = ? WHERE proposal_id = ?`)
          .run(Date.now(), existing.proposalId);
        if (receipt.replayed) {
          this.queueInvalidation(input.personaId, receipt.factToken, "proposal_accepted");
        }
      }
      const updatedRow = this.db
        .prepare(`SELECT * FROM s3_proposals WHERE proposal_id = ?`)
        .get(existing.proposalId) as Record<string, unknown>;
      return { proposal: this.mapProposal(updatedRow), receipt };
    });
  }

  computeDecisionOpportunity(personaId: string): DecisionOpportunity {
    const presence = this.ensurePresence(personaId);
    const currentLocation =
      this.getPlace(presence.currentLocationId) ?? this.listPlaces()[0]!;
    const allowed: AllowedTransition[] = [];

    if (presence.posture === "sleeping") {
      allowed.push({
        actionId: "action:wake_up",
        kind: "activity",
        label: "清晨醒来整理精神",
      });
      return {
        opportunityId: newToken("opp"),
        personaId,
        factToken: presence.factToken,
        authorityEpoch: presence.authorityEpoch,
        runtimeGeneration: presence.runtimeGeneration,
        enabled: presence.enabled,
        currentLocation,
        posture: presence.posture,
        allowedTransitions: allowed,
        activeGoals: this.listGoals(personaId).filter((g) => g.status === "active"),
        pendingProposals: this.listProposals(personaId).filter((p) => p.status === "pending"),
        createdAt: Date.now(),
      };
    }

    for (const neighborId of currentLocation.connections) {
      const neighbor = this.getPlace(neighborId);
      if (neighbor && !neighbor.isPrivate) {
        allowed.push({
          actionId: `move:${neighbor.placeId}`,
          kind: "move",
          label: `前往「${neighbor.name}」`,
          targetLocationId: neighbor.placeId,
        });
      }
    }

    for (const [actionId, meta] of Object.entries(ACTIVITY_META)) {
      if (!meta.allowedLocations || meta.allowedLocations.includes(currentLocation.placeId)) {
        allowed.push({
          actionId,
          kind: "activity",
          label: meta.title,
        });
      }
    }
    for (const customAct of this.listCustomActions()) {
      if (!customAct.allowedLocations || customAct.allowedLocations.includes(currentLocation.placeId)) {
        if (!allowed.some((a) => a.actionId === customAct.actionId)) {
          allowed.push({
            actionId: customAct.actionId,
            kind: "activity",
            label: customAct.title,
          });
        }
      }
    }

    if (!currentLocation.isPrivate) {
      const locationObjects = this.listObjects(currentLocation.placeId);
      for (const obj of locationObjects) {
        allowed.push({
          actionId: `interact:${obj.objectId}`,
          kind: "interact",
          label: `与「${obj.name}」互动（当前：${obj.stateText}）`,
          targetObjectId: obj.objectId,
        });
      }
      allowed.push({
        actionId: `evolve:${currentLocation.placeId}`,
        kind: "evolve",
        label: `按自己的想法布置/改变「${currentLocation.name}」的角落状态`,
      });
    }

    allowed.push(
      { actionId: "action:rest", kind: "rest", label: "保持当前位置小憩" },
      { actionId: "action:no_action", kind: "no_action", label: "暂不行动（无替代活动）" },
    );

    const goals = this.listGoals(personaId).filter((g) => g.status === "active");
    const proposals = this.listProposals(personaId).filter((p) => p.status === "pending");

    return {
      opportunityId: newToken("opp"),
      personaId,
      factToken: presence.factToken,
      authorityEpoch: presence.authorityEpoch,
      runtimeGeneration: presence.runtimeGeneration,
      enabled: presence.enabled,
      currentLocation,
      posture: presence.posture,
      allowedTransitions: allowed,
      activeGoals: goals,
      pendingProposals: proposals,
      createdAt: Date.now(),
    };
  }

  submitIntent(input: SubmitIntentInput): CommitReceipt {
    return this.runInTx(() => {
      const presence = this.ensurePresence(input.personaId);
      const forgedAttemptIgnored =
        input.forgedOutcome !== undefined || input.forgedRetryAt !== undefined;
      const payloadDigest = stableDigest({
        personaId: input.personaId,
        actionId: input.actionId,
        targetLocationId: input.targetLocationId ?? null,
        ...(input.targetObjectId !== undefined ? { targetObjectId: input.targetObjectId } : {}),
        goalId: input.goalId ?? null,
        proposalId: input.proposalId ?? null,
        note: input.note ?? null,
      });

      const existingRow = this.db
        .prepare(`SELECT * FROM commit_receipts WHERE idempotency_key = ?`)
        .get(input.idempotencyKey) as Record<string, unknown> | undefined;
      if (existingRow) {
        if (String(existingRow.payload_digest) !== payloadDigest) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "IDEMPOTENCY_PAYLOAD_CONFLICT",
            forgedAttemptIgnored,
          );
        }
        const stored = JSON.parse(String(existingRow.receipt_json)) as CommitReceipt;
        return { ...stored, replayed: true };
      }

      if (!presence.enabled) {
        return this.failReceipt(
          presence,
          input.idempotencyKey,
          input.actionId,
          "ACTOR_DISABLED_FAIL_CLOSED",
          forgedAttemptIgnored,
        );
      }

      if (presence.posture === "sleeping" && input.actionId !== "action:wake_up") {
        return this.failReceipt(
          presence,
          input.idempotencyKey,
          input.actionId,
          "ACTOR_SLEEPING_LOCKED",
          forgedAttemptIgnored,
        );
      }

      if (
        input.expectedGeneration !== undefined &&
        input.expectedGeneration !== presence.runtimeGeneration
      ) {
        return this.failReceipt(
          presence,
          input.idempotencyKey,
          input.actionId,
          "STALE_GENERATION",
          forgedAttemptIgnored,
        );
      }

      if (input.expectedFactToken !== presence.factToken) {
        return this.failReceipt(
          presence,
          input.idempotencyKey,
          input.actionId,
          "STALE_FACT_TOKEN",
          forgedAttemptIgnored,
        );
      }

      const opportunity = this.computeDecisionOpportunity(input.personaId);
      const matched = opportunity.allowedTransitions.find(
        (t) =>
          t.actionId === input.actionId &&
          (!input.targetLocationId || t.targetLocationId === input.targetLocationId) &&
          (!input.targetObjectId || t.targetObjectId === input.targetObjectId),
      );
      if (!matched) {
        return this.failReceipt(
          presence,
          input.idempotencyKey,
          input.actionId,
          "FORBIDDEN_OR_UNKNOWN_TRANSITION",
          forgedAttemptIgnored,
        );
      }

      const now = Date.now();
      const nextToken = newToken("fact");

      // Zero kernel substitution: rest / no_action never fabricates an activity.
      if (matched.kind === "no_action" || matched.kind === "rest") {
        const nextPosture: ActorPosture =
          matched.kind === "rest" ? "resting" : presence.posture;
        this.db
          .prepare(
            `UPDATE actor_presence SET posture = ?, fact_token = ?, updated_at = ? WHERE persona_id = ?`,
          )
          .run(nextPosture, nextToken, now, input.personaId);
        const receipt: CommitReceipt = {
          receiptId: newToken("rcpt"),
          personaId: input.personaId,
          idempotencyKey: input.idempotencyKey,
          actionId: matched.actionId,
          accepted: true,
          replayed: false,
          reasonCode: matched.kind === "rest" ? "REST_COMMITTED" : "NO_ACTION_COMMITTED",
          authorityDelta: 1,
          factToken: nextToken,
          authorityEpoch: presence.authorityEpoch,
          runtimeGeneration: presence.runtimeGeneration,
          forgedAttemptIgnored,
          createdAt: now,
        };
        this.saveReceipt(receipt, payloadDigest);
        this.queueInvalidation(
          input.personaId,
          nextToken,
          matched.kind === "rest" ? "rest_committed" : "no_action_committed",
        );
        return receipt;
      }

      let nextLocationId = presence.currentLocationId;
      let nextPosture: ActorPosture = presence.posture;
      let eventKind = "activity_completed";
      let summary = input.note?.trim() || matched.label;
      let updatedObject: WorldObject | undefined;
      let updatedPlace: WorldPlace | undefined;

      if (matched.kind === "move" && matched.targetLocationId) {
        const dest = this.getPlace(matched.targetLocationId);
        if (!dest || dest.isPrivate) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "FORBIDDEN_OR_UNKNOWN_TARGET",
            forgedAttemptIgnored,
          );
        }
        nextLocationId = dest.placeId;
        nextPosture = "walking";
        eventKind = "presence_moved";
        summary = `移动至「${dest.name}」`;
        this.upsertKnowledge(
          input.personaId,
          `place:${dest.placeId}`,
          `已亲自到达「${dest.name}」：${dest.description}`,
          "observed",
          nextToken,
        );
      } else if (matched.kind === "interact") {
        const targetObjectId =
          matched.targetObjectId ?? matched.actionId.replace(/^interact:/, "");
        const obj = this.getObjectRaw(targetObjectId);
        const objPlace = obj ? this.getPlace(obj.placeId) : null;
        if (
          !obj ||
          !objPlace ||
          objPlace.isPrivate ||
          obj.placeId !== presence.currentLocationId
        ) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "FORBIDDEN_OR_UNKNOWN_TRANSITION",
            forgedAttemptIgnored,
          );
        }
        const sanitizedNote = sanitizeBoundedNote(input.note, 120);
        const nextStateText =
          sanitizedNote || `刚刚被${input.personaId}照料/互动过`.slice(0, 120);
        this.db
          .prepare(
            `UPDATE world_objects
             SET state_text = ?, interaction_count = interaction_count + 1, last_interacted_by = ?, last_interacted_at = ?
             WHERE object_id = ?`,
          )
          .run(nextStateText, input.personaId, now, obj.objectId);
        updatedObject = this.getObjectRaw(obj.objectId) ?? undefined;
        nextPosture = "organizing";
        eventKind = "object_interacted";
        summary = `在「${objPlace.name}」与「${obj.name}」互动：${nextStateText}`;
        this.upsertKnowledge(
          input.personaId,
          `object:${obj.objectId}`,
          `在「${objPlace.name}」与「${obj.name}」互动，当前状态：${nextStateText}`,
          "observed",
          nextToken,
        );
      } else if (matched.kind === "evolve") {
        if (this.isKillSwitchDisabled("world_evolution")) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "KILL_SWITCH_ACTIVE:world_evolution",
            forgedAttemptIgnored,
          );
        }
        const targetPlaceId = matched.actionId.replace(/^evolve:/, "");
        const place = this.getPlace(targetPlaceId);
        if (!place || place.isPrivate || place.placeId !== presence.currentLocationId) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "FORBIDDEN_OR_UNKNOWN_TRANSITION",
            forgedAttemptIgnored,
          );
        }
        const sanitizedNote = sanitizeBoundedNote(input.note, 120);
        if (!sanitizedNote) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "INVALID_EVOLVE_NOTE",
            forgedAttemptIgnored,
          );
        }
        const cleanedBase = place.description
          .replace(/\s*\[近期变化:[^\]]*\]/g, "")
          .trim();
        const boundedNote = sanitizedNote.replace(/[\[\]]/g, (ch) =>
          ch === "[" ? "【" : "】",
        );
        const wrapperOverhead = " [近期变化: ]".length;
        const maxBaseLen = 220 - wrapperOverhead - 1;
        const safeBase = cleanedBase.slice(0, maxBaseLen).trim();
        const remainingForNote = Math.min(
          120,
          Math.max(1, 220 - safeBase.length - wrapperOverhead),
        );
        const finalNote = boundedNote.slice(0, remainingForNote).trim();
        const nextDescription = `${safeBase} [近期变化: ${finalNote}]`;

        this.db
          .prepare(`UPDATE world_places SET description = ? WHERE place_id = ?`)
          .run(nextDescription, place.placeId);
        updatedPlace = this.getPlace(place.placeId) ?? undefined;
        nextPosture = "organizing";
        eventKind = "place_evolved";
        summary = `在「${place.name}」布置了角落：${finalNote}`;
        this.upsertKnowledge(
          input.personaId,
          `place:${place.placeId}`,
          `亲自布置了「${place.name}」：${nextDescription}`,
          "observed",
          nextToken,
        );
      } else {
        const meta = ACTIVITY_META[matched.actionId];
        const customMeta = meta ? undefined : this.listCustomActions().find((a) => a.actionId === matched.actionId);
        nextPosture = meta?.posture ?? customMeta?.posture ?? "idle";
      }

      this.db
        .prepare(
          `UPDATE actor_presence
           SET current_location_id = ?, posture = ?, fact_token = ?, updated_at = ?
           WHERE persona_id = ?`,
        )
        .run(nextLocationId, nextPosture, nextToken, now, input.personaId);

      const activity: KernelActivity = {
        activityId: newToken("act"),
        personaId: input.personaId,
        actionId: matched.actionId,
        title: summary,
        locationId: nextLocationId,
        status: "completed",
        attemptCount: 1,
        goalId: input.goalId,
        proposalId: input.proposalId,
        factToken: nextToken,
        createdAt: now,
        updatedAt: now,
      };
      this.db
        .prepare(
          `INSERT INTO life_activities (activity_id, persona_id, action_id, title, location_id, status, attempt_count, last_error, goal_id, proposal_id, fact_token, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          activity.activityId,
          activity.personaId,
          activity.actionId,
          activity.title,
          activity.locationId,
          activity.status,
          activity.attemptCount,
          null,
          activity.goalId ?? null,
          activity.proposalId ?? null,
          activity.factToken,
          activity.createdAt,
          activity.updatedAt,
        );

      const event: KernelCommittedEvent = {
        eventId: newToken("evt"),
        personaId: input.personaId,
        kind: eventKind,
        summary,
        locationId: nextLocationId,
        factToken: nextToken,
        authorityEpoch: presence.authorityEpoch,
        activityId: activity.activityId,
        goalId: input.goalId,
        occurredAt: now,
      };
      this.db
        .prepare(
          `INSERT INTO committed_events (event_id, persona_id, kind, summary, location_id, fact_token, authority_epoch, activity_id, goal_id, occurred_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          event.eventId,
          event.personaId,
          event.kind,
          event.summary,
          event.locationId,
          event.factToken,
          event.authorityEpoch,
          event.activityId ?? null,
          event.goalId ?? null,
          event.occurredAt,
        );

      // Goal progress advances ONLY from committed events.
      if (input.goalId) {
        const goalRow = this.db
          .prepare(`SELECT * FROM s3_goals WHERE persona_id = ? AND goal_id = ?`)
          .get(input.personaId, input.goalId) as Record<string, unknown> | undefined;
        if (goalRow && String(goalRow.status) === "active") {
          const nextProg = Number(goalRow.progress_count) + 1;
          const target = Number(goalRow.target_count);
          const nextStatus: GoalStatus = nextProg >= target ? "achieved" : "active";
          this.db
            .prepare(
              `UPDATE s3_goals SET progress_count = ?, status = ?, updated_at = ? WHERE goal_id = ?`,
            )
            .run(nextProg, nextStatus, now, input.goalId);
        }
      }

      // Shared episode deduplicated by natural key across Chat / Scene / Life Moment.
      const dayDate = dayString(now);
      const naturalKey = `episode:${input.personaId}:${dayDate}:${matched.actionId}`;
      const surfaces = ["chat", "scene", "life_moment"];
      const existingEp = this.db
        .prepare(`SELECT * FROM shared_episodes WHERE natural_key = ?`)
        .get(naturalKey) as Record<string, unknown> | undefined;
      let episode: KernelSharedEpisode;
      if (existingEp) {
        this.db
          .prepare(
            `UPDATE shared_episodes SET summary = ?, fact_token = ?, updated_at = ? WHERE natural_key = ?`,
          )
          .run(summary, nextToken, now, naturalKey);
        episode = {
          episodeId: String(existingEp.episode_id),
          naturalKey,
          personaId: input.personaId,
          dayDate,
          title: String(existingEp.title),
          summary,
          surfaces: JSON.parse(String(existingEp.surfaces_json)) as string[],
          factToken: nextToken,
          createdAt: Number(existingEp.created_at),
          updatedAt: now,
        };
      } else {
        episode = {
          episodeId: newToken("ep"),
          naturalKey,
          personaId: input.personaId,
          dayDate,
          title: matched.label,
          summary,
          surfaces,
          factToken: nextToken,
          createdAt: now,
          updatedAt: now,
        };
        this.db
          .prepare(
            `INSERT INTO shared_episodes (episode_id, natural_key, persona_id, day_date, title, summary, surfaces_json, fact_token, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            episode.episodeId,
            episode.naturalKey,
            episode.personaId,
            episode.dayDate,
            episode.title,
            episode.summary,
            JSON.stringify(episode.surfaces),
            episode.factToken,
            episode.createdAt,
            episode.updatedAt,
          );
      }

      const receipt: CommitReceipt = {
        receiptId: newToken("rcpt"),
        personaId: input.personaId,
        idempotencyKey: input.idempotencyKey,
        actionId: matched.actionId,
        accepted: true,
        replayed: false,
        reasonCode: "COMMITTED",
        authorityDelta: 1,
        factToken: nextToken,
        authorityEpoch: presence.authorityEpoch,
        runtimeGeneration: presence.runtimeGeneration,
        forgedAttemptIgnored,
        activity,
        event,
        episode,
        ...(updatedObject ? { updatedObject } : {}),
        ...(updatedPlace ? { updatedPlace } : {}),
        createdAt: now,
      };
      this.saveReceipt(receipt, payloadDigest);
      this.queueInvalidation(input.personaId, nextToken, eventKind);
      return receipt;
    });
  }

  private saveReceipt(receipt: CommitReceipt, payloadDigest: string): void {
    this.db
      .prepare(
        `INSERT INTO commit_receipts (receipt_id, persona_id, idempotency_key, payload_digest, receipt_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        receipt.receiptId,
        receipt.personaId,
        receipt.idempotencyKey,
        payloadDigest,
        JSON.stringify(receipt),
        receipt.createdAt,
      );
  }

  private failReceipt(
    presence: ActorPresence,
    idempotencyKey: string,
    actionId: string,
    reasonCode: string,
    forgedAttemptIgnored: boolean,
  ): CommitReceipt {
    return {
      receiptId: newToken("rcpt"),
      personaId: presence.personaId,
      idempotencyKey,
      actionId,
      accepted: false,
      replayed: false,
      reasonCode,
      authorityDelta: 0,
      factToken: presence.factToken,
      authorityEpoch: presence.authorityEpoch,
      runtimeGeneration: presence.runtimeGeneration,
      forgedAttemptIgnored,
      createdAt: Date.now(),
    };
  }

  /** Atomic cross-call anti-storm execution gate (bounded attempts + lease + delivery_unknown fence). */
  tryAcquireExecution(
    naturalKey: string,
    maximumAttempts = 3,
    leaseMs = 30_000,
    nowMs = Date.now(),
  ): ExecutionLeaseResult {
    return this.runInTx(() => {
      const rows = this.db
        .prepare(`SELECT * FROM execution_guard WHERE natural_key = ? ORDER BY attempt_number DESC`)
        .all(naturalKey) as Array<Record<string, unknown>>;

      const latest = rows[0];
      if (latest) {
        const status = String(latest.status) as GuardAttemptStatus;
        if (status === "completed") {
          return {
            admitted: false,
            reasonCode: "ALREADY_COMPLETED",
            attemptNumber: Number(latest.attempt_number),
            maximumAttempts,
            status,
          };
        }
        if (status === "delivery_unknown") {
          return {
            admitted: false,
            reasonCode: "QUARANTINED_DELIVERY_UNKNOWN",
            attemptNumber: Number(latest.attempt_number),
            maximumAttempts,
            status,
          };
        }
        if (status === "leased" && Number(latest.lease_expires_at) > nowMs) {
          return {
            admitted: false,
            reasonCode: "LEASE_ACTIVE",
            attemptNumber: Number(latest.attempt_number),
            maximumAttempts,
            status,
          };
        }
      }

      const nextAttempt = rows.length + 1;
      if (nextAttempt > maximumAttempts) {
        return {
          admitted: false,
          reasonCode: "ATTEMPT_BUDGET_EXHAUSTED",
          attemptNumber: rows.length,
          maximumAttempts,
        };
      }

      const tokenId = newToken("exec");
      this.db
        .prepare(
          `INSERT INTO execution_guard (token_id, natural_key, attempt_number, maximum_attempts, status, lease_expires_at, created_at, settled_at)
           VALUES (?, ?, ?, ?, 'leased', ?, ?, NULL)`,
        )
        .run(tokenId, naturalKey, nextAttempt, maximumAttempts, nowMs + leaseMs, nowMs);

      return {
        admitted: true,
        reasonCode: "ADMITTED",
        tokenId,
        attemptNumber: nextAttempt,
        maximumAttempts,
        status: "leased",
      };
    });
  }

  settleExecution(
    tokenId: string,
    status: "completed" | "failed" | "delivery_unknown",
    nowMs = Date.now(),
  ): boolean {
    const res = this.db
      .prepare(
        `UPDATE execution_guard SET status = ?, settled_at = ? WHERE token_id = ? AND status = 'leased'`,
      )
      .run(status, nowMs, tokenId);
    return Number(res.changes) === 1;
  }

  /** Bounded retry (max 5 attempts) transitioning to terminal `needs_attention`. */
  recordBoundedActivityFailure(
    personaId: string,
    activityId: string,
    errorReason: string,
    maxAttempts = 5,
  ): KernelActivity | null {
    return this.runInTx(() => {
      const row = this.db
        .prepare(`SELECT * FROM life_activities WHERE persona_id = ? AND activity_id = ?`)
        .get(personaId, activityId) as Record<string, unknown> | undefined;
      if (!row) return null;
      const nextCount = Number(row.attempt_count) + 1;
      const nextStatus: ActivityStatus =
        nextCount >= maxAttempts ? "needs_attention" : "planned";
      const now = Date.now();
      this.db
        .prepare(
          `UPDATE life_activities
           SET attempt_count = ?, status = ?, last_error = ?, updated_at = ?
           WHERE activity_id = ?`,
        )
        .run(nextCount, nextStatus, errorReason, now, activityId);
      const updated = this.db
        .prepare(`SELECT * FROM life_activities WHERE activity_id = ?`)
        .get(activityId) as Record<string, unknown>;
      return this.mapActivity(updated);
    });
  }

  private mapActivity(r: Record<string, unknown>): KernelActivity {
    return {
      activityId: String(r.activity_id),
      personaId: String(r.persona_id),
      actionId: String(r.action_id),
      title: String(r.title),
      locationId: String(r.location_id),
      status: String(r.status) as ActivityStatus,
      attemptCount: Number(r.attempt_count),
      lastError: r.last_error ? String(r.last_error) : undefined,
      goalId: r.goal_id ? String(r.goal_id) : undefined,
      proposalId: r.proposal_id ? String(r.proposal_id) : undefined,
      factToken: String(r.fact_token),
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    };
  }

  getSnapshot(personaId: string): KernelSnapshot {
    const places = this.listPlaces();
    const presence = this.ensurePresence(personaId);
    const opportunity = this.computeDecisionOpportunity(personaId);
    const goals = this.listGoals(personaId);
    const proposals = this.listProposals(personaId);
    const recentActivities = (
      this.db
        .prepare(
          `SELECT * FROM life_activities WHERE persona_id = ? ORDER BY updated_at DESC LIMIT 20`,
        )
        .all(personaId) as Array<Record<string, unknown>>
    ).map((r) => this.mapActivity(r));
    const objects = opportunity.currentLocation.isPrivate
      ? []
      : this.listObjects(opportunity.currentLocation.placeId);
    const allPublicObjects = this.listObjects();
    const recentEvents = (
      this.db
        .prepare(
          `SELECT * FROM committed_events WHERE persona_id = ? ORDER BY occurred_at DESC, rowid DESC LIMIT 20`,
        )
        .all(personaId) as Array<Record<string, unknown>>
    ).map((r) => this.mapCommittedEvent(r));
    const episodes = (
      this.db
        .prepare(
          `SELECT * FROM shared_episodes WHERE persona_id = ? ORDER BY updated_at DESC LIMIT 20`,
        )
        .all(personaId) as Array<Record<string, unknown>>
    ).map((r) => ({
      episodeId: String(r.episode_id),
      naturalKey: String(r.natural_key),
      personaId: String(r.persona_id),
      dayDate: String(r.day_date),
      title: String(r.title),
      summary: String(r.summary),
      surfaces: JSON.parse(String(r.surfaces_json)) as string[],
      factToken: String(r.fact_token),
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    }));
    const knowledge = this.listKnowledge(personaId);

    const guardRows = this.db
      .prepare(`SELECT status, COUNT(*) as cnt FROM execution_guard GROUP BY status`)
      .all() as Array<Record<string, unknown>>;
    const byStatus = new Map<string, number>();
    let totalRecords = 0;
    for (const r of guardRows) {
      const cnt = Number(r.cnt);
      byStatus.set(String(r.status), cnt);
      totalRecords += cnt;
    }
    const needsRow = this.db
      .prepare(
        `SELECT COUNT(*) as cnt FROM life_activities WHERE persona_id = ? AND status = 'needs_attention'`,
      )
      .get(personaId) as Record<string, unknown>;

    return {
      places,
      presence,
      opportunity,
      objects,
      allPublicObjects,
      goals,
      proposals,
      recentActivities,
      recentEvents,
      episodes,
      knowledge,
      guardSummary: {
        totalRecords,
        completed: byStatus.get("completed") ?? 0,
        deliveryUnknown: byStatus.get("delivery_unknown") ?? 0,
        leased: byStatus.get("leased") ?? 0,
        needsAttentionActivities: Number(needsRow?.cnt ?? 0),
      },
    };
  }

  buildContextManifestXml(personaId: string): string {
    const snap = this.getSnapshot(personaId);
    const activeGoals = snap.goals
      .filter((g) => g.status === "active")
      .slice(0, 5)
      .map((g) => `${g.title} (${g.progressCount}/${g.targetCount})`)
      .join("；");
    const currentLocationObjects = snap.objects
      .map((o) => `${o.name}：${o.stateText}`)
      .join("；");
    const recentEvents = snap.recentEvents
      .slice(0, 5)
      .map((e) => `[${e.factToken}] ${e.summary}`)
      .join("；");
    const todayEvents = this.listTodayCommittedEvents(personaId)
      .slice(0, 10)
      .map((e) => `[${e.factToken}] ${e.summary}`)
      .join("；");
    const pendingProposals = snap.proposals
      .filter((p) => p.status === "pending")
      .slice(0, 3)
      .map((p) => `${p.title} (未接受)`)
      .join("；");

    return [
      "<KernelRealityManifest>",
      `  <FactToken>${snap.presence.factToken}</FactToken>`,
      `  <Location id="${snap.opportunity.currentLocation.placeId}">${escapeXml(snap.opportunity.currentLocation.name)}</Location>`,
      `  <Posture>${snap.presence.posture}</Posture>`,
      `  <ActorEnabled>${snap.presence.enabled ? "true" : "false"}</ActorEnabled>`,
      `  <CurrentLocationObjects>${escapeXml(currentLocationObjects) || "无"}</CurrentLocationObjects>`,
      `  <ActiveGoals>${escapeXml(activeGoals) || "无"}</ActiveGoals>`,
      `  <TodayEvents>${escapeXml(todayEvents) || "今日暂无已提交事件"}</TodayEvents>`,
      `  <RecentCommittedEvents>${escapeXml(recentEvents) || "暂无已提交事件"}</RecentCommittedEvents>`,
      `  <PendingProposals>${escapeXml(pendingProposals) || "无"}</PendingProposals>`,
      "  <EpistemicBoundary>禁止把未观察到的地点、未接受的 Proposal 或主观想法表述为已发生的现实事实。</EpistemicBoundary>",
      "</KernelRealityManifest>",
    ].join("\n");
  }

  // ---------------------------------------------------------------------------
  // §11.1 Independent Kill Switches
  // ---------------------------------------------------------------------------

  getKillSwitches(): Record<KillSwitchKey, boolean> {
    const rows = this.db
      .prepare(`SELECT switch_key, disabled FROM kill_switches`)
      .all() as Array<Record<string, unknown>>;
    const map = new Map<string, boolean>();
    for (const r of rows) {
      map.set(String(r.switch_key), Number(r.disabled) === 1);
    }
    const result = {} as Record<KillSwitchKey, boolean>;
    for (const key of KILL_SWITCH_KEYS) {
      if (map.has(key)) {
        result[key] = map.get(key)!;
      } else {
        result[key] = key === "bilibili_write" || key === "qq_group_observer";
      }
    }
    return result;
  }

  isKillSwitchDisabled(key: KillSwitchKey): boolean {
    if (!KILL_SWITCH_KEYS.includes(key)) return true;
    const row = this.db
      .prepare(`SELECT disabled FROM kill_switches WHERE switch_key = ?`)
      .get(key) as Record<string, unknown> | undefined;
    if (!row) return true;
    return Number(row.disabled) === 1;
  }

  setKillSwitch(key: KillSwitchKey, disabled: boolean): Record<KillSwitchKey, boolean> {
    if (!KILL_SWITCH_KEYS.includes(key)) {
      throw new Error(`Unknown kill switch key: ${String(key)}`);
    }
    return this.runInTx(() => {
      const now = Date.now();
      this.db
        .prepare(
          `INSERT INTO kill_switches (switch_key, disabled, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(switch_key) DO UPDATE SET
             disabled = excluded.disabled,
             updated_at = excluded.updated_at`,
        )
        .run(key, disabled ? 1 : 0, now);
      this.queueInvalidation("*", "global", "kill_switch_updated");
      return this.getKillSwitches();
    });
  }

  // ---------------------------------------------------------------------------
  // §6.4 7-Dimension Task Lifetime Budget Ledger
  // ---------------------------------------------------------------------------

  private mapTaskBudgetRow(r: Record<string, unknown>): TaskBudgetLedgerEntry {
    return {
      naturalKey: String(r.natural_key),
      taskType: String(r.task_type) as TaskBudgetType,
      personaId: String(r.persona_id),
      textAttempts: Number(r.text_attempts),
      embeddingAttempts: Number(r.embedding_attempts),
      inputTokens: Number(r.input_tokens),
      outputTokens: Number(r.output_tokens),
      retrievalTokens: Number(r.retrieval_tokens),
      contextItems: Number(r.context_items),
      costUsd: Number(r.cost_usd),
      exhausted: Number(r.exhausted) === 1,
      updatedAt: Number(r.updated_at),
    };
  }

  private mapDailyBudgetRow(r: Record<string, unknown>): DailyBudgetTotalEntry {
    return {
      dayDate: String(r.day_date),
      scopeKey: String(r.scope_key),
      textAttempts: Number(r.text_attempts),
      embeddingAttempts: Number(r.embedding_attempts),
      inputTokens: Number(r.input_tokens),
      outputTokens: Number(r.output_tokens),
      retrievalTokens: Number(r.retrieval_tokens),
      contextItems: Number(r.context_items),
      costUsd: Number(r.cost_usd),
      updatedAt: Number(r.updated_at),
    };
  }

  getTaskBudgetLedger(naturalKey: string): TaskBudgetLedgerEntry | null {
    const row = this.db
      .prepare(`SELECT * FROM task_budget_ledger WHERE natural_key = ?`)
      .get(naturalKey) as Record<string, unknown> | undefined;
    return row ? this.mapTaskBudgetRow(row) : null;
  }

  getDailyBudgetTotal(dayDate: string, scopeKey: string): DailyBudgetTotalEntry | null {
    const row = this.db
      .prepare(`SELECT * FROM daily_budget_totals WHERE day_date = ? AND scope_key = ?`)
      .get(dayDate, scopeKey) as Record<string, unknown> | undefined;
    return row ? this.mapDailyBudgetRow(row) : null;
  }

  tryConsumeTaskBudget(input: ConsumeTaskBudgetInput): ConsumeTaskBudgetResult {
    return this.runInTx(() => {
      const now = Date.now();
      const day = input.dayDate || dayString(now);
      const caps = TASK_BUDGET_CAPS[input.taskType];
      if (!caps) {
        return { allowed: false, reasonCode: "UNKNOWN_TASK_TYPE" };
      }

      const dText = input.delta.textAttempts ?? 0;
      const dEmb = input.delta.embeddingAttempts ?? 0;
      const dIn = input.delta.inputTokens ?? 0;
      const dOut = input.delta.outputTokens ?? 0;
      const dRet = input.delta.retrievalTokens ?? 0;
      const dCtx = input.delta.contextItems ?? 0;
      const dCost = input.delta.costUsd ?? 0;

      if (
        [dText, dEmb, dIn, dOut, dRet, dCtx, dCost].some(
          (v) => typeof v !== "number" || !Number.isFinite(v) || v < 0,
        )
      ) {
        return { allowed: false, reasonCode: "INVALID_BUDGET_DELTA" };
      }

      const existingRow = this.db
        .prepare(`SELECT * FROM task_budget_ledger WHERE natural_key = ?`)
        .get(input.naturalKey) as Record<string, unknown> | undefined;

      const current: TaskBudgetLedgerEntry = existingRow
        ? this.mapTaskBudgetRow(existingRow)
        : {
            naturalKey: input.naturalKey,
            taskType: input.taskType,
            personaId: input.personaId,
            textAttempts: 0,
            embeddingAttempts: 0,
            inputTokens: 0,
            outputTokens: 0,
            retrievalTokens: 0,
            contextItems: 0,
            costUsd: 0,
            exhausted: false,
            updatedAt: now,
          };

      if (current.exhausted) {
        return {
          allowed: false,
          reasonCode: "TASK_BUDGET_EXHAUSTED",
          ledger: current,
        };
      }

      const nextTask: TaskBudgetLedgerEntry = {
        ...current,
        textAttempts: current.textAttempts + dText,
        embeddingAttempts: current.embeddingAttempts + dEmb,
        inputTokens: current.inputTokens + dIn,
        outputTokens: current.outputTokens + dOut,
        retrievalTokens: current.retrievalTokens + dRet,
        contextItems: current.contextItems + dCtx,
        costUsd: current.costUsd + dCost,
        updatedAt: now,
      };

      const markTaskExhausted = (): TaskBudgetLedgerEntry => {
        this.db
          .prepare(
            `INSERT INTO task_budget_ledger (
              natural_key, task_type, persona_id, text_attempts, embedding_attempts,
              input_tokens, output_tokens, retrieval_tokens, context_items, cost_usd, exhausted, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
            ON CONFLICT(natural_key) DO UPDATE SET
              exhausted = 1,
              updated_at = excluded.updated_at`,
          )
          .run(
            current.naturalKey,
            current.taskType,
            current.personaId,
            current.textAttempts,
            current.embeddingAttempts,
            current.inputTokens,
            current.outputTokens,
            current.retrievalTokens,
            current.contextItems,
            current.costUsd,
            now,
          );
        return { ...current, exhausted: true, updatedAt: now };
      };

      // 1. Task lifetime caps (never reset across day boundaries)
      const taskDims: Array<[keyof TaskBudgetCaps, number, number]> = [
        ["textAttempts", nextTask.textAttempts, caps.textAttempts],
        ["embeddingAttempts", nextTask.embeddingAttempts, caps.embeddingAttempts],
        ["inputTokens", nextTask.inputTokens, caps.inputTokens],
        ["outputTokens", nextTask.outputTokens, caps.outputTokens],
        ["retrievalTokens", nextTask.retrievalTokens, caps.retrievalTokens],
        ["contextItems", nextTask.contextItems, caps.contextItems],
      ];
      for (const [dim, value, cap] of taskDims) {
        if (value > cap) {
          const exhaustedLedger = markTaskExhausted();
          return {
            allowed: false,
            reasonCode: `TASK_BUDGET_EXCEEDED:${dim}`,
            ledger: exhaustedLedger,
          };
        }
      }
      if (input.taskType === "recovery" && dCost > 0) {
        const exhaustedLedger = markTaskExhausted();
        return {
          allowed: false,
          reasonCode: "TASK_BUDGET_EXCEEDED:costUsd",
          ledger: exhaustedLedger,
        };
      }

      // 2. Actor/day caps (text <= 6, input <= 64000, output <= 8000)
      const actorScope = `actor:${input.personaId}`;
      const actorRow = this.db
        .prepare(`SELECT * FROM daily_budget_totals WHERE day_date = ? AND scope_key = ?`)
        .get(day, actorScope) as Record<string, unknown> | undefined;
      const actorCur: DailyBudgetTotalEntry = actorRow
        ? this.mapDailyBudgetRow(actorRow)
        : {
            dayDate: day,
            scopeKey: actorScope,
            textAttempts: 0,
            embeddingAttempts: 0,
            inputTokens: 0,
            outputTokens: 0,
            retrievalTokens: 0,
            contextItems: 0,
            costUsd: 0,
            updatedAt: now,
          };
      if (actorCur.textAttempts + dText > 6) {
        return {
          allowed: false,
          reasonCode: "ACTOR_DAILY_BUDGET_EXCEEDED:textAttempts",
          ledger: current,
          actorDaily: actorCur,
        };
      }
      if (actorCur.inputTokens + dIn > 64000) {
        return {
          allowed: false,
          reasonCode: "ACTOR_DAILY_BUDGET_EXCEEDED:inputTokens",
          ledger: current,
          actorDaily: actorCur,
        };
      }
      if (actorCur.outputTokens + dOut > 8000) {
        return {
          allowed: false,
          reasonCode: "ACTOR_DAILY_BUDGET_EXCEEDED:outputTokens",
          ledger: current,
          actorDaily: actorCur,
        };
      }

      // 3. World/day cap (text <= min(6 * activeActors, 20))
      let activeActors = input.activeActorsCount;
      if (activeActors === undefined) {
        const cntRow = this.db
          .prepare(`SELECT COUNT(*) AS cnt FROM actor_presence WHERE enabled = 1`)
          .get() as Record<string, unknown> | undefined;
        activeActors = Math.max(1, Number(cntRow?.cnt ?? 1));
      } else {
        activeActors = Math.max(0, Math.floor(activeActors));
      }
      const worldTextCap = Math.min(6 * activeActors, 20);
      const worldRow = this.db
        .prepare(`SELECT * FROM daily_budget_totals WHERE day_date = ? AND scope_key = 'world'`)
        .get(day) as Record<string, unknown> | undefined;
      const worldCur: DailyBudgetTotalEntry = worldRow
        ? this.mapDailyBudgetRow(worldRow)
        : {
            dayDate: day,
            scopeKey: "world",
            textAttempts: 0,
            embeddingAttempts: 0,
            inputTokens: 0,
            outputTokens: 0,
            retrievalTokens: 0,
            contextItems: 0,
            costUsd: 0,
            updatedAt: now,
          };
      if (worldCur.textAttempts + dText > worldTextCap) {
        return {
          allowed: false,
          reasonCode: "WORLD_DAILY_BUDGET_EXCEEDED:textAttempts",
          ledger: current,
          actorDaily: actorCur,
          worldDaily: worldCur,
        };
      }

      // Commit all three ledger rows atomically
      this.db
        .prepare(
          `INSERT INTO task_budget_ledger (
            natural_key, task_type, persona_id, text_attempts, embedding_attempts,
            input_tokens, output_tokens, retrieval_tokens, context_items, cost_usd, exhausted, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
          ON CONFLICT(natural_key) DO UPDATE SET
            text_attempts = excluded.text_attempts,
            embedding_attempts = excluded.embedding_attempts,
            input_tokens = excluded.input_tokens,
            output_tokens = excluded.output_tokens,
            retrieval_tokens = excluded.retrieval_tokens,
            context_items = excluded.context_items,
            cost_usd = excluded.cost_usd,
            updated_at = excluded.updated_at`,
        )
        .run(
          nextTask.naturalKey,
          nextTask.taskType,
          nextTask.personaId,
          nextTask.textAttempts,
          nextTask.embeddingAttempts,
          nextTask.inputTokens,
          nextTask.outputTokens,
          nextTask.retrievalTokens,
          nextTask.contextItems,
          nextTask.costUsd,
          now,
        );

      const upsertDaily = (cur: DailyBudgetTotalEntry): DailyBudgetTotalEntry => {
        const next: DailyBudgetTotalEntry = {
          dayDate: day,
          scopeKey: cur.scopeKey,
          textAttempts: cur.textAttempts + dText,
          embeddingAttempts: cur.embeddingAttempts + dEmb,
          inputTokens: cur.inputTokens + dIn,
          outputTokens: cur.outputTokens + dOut,
          retrievalTokens: cur.retrievalTokens + dRet,
          contextItems: cur.contextItems + dCtx,
          costUsd: cur.costUsd + dCost,
          updatedAt: now,
        };
        this.db
          .prepare(
            `INSERT INTO daily_budget_totals (
              day_date, scope_key, text_attempts, embedding_attempts,
              input_tokens, output_tokens, retrieval_tokens, context_items, cost_usd, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(day_date, scope_key) DO UPDATE SET
              text_attempts = excluded.text_attempts,
              embedding_attempts = excluded.embedding_attempts,
              input_tokens = excluded.input_tokens,
              output_tokens = excluded.output_tokens,
              retrieval_tokens = excluded.retrieval_tokens,
              context_items = excluded.context_items,
              cost_usd = excluded.cost_usd,
              updated_at = excluded.updated_at`,
          )
          .run(
            next.dayDate,
            next.scopeKey,
            next.textAttempts,
            next.embeddingAttempts,
            next.inputTokens,
            next.outputTokens,
            next.retrievalTokens,
            next.contextItems,
            next.costUsd,
            next.updatedAt,
          );
        return next;
      };

      const actorDaily = upsertDaily(actorCur);
      const worldDaily = upsertDaily(worldCur);

      return {
        allowed: true,
        reasonCode: "ADMITTED",
        ledger: nextTask,
        actorDaily,
        worldDaily,
      };
    });
  }

  // ---------------------------------------------------------------------------
  // S4-A Bilibili Observation Recording
  // ---------------------------------------------------------------------------

  recordBilibiliObservation(input: RecordBilibiliObservationInput): CommitReceipt {
    return this.runInTx(() => {
      const presence = this.ensurePresence(input.personaId);
      const actionId = `bilibili:${input.bvid}`;
      const payloadDigest = stableDigest({
        kind: "bilibili_observation",
        personaId: input.personaId,
        bvid: input.bvid,
        title: input.title,
        author: input.author,
        evidenceTier: input.evidenceTier,
        summary: input.summary,
      });

      const existingRow = this.db
        .prepare(`SELECT * FROM commit_receipts WHERE idempotency_key = ?`)
        .get(input.idempotencyKey) as Record<string, unknown> | undefined;
      if (existingRow) {
        if (String(existingRow.payload_digest) !== payloadDigest) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            actionId,
            "IDEMPOTENCY_PAYLOAD_CONFLICT",
            false,
          );
        }
        const stored = JSON.parse(String(existingRow.receipt_json)) as CommitReceipt;
        return { ...stored, replayed: true };
      }

      if (!presence.enabled) {
        return this.failReceipt(
          presence,
          input.idempotencyKey,
          actionId,
          "ACTOR_DISABLED_FAIL_CLOSED",
          false,
        );
      }

      if (this.isKillSwitchDisabled("bilibili_sense")) {
        return this.failReceipt(
          presence,
          input.idempotencyKey,
          actionId,
          "KILL_SWITCH_ACTIVE:bilibili_sense",
          false,
        );
      }

      if (
        input.expectedFactToken !== undefined &&
        input.expectedFactToken !== presence.factToken
      ) {
        return this.failReceipt(
          presence,
          input.idempotencyKey,
          actionId,
          "STALE_FACT_TOKEN",
          false,
        );
      }

      const now = Date.now();
      const nextToken = newToken("fact");
      const epistemicStatus: EpistemicStatus =
        input.evidenceTier === "frames" || input.evidenceTier === "audio_clip"
          ? "observed"
          : "reported";

      const cleanTitle = sanitizeBoundedNote(input.title, 120) || input.bvid;
      const cleanAuthor = sanitizeBoundedNote(input.author, 80) || "未知UP主";
      const cleanSummary = sanitizeBoundedNote(input.summary, 240) || cleanTitle;
      const statement = `[证据级别:${input.evidenceTier}] 《${cleanTitle}》（UP主：${cleanAuthor}）：${cleanSummary}`;
      const knowledge = this.upsertKnowledge(
        input.personaId,
        `bilibili:${input.bvid}`,
        statement,
        epistemicStatus,
        nextToken,
      );

      this.db
        .prepare(
          `UPDATE actor_presence SET fact_token = ?, updated_at = ? WHERE persona_id = ?`,
        )
        .run(nextToken, now, input.personaId);

      const eventSummary = `在 B站浏览《${cleanTitle}》（${input.bvid}，[证据级别:${input.evidenceTier}]）：${cleanSummary}`;
      const event: KernelCommittedEvent = {
        eventId: newToken("evt"),
        personaId: input.personaId,
        kind: "bilibili_sensed",
        summary: eventSummary,
        locationId: presence.currentLocationId,
        factToken: nextToken,
        authorityEpoch: presence.authorityEpoch,
        occurredAt: now,
      };
      this.db
        .prepare(
          `INSERT INTO committed_events (event_id, persona_id, kind, summary, location_id, fact_token, authority_epoch, activity_id, goal_id, occurred_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)`,
        )
        .run(
          event.eventId,
          event.personaId,
          event.kind,
          event.summary,
          event.locationId,
          event.factToken,
          event.authorityEpoch,
          event.occurredAt,
        );

      const dayDate = dayString(now);
      const naturalKey = `episode:${input.personaId}:${dayDate}:bilibili:${input.bvid}`;
      const surfaces = ["chat", "scene", "life_moment"];
      const existingEp = this.db
        .prepare(`SELECT * FROM shared_episodes WHERE natural_key = ?`)
        .get(naturalKey) as Record<string, unknown> | undefined;
      let episode: KernelSharedEpisode;
      if (existingEp) {
        this.db
          .prepare(
            `UPDATE shared_episodes SET summary = ?, fact_token = ?, updated_at = ? WHERE natural_key = ?`,
          )
          .run(eventSummary, nextToken, now, naturalKey);
        episode = {
          episodeId: String(existingEp.episode_id),
          naturalKey,
          personaId: input.personaId,
          dayDate,
          title: String(existingEp.title),
          summary: eventSummary,
          surfaces: JSON.parse(String(existingEp.surfaces_json)) as string[],
          factToken: nextToken,
          createdAt: Number(existingEp.created_at),
          updatedAt: now,
        };
      } else {
        episode = {
          episodeId: newToken("ep"),
          naturalKey,
          personaId: input.personaId,
          dayDate,
          title: `B站观察：${cleanTitle}`,
          summary: eventSummary,
          surfaces,
          factToken: nextToken,
          createdAt: now,
          updatedAt: now,
        };
        this.db
          .prepare(
            `INSERT INTO shared_episodes (episode_id, natural_key, persona_id, day_date, title, summary, surfaces_json, fact_token, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            episode.episodeId,
            episode.naturalKey,
            episode.personaId,
            episode.dayDate,
            episode.title,
            episode.summary,
            JSON.stringify(episode.surfaces),
            episode.factToken,
            episode.createdAt,
            episode.updatedAt,
          );
      }

      const receipt: CommitReceipt = {
        receiptId: newToken("rcpt"),
        personaId: input.personaId,
        idempotencyKey: input.idempotencyKey,
        actionId,
        accepted: true,
        replayed: false,
        reasonCode: "BILIBILI_OBSERVATION_COMMITTED",
        authorityDelta: 1,
        factToken: nextToken,
        authorityEpoch: presence.authorityEpoch,
        runtimeGeneration: presence.runtimeGeneration,
        forgedAttemptIgnored: false,
        event,
        episode,
        knowledge,
        createdAt: now,
      };
      this.saveReceipt(receipt, payloadDigest);
      this.queueInvalidation(input.personaId, nextToken, "recordBilibiliSensing");
      return receipt;
    });
  }

  // ---------------------------------------------------------------------------
  // S4-B Proactive Decision Plane
  // ---------------------------------------------------------------------------

  private mapProactivePreference(r: Record<string, unknown>): ProactivePreference {
    return {
      personaId: String(r.persona_id),
      category: String(r.category) as ProactiveCategory,
      enabled: Number(r.enabled) === 1,
      pausedUntilMs:
        r.paused_until_ms !== null && r.paused_until_ms !== undefined
          ? Number(r.paused_until_ms)
          : null,
      consecutiveUnanswered: Number(r.consecutive_unanswered),
      pauseReason: r.pause_reason ? String(r.pause_reason) : null,
      updatedAt: Number(r.updated_at),
    };
  }

  private ensureProactivePreferences(personaId: string): void {
    const now = Date.now();
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO proactive_preferences (
        persona_id, category, enabled, paused_until_ms, consecutive_unanswered, pause_reason, updated_at
      ) VALUES (?, ?, ?, NULL, 0, NULL, ?)
    `);
    for (const cat of PROACTIVE_CATEGORIES) {
      const defaultEnabled = cat === "social_chat" ? 0 : 1;
      stmt.run(personaId, cat, defaultEnabled, now);
    }
  }

  getProactivePreferences(personaId: string): ProactivePreference[] {
    this.ensureProactivePreferences(personaId);
    const rows = this.db
      .prepare(`SELECT * FROM proactive_preferences WHERE persona_id = ?`)
      .all(personaId) as Array<Record<string, unknown>>;
    const byCat = new Map<ProactiveCategory, ProactivePreference>();
    for (const r of rows) {
      const pref = this.mapProactivePreference(r);
      byCat.set(pref.category, pref);
    }
    return PROACTIVE_CATEGORIES.map((cat) => byCat.get(cat)!);
  }

  updateProactivePreference(
    personaId: string,
    category: ProactiveCategory,
    patch: { enabled?: boolean; pausedUntilMs?: number | null; pauseReason?: string },
  ): ProactivePreference {
    if (!PROACTIVE_CATEGORIES.includes(category)) {
      throw new Error(`Unknown proactive category: ${String(category)}`);
    }
    return this.runInTx(() => {
      const presence = this.ensurePresence(personaId);
      this.ensureProactivePreferences(personaId);
      const row = this.db
        .prepare(`SELECT * FROM proactive_preferences WHERE persona_id = ? AND category = ?`)
        .get(personaId, category) as Record<string, unknown>;
      const cur = this.mapProactivePreference(row);
      const now = Date.now();
      const nextEnabled = patch.enabled !== undefined ? patch.enabled : cur.enabled;
      const nextPausedUntil =
        patch.pausedUntilMs !== undefined ? patch.pausedUntilMs : cur.pausedUntilMs;
      const nextPauseReason =
        patch.pauseReason !== undefined
          ? patch.pauseReason
          : patch.enabled === true && (patch.pausedUntilMs === undefined || patch.pausedUntilMs === null)
            ? null
            : cur.pauseReason;

      this.db
        .prepare(
          `UPDATE proactive_preferences
           SET enabled = ?, paused_until_ms = ?, pause_reason = ?, updated_at = ?
           WHERE persona_id = ? AND category = ?`,
        )
        .run(
          nextEnabled ? 1 : 0,
          nextPausedUntil,
          nextPauseReason,
          now,
          personaId,
          category,
        );
      this.queueInvalidation(personaId, presence.factToken, "proactive_preference_updated");
      const updated = this.db
        .prepare(`SELECT * FROM proactive_preferences WHERE persona_id = ? AND category = ?`)
        .get(personaId, category) as Record<string, unknown>;
      return this.mapProactivePreference(updated);
    });
  }

  recordProactiveReplyOutcome(
    personaId: string,
    category: ProactiveCategory,
    outcome: ProactiveReplyOutcome,
    nowMs = Date.now(),
  ): ProactivePreference {
    if (!PROACTIVE_CATEGORIES.includes(category)) {
      throw new Error(`Unknown proactive category: ${String(category)}`);
    }
    return this.runInTx(() => {
      const presence = this.ensurePresence(personaId);
      this.ensureProactivePreferences(personaId);
      const row = this.db
        .prepare(`SELECT * FROM proactive_preferences WHERE persona_id = ? AND category = ?`)
        .get(personaId, category) as Record<string, unknown>;
      const cur = this.mapProactivePreference(row);

      let nextEnabled = cur.enabled;
      let nextConsecutive = cur.consecutiveUnanswered;
      let nextPausedUntil = cur.pausedUntilMs;
      let nextPauseReason = cur.pauseReason;

      if (outcome === "user_replied") {
        nextConsecutive = 0;
        if (cur.pauseReason === "consecutive_unanswered_7d") {
          nextPausedUntil = null;
          nextPauseReason = null;
        }
      } else if (outcome === "sent" || outcome === "unanswered") {
        nextConsecutive = cur.consecutiveUnanswered + 1;
        if (nextConsecutive >= 2) {
          nextPausedUntil = nowMs + 7 * 86_400_000;
          nextPauseReason = "consecutive_unanswered_7d";
        }
      } else if (outcome === "natural_unsubscribe") {
        nextEnabled = false;
        nextPauseReason = "user_natural_unsubscribe";
      }

      this.db
        .prepare(
          `UPDATE proactive_preferences
           SET enabled = ?, paused_until_ms = ?, consecutive_unanswered = ?, pause_reason = ?, updated_at = ?
           WHERE persona_id = ? AND category = ?`,
        )
        .run(
          nextEnabled ? 1 : 0,
          nextPausedUntil,
          nextConsecutive,
          nextPauseReason,
          nowMs,
          personaId,
          category,
        );
      this.queueInvalidation(personaId, presence.factToken, "proactive_outcome_recorded");
      const updated = this.db
        .prepare(`SELECT * FROM proactive_preferences WHERE persona_id = ? AND category = ?`)
        .get(personaId, category) as Record<string, unknown>;
      return this.mapProactivePreference(updated);
    });
  }

  evaluateAndRecordProactiveCandidates(
    personaId: string,
    options: EvaluateProactiveCandidatesOptions = {},
  ): EvaluateProactiveCandidatesResult {
    return this.runInTx(() => {
      const nowMs = options.nowMs ?? Date.now();
      const dayDate = dayString(nowMs);
      const shadowOnly = options.shadowOnly ?? false;
      const channelId = options.channelId ?? "qq";
      const isQuietHours = options.isQuietHours ?? false;
      const order = options.categoryOrder ?? [...PROACTIVE_CATEGORIES];

      const presence = this.ensurePresence(personaId);
      const prefs = this.getProactivePreferences(personaId);
      const prefByCat = new Map<ProactiveCategory, ProactivePreference>(
        prefs.map((p) => [p.category, p]),
      );

      const pendingProposals = this.listProposals(personaId)
        .filter((p) => p.status === "pending" || p.status === "rescheduled")
        .slice(0, 5);
      const todayEvents = this.listTodayCommittedEvents(personaId, nowMs).slice(0, 10);
      const activeGoals = this.listGoals(personaId)
        .filter((g) => g.status === "active")
        .slice(0, 5);

      interface RawCandidate {
        category: ProactiveCategory;
        sourceType: "proposal" | "goal" | "committed_event";
        sourceId: string;
        title: string;
        reason: string;
      }

      const rawCandidates: RawCandidate[] = [];
      for (const p of pendingProposals) {
        rawCandidates.push({
          category: "commitment_followup",
          sourceType: "proposal",
          sourceId: p.proposalId,
          title: p.title,
          reason: p.reason,
        });
      }
      for (const ev of todayEvents) {
        rawCandidates.push({
          category: "life_share",
          sourceType: "committed_event",
          sourceId: ev.eventId,
          title: ev.summary,
          reason: `今日事件(${ev.kind})`,
        });
      }
      for (const g of activeGoals) {
        rawCandidates.push({
          category: "thought_share",
          sourceType: "goal",
          sourceId: g.goalId,
          title: g.title,
          reason: `进行中目标(${g.progressCount}/${g.targetCount})`,
        });
      }

      if (rawCandidates.length === 0) {
        return {
          candidates: [],
          decisions: [],
          admittedCandidate: null,
          modelCallsRequired: 0,
        };
      }

      rawCandidates.sort((a, b) => {
        const ia = order.indexOf(a.category);
        const ib = order.indexOf(b.category);
        const rankA = ia === -1 ? order.length : ia;
        const rankB = ib === -1 ? order.length : ib;
        return rankA - rankB;
      });

      const candidates: ProactiveCandidateRecord[] = [];
      const decisions: NotificationDecisionRecord[] = [];
      let admittedCandidate: ProactiveCandidateRecord | null = null;
      let modelCallsRequired = 0;
      let persistedCount = 0;

      for (const raw of rawCandidates) {
        const sourceDigest = stableDigest({
          sourceType: raw.sourceType,
          sourceId: raw.sourceId,
          category: raw.category,
        }).slice(0, 16);
        const baseNaturalKey = `default|owner1|${personaId}|${raw.category}|${dayDate}|${sourceDigest}`;
        const businessNaturalKey = shadowOnly ? `shadow|${baseNaturalKey}` : baseNaturalKey;

        const existingDecision = this.db
          .prepare(`SELECT * FROM notification_decisions WHERE business_natural_key = ?`)
          .get(businessNaturalKey) as Record<string, unknown> | undefined;

        if (existingDecision) {
          const dedupCandidate: ProactiveCandidateRecord = {
            candidateId: String(existingDecision.candidate_id),
            personaId,
            category: raw.category,
            dayDate,
            sourceType: raw.sourceType,
            sourceId: raw.sourceId,
            sourceDigest,
            businessNaturalKey,
            title: raw.title,
            reason: raw.reason,
            status: "deduplicated",
            createdAt: nowMs,
          };
          candidates.push(dedupCandidate);
          decisions.push({
            decisionId: String(existingDecision.decision_id),
            candidateId: dedupCandidate.candidateId,
            personaId,
            category: raw.category,
            channelId,
            businessNaturalKey,
            decision: "deduplicate",
            reasonCode: "BUSINESS_NATURAL_KEY_DUPLICATE",
            requiresModelCall: false,
            shadowOnly: Number(existingDecision.shadow_only) === 1,
            createdAt: Number(existingDecision.created_at),
          });
          continue;
        }

        let decisionType: NotificationDecisionRecord["decision"] = "admit";
        let reasonCode = "ADMITTED";
        let candidateStatus: ProactiveCandidateRecord["status"] = "admitted";
        let requiresModelCall = true;

        const pref = prefByCat.get(raw.category);
        const isQqChannel = channelId === "qq" || channelId.startsWith("qq");

        if (!presence.enabled) {
          decisionType = "suppress";
          reasonCode = "ACTOR_DISABLED_FAIL_CLOSED";
          candidateStatus = "suppressed";
          requiresModelCall = false;
        } else if (this.isKillSwitchDisabled("proactive_candidate")) {
          decisionType = "suppress";
          reasonCode = "KILL_SWITCH_ACTIVE:proactive_candidate";
          candidateStatus = "suppressed";
          requiresModelCall = false;
        } else if (this.isKillSwitchDisabled("proactive_outbound")) {
          decisionType = "suppress";
          reasonCode = "KILL_SWITCH_ACTIVE:proactive_outbound";
          candidateStatus = "suppressed";
          requiresModelCall = false;
        } else if (isQqChannel && this.isKillSwitchDisabled("qq_proactive")) {
          decisionType = "suppress";
          reasonCode = "KILL_SWITCH_ACTIVE:qq_proactive";
          candidateStatus = "suppressed";
          requiresModelCall = false;
        } else if (isQuietHours) {
          decisionType = "suppress";
          reasonCode = "QUIET_HOURS_ACTIVE";
          candidateStatus = "suppressed";
          requiresModelCall = false;
        } else if (!pref || !pref.enabled) {
          decisionType = "suppress";
          reasonCode = pref?.pauseReason || "CATEGORY_DISABLED";
          candidateStatus = "suppressed";
          requiresModelCall = false;
        } else if (pref.pausedUntilMs !== null && pref.pausedUntilMs > nowMs) {
          decisionType = "suppress";
          reasonCode = pref.pauseReason || "CATEGORY_PAUSED";
          candidateStatus = "suppressed";
          requiresModelCall = false;
        } else if (shadowOnly) {
          decisionType = "shadow";
          reasonCode = "SHADOW_ONLY";
          candidateStatus = "shadow";
          requiresModelCall = false;
        } else if (admittedCandidate !== null) {
          decisionType = "suppress";
          reasonCode = "SINGLE_ADMISSION_CAP";
          candidateStatus = "suppressed";
          requiresModelCall = false;
        }

        const candidate: ProactiveCandidateRecord = {
          candidateId: newToken("cand"),
          personaId,
          category: raw.category,
          dayDate,
          sourceType: raw.sourceType,
          sourceId: raw.sourceId,
          sourceDigest,
          businessNaturalKey,
          title: raw.title,
          reason: raw.reason,
          status: candidateStatus,
          createdAt: nowMs,
        };
        const decision: NotificationDecisionRecord = {
          decisionId: newToken("ndec"),
          candidateId: candidate.candidateId,
          personaId,
          category: raw.category,
          channelId,
          businessNaturalKey,
          decision: decisionType,
          reasonCode,
          requiresModelCall,
          shadowOnly,
          createdAt: nowMs,
        };

        this.db
          .prepare(
            `INSERT INTO proactive_candidates (
              candidate_id, persona_id, category, day_date, source_type, source_id,
              source_digest, business_natural_key, title, reason, status, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            candidate.candidateId,
            candidate.personaId,
            candidate.category,
            candidate.dayDate,
            candidate.sourceType,
            candidate.sourceId,
            candidate.sourceDigest,
            candidate.businessNaturalKey,
            candidate.title,
            candidate.reason,
            candidate.status,
            candidate.createdAt,
          );

        this.db
          .prepare(
            `INSERT INTO notification_decisions (
              decision_id, candidate_id, persona_id, category, channel_id, business_natural_key,
              decision, reason_code, requires_model_call, shadow_only, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            decision.decisionId,
            decision.candidateId,
            decision.personaId,
            decision.category,
            decision.channelId,
            decision.businessNaturalKey,
            decision.decision,
            decision.reasonCode,
            decision.requiresModelCall ? 1 : 0,
            decision.shadowOnly ? 1 : 0,
            decision.createdAt,
          );

        persistedCount += 1;
        candidates.push(candidate);
        decisions.push(decision);
        if (decisionType === "admit") {
          admittedCandidate = candidate;
          modelCallsRequired += 1;
        }
      }

      if (persistedCount > 0) {
        this.queueInvalidation(personaId, presence.factToken, "evaluateProactiveCandidates");
      }

      return {
        candidates,
        decisions,
        admittedCandidate,
        modelCallsRequired,
      };
    });
  }

  listProactiveAudit(personaId: string, limit = 50): ProactiveAuditSnapshot {
    const preferences = this.getProactivePreferences(personaId);
    const boundedLimit = Math.max(1, Math.min(500, Math.floor(limit)));
    const candidateRows = this.db
      .prepare(
        `SELECT * FROM proactive_candidates WHERE persona_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?`,
      )
      .all(personaId, boundedLimit) as Array<Record<string, unknown>>;
    const decisionRows = this.db
      .prepare(
        `SELECT * FROM notification_decisions WHERE persona_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?`,
      )
      .all(personaId, boundedLimit) as Array<Record<string, unknown>>;

    return {
      preferences,
      candidates: candidateRows.map((r) => ({
        candidateId: String(r.candidate_id),
        personaId: String(r.persona_id),
        category: String(r.category) as ProactiveCategory,
        dayDate: String(r.day_date),
        sourceType: String(r.source_type) as ProactiveCandidateRecord["sourceType"],
        sourceId: String(r.source_id),
        sourceDigest: String(r.source_digest),
        businessNaturalKey: String(r.business_natural_key),
        title: String(r.title),
        reason: String(r.reason),
        status: String(r.status) as ProactiveCandidateRecord["status"],
        createdAt: Number(r.created_at),
      })),
      decisions: decisionRows.map((r) => ({
        decisionId: String(r.decision_id),
        candidateId: String(r.candidate_id),
        personaId: String(r.persona_id),
        category: String(r.category) as ProactiveCategory,
        channelId: String(r.channel_id),
        businessNaturalKey: String(r.business_natural_key),
        decision: String(r.decision) as NotificationDecisionRecord["decision"],
        reasonCode: String(r.reason_code),
        requiresModelCall: Number(r.requires_model_call) === 1,
        shadowOnly: Number(r.shadow_only) === 1,
        createdAt: Number(r.created_at),
      })),
    };
  }

  // ---------------------------------------------------------------------------
  // W8 Multi-Participant Fail-Closed Gate
  // ---------------------------------------------------------------------------

  requestMultiParticipantJointActivity(
    input: MultiParticipantJointActivityInput,
  ): MultiParticipantJointActivityResult {
    return requestMultiParticipantJointActivity(this, input);
  }
}

export function requestMultiParticipantJointActivity(
  _store: EmaBetaWorldKernelStore,
  input: MultiParticipantJointActivityInput,
): MultiParticipantJointActivityResult {
  if (input.w8Approved !== true) {
    return {
      accepted: false,
      reasonCode: "W8_MULTI_ACTOR_NOT_APPROVED",
      authorityDelta: 0,
      providerCalls: 0,
    };
  }
  return {
    accepted: false,
    reasonCode: "W8_NOT_IMPLEMENTED",
    authorityDelta: 0,
    providerCalls: 0,
  };
}
