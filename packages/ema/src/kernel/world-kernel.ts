import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export type EpistemicStatus = "observed" | "reported" | "unknown";
export type ActorPosture = "idle" | "reading" | "resting" | "walking" | "organizing";
export type GoalStatus = "active" | "paused" | "achieved" | "abandoned";
export type ProposalStatus = "pending" | "accepted" | "rejected" | "rescheduled";
export type ActivityStatus = "planned" | "completed" | "partial" | "cancelled" | "needs_attention";
export type GuardAttemptStatus = "leased" | "completed" | "failed" | "delivery_unknown";

export interface WorldPlace {
  placeId: string;
  name: string;
  kind: string;
  description: string;
  isPrivate: boolean;
  connections: string[];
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
  kind: "move" | "activity" | "rest" | "no_action";
  label: string;
  targetLocationId?: string;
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

function dayString(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export class EmaBetaWorldKernelStore {
  private readonly db: DatabaseSync;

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
    this.seedDefaultPlaces();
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

  private runInTx<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE;");
    try {
      const result = fn();
      this.db.exec("COMMIT;");
      return result;
    } catch (err) {
      try {
        this.db.exec("ROLLBACK;");
      } catch {
        // ignore rollback error
      }
      throw err;
    }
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
    this.ensurePresence(input.personaId);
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
    return goal;
  }

  setGoalStatus(personaId: string, goalId: string, status: GoalStatus): KernelGoal | null {
    const now = Date.now();
    this.db
      .prepare(`UPDATE s3_goals SET status = ?, updated_at = ? WHERE persona_id = ? AND goal_id = ?`)
      .run(status, now, personaId, goalId);
    const row = this.db
      .prepare(`SELECT * FROM s3_goals WHERE persona_id = ? AND goal_id = ?`)
      .get(personaId, goalId) as Record<string, unknown> | undefined;
    return row ? this.mapGoal(row) : null;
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
    this.ensurePresence(input.personaId);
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
    return proposal;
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
      return { proposal: { ...existing, status: "rejected", updatedAt: now } };
    }
    if (input.decision === "reschedule") {
      const note = input.rescheduledNote?.trim() || "稍后再约时间";
      this.db
        .prepare(
          `UPDATE s3_proposals SET status = 'rescheduled', rescheduled_note = ?, updated_at = ? WHERE proposal_id = ?`,
        )
        .run(note, now, existing.proposalId);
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
    }
    const updatedRow = this.db
      .prepare(`SELECT * FROM s3_proposals WHERE proposal_id = ?`)
      .get(existing.proposalId) as Record<string, unknown>;
    return { proposal: this.mapProposal(updatedRow), receipt };
  }

  computeDecisionOpportunity(personaId: string): DecisionOpportunity {
    const presence = this.ensurePresence(personaId);
    const currentLocation =
      this.getPlace(presence.currentLocationId) ?? this.listPlaces()[0]!;
    const allowed: AllowedTransition[] = [];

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
          (!input.targetLocationId || t.targetLocationId === input.targetLocationId),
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
        return receipt;
      }

      let nextLocationId = presence.currentLocationId;
      let nextPosture: ActorPosture = presence.posture;
      let eventKind = "activity_completed";
      let summary = input.note?.trim() || matched.label;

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
      } else {
        const meta = ACTIVITY_META[matched.actionId];
        nextPosture = meta?.posture ?? "idle";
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
        createdAt: now,
      };
      this.saveReceipt(receipt, payloadDigest);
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
    const recentEvents = (
      this.db
        .prepare(
          `SELECT * FROM committed_events WHERE persona_id = ? ORDER BY occurred_at DESC LIMIT 20`,
        )
        .all(personaId) as Array<Record<string, unknown>>
    ).map((r) => ({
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
    }));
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
    const recentEvents = snap.recentEvents
      .slice(0, 5)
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
      `  <Location id="${snap.opportunity.currentLocation.placeId}">${snap.opportunity.currentLocation.name}</Location>`,
      `  <Posture>${snap.presence.posture}</Posture>`,
      `  <ActorEnabled>${snap.presence.enabled ? "true" : "false"}</ActorEnabled>`,
      `  <ActiveGoals>${activeGoals || "无"}</ActiveGoals>`,
      `  <RecentCommittedEvents>${recentEvents || "暂无已提交事件"}</RecentCommittedEvents>`,
      `  <PendingProposals>${pendingProposals || "无"}</PendingProposals>`,
      "  <EpistemicBoundary>禁止把未观察到的地点、未接受的 Proposal 或主观想法表述为已发生的现实事实。</EpistemicBoundary>",
      "</KernelRealityManifest>",
    ].join("\n");
  }
}
