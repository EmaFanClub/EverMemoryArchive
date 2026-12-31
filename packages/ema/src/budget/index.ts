/**
 * @prism-shadow/ema - Dual-Track Budget Ledger & Media Sense Authorization Gate
 *
 * Strictly isolates companion operational costs into two separate accounts:
 * 1. `essential` ("不得不做的事情"): foreground chat replies, D_0/D_1 memory & dream consolidation,
 *    and explicit user-requested media inspection/listening. Tracked transparently with soft warnings,
 *    NEVER blocked by leisure spending caps.
 * 2. `leisure` ("去 World 玩的事情"): autonomous social browsing, autonomous video keyframe watching,
 *    autonomous song-clip listening, and autonomous proactive outreach. Enforced by kernel-level
 *    hard daily/monthly USD caps, per-sense daily count caps, graceful L1 fallback, and scoped
 *    one-time user approval tickets.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { getLocalTimeParts } from "../activities/quiet-policy.js";
import {
  estimateMediaSenseCostUsd,
  validateBudgetPolicyConfig,
  type BudgetApprovalRequest,
  type BudgetAuthorizationDecision,
  type BudgetAuthorizationRequest,
  type BudgetSpendEntry,
  type BudgetSpendEntryInput,
  type DualTrackBudgetSummary,
  type EmaBudgetCategory,
  type EmaBudgetPolicyConfig,
  type EmaBudgetTrack,
  type EmaMediaModality,
  type MediaSenseCacheEntry,
  type TrackBreakdown,
} from "./pricing-policy.js";

export * from "./pricing-policy.js";

const LEISURE_HOLD_PREFIX = "bud_leisure_";

function getLocalMonthBoundsMs(nowMs: number, timeZone: string): { monthStartMs: number; monthEndMs: number } {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parseParts = (ts: number) => {
    const parts = formatter.formatToParts(new Date(ts));
    const pick = (t: string) => Number.parseInt(parts.find((p) => p.type === t)?.value || "0", 10);
    return {
      year: pick("year"),
      month: pick("month"),
      day: pick("day"),
      hour: pick("hour") % 24,
      minute: pick("minute"),
      second: pick("second"),
    };
  };
  const resolveMidnight = (year: number, month: number, day: number): number => {
    const targetUtcAsWall = Date.UTC(year, month - 1, day, 0, 0, 0, 0);
    let guess = targetUtcAsWall;
    for (let i = 0; i < 4; i++) {
      const obs = parseParts(guess);
      const obsAsUtc = Date.UTC(obs.year, obs.month - 1, obs.day, obs.hour, obs.minute, obs.second, 0);
      const diff = obsAsUtc - targetUtcAsWall;
      if (diff === 0) break;
      guess -= diff;
    }
    return guess;
  };
  const cur = parseParts(nowMs);
  const monthStartMs = resolveMidnight(cur.year, cur.month, 1);
  const nextYear = cur.month === 12 ? cur.year + 1 : cur.year;
  const nextMonth = cur.month === 12 ? 1 : cur.month + 1;
  const monthEndMs = resolveMidnight(nextYear, nextMonth, 1);
  return { monthStartMs, monthEndMs };
}

function openBudgetDb(dbPath: string): DatabaseSync {
  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS budget_policy (
      subject TEXT PRIMARY KEY,
      overrides TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS budget_ledger (
      id TEXT PRIMARY KEY,
      created_at_ms INTEGER NOT NULL,
      track TEXT NOT NULL,
      category TEXT NOT NULL,
      world TEXT,
      item_id TEXT,
      modality TEXT,
      provider TEXT,
      model TEXT,
      prompt_tokens INTEGER NOT NULL DEFAULT 0,
      response_tokens INTEGER NOT NULL DEFAULT 0,
      audio_seconds INTEGER NOT NULL DEFAULT 0,
      frame_count INTEGER NOT NULL DEFAULT 0,
      cost_usd REAL NOT NULL DEFAULT 0,
      summary TEXT NOT NULL DEFAULT '',
      trigger TEXT NOT NULL DEFAULT 'user_request'
    );
    CREATE INDEX IF NOT EXISTS idx_budget_ledger_track_time
      ON budget_ledger(track, created_at_ms DESC);

    CREATE TABLE IF NOT EXISTS budget_approvals (
      id TEXT PRIMARY KEY,
      created_at_ms INTEGER NOT NULL,
      updated_at_ms INTEGER NOT NULL,
      expires_at_ms INTEGER NOT NULL,
      status TEXT NOT NULL,
      track TEXT NOT NULL,
      category TEXT NOT NULL,
      world TEXT NOT NULL,
      item_id TEXT NOT NULL,
      modality TEXT NOT NULL,
      estimated_usd REAL NOT NULL DEFAULT 0,
      reason TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_budget_approvals_lookup
      ON budget_approvals(world, item_id, modality, status, expires_at_ms);

    CREATE TABLE IF NOT EXISTS media_sense_cache (
      world TEXT NOT NULL,
      item_id TEXT NOT NULL,
      modality TEXT NOT NULL,
      created_at_ms INTEGER NOT NULL,
      updated_at_ms INTEGER NOT NULL,
      provider TEXT NOT NULL DEFAULT '',
      model TEXT NOT NULL DEFAULT '',
      cost_usd REAL NOT NULL DEFAULT 0,
      payload_json TEXT NOT NULL,
      PRIMARY KEY (world, item_id, modality)
    );
  `);
  } catch (err) {
    try {
      db.close();
    } catch {}
    throw err;
  }
  return db;
}

export class EmaBudgetLedger {
  public readonly dbPath: string;
  private readonly db: DatabaseSync;
  private readonly clockNow: () => number;
  private closed = false;

  readonly subject: string;

  constructor(dbPath: string, options?: { now?: () => number; subject?: string }) {
    this.subject = options?.subject ?? "";
    this.dbPath = dbPath;
    this.db = openBudgetDb(dbPath);
    this.clockNow = options?.now ?? (() => Date.now());
  }

  now(): number {
    return this.clockNow();
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new Error("EmaBudgetLedger is closed.");
    }
  }

  // Host defaults remain live for fields the owner has not changed. The ledger
  // belongs to one companion; a re-published identity must not inherit spending permission.
  policy(defaults?: Partial<EmaBudgetPolicyConfig>): EmaBudgetPolicyConfig {
    this.assertOpen();
    const row = this.db.prepare("SELECT overrides FROM budget_policy WHERE subject=?")
      .get(this.subject) as { overrides: string } | undefined;
    return validateBudgetPolicyConfig(row ? { ...defaults, ...JSON.parse(row.overrides) } : defaults);
  }

  updatePolicy(patch: Partial<EmaBudgetPolicyConfig>): boolean {
    this.assertOpen();
    // Config parsing tolerates old values. A user edit must never silently
    // substitute a default cap, advance the reset clock or erase another edit.
    const fields = Object.entries(patch);
    const normalized = validateBudgetPolicyConfig(patch);
    if (!fields.length || fields.some(([key, value]) =>
      key === "timeZone" || !Object.hasOwn(normalized, key) ||
      value !== normalized[key as keyof EmaBudgetPolicyConfig] ||
      (typeof value === "string" && value.length > 128)))
      throw Error("Invalid budget policy.");
    const result = this.db.prepare(`INSERT INTO budget_policy(subject, overrides) VALUES (?, ?)
      ON CONFLICT(subject) DO UPDATE SET overrides=json_patch(overrides, excluded.overrides)
      WHERE overrides <> json_patch(overrides, excluded.overrides)`)
      .run(this.subject, JSON.stringify(patch));
    return result.changes !== 0;
  }

  recordSpend(input: BudgetSpendEntryInput): BudgetSpendEntry {
    this.assertOpen();
    const createdAtMs =
      typeof input.createdAtMs === "number" && Number.isFinite(input.createdAtMs)
        ? Math.floor(input.createdAtMs)
        : this.clockNow();
    const id = `bud_${createdAtMs}_${crypto.randomBytes(3).toString("hex")}`;
    return this.insertSpend(id, createdAtMs, input);
  }

  private insertSpend(id: string, createdAtMs: number, input: BudgetSpendEntryInput): BudgetSpendEntry {
    const costUsd =
      typeof input.costUsd === "number" && Number.isFinite(input.costUsd) && input.costUsd >= 0
        ? Number(input.costUsd.toFixed(6))
        : 0;
    const entry: BudgetSpendEntry = {
      id,
      createdAtMs,
      track: input.track,
      category: input.category,
      world: input.world ?? null,
      itemId: input.itemId ?? null,
      modality: input.modality ?? null,
      provider: input.provider ?? null,
      model: input.model ?? null,
      promptTokens: Math.max(0, Math.round(input.promptTokens ?? 0)),
      responseTokens: Math.max(0, Math.round(input.responseTokens ?? 0)),
      audioSeconds: Math.max(0, Math.round(input.audioSeconds ?? 0)),
      frameCount: Math.max(0, Math.round(input.frameCount ?? 0)),
      costUsd,
      summary: (input.summary || "").trim().slice(0, 240),
      trigger: input.trigger || "user_request",
    };

    this.db
      .prepare(
        `INSERT INTO budget_ledger (
          id, created_at_ms, track, category, world, item_id, modality,
          provider, model, prompt_tokens, response_tokens, audio_seconds,
          frame_count, cost_usd, summary, trigger
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        entry.id,
        entry.createdAtMs,
        entry.track,
        entry.category,
        entry.world ?? null,
        entry.itemId ?? null,
        entry.modality ?? null,
        entry.provider ?? null,
        entry.model ?? null,
        entry.promptTokens ?? 0,
        entry.responseTokens ?? 0,
        entry.audioSeconds ?? 0,
        entry.frameCount ?? 0,
        entry.costUsd,
        entry.summary ?? "",
        entry.trigger ?? "user_request",
      );
    return entry;
  }

  /** Charge the full bound before dispatch. A crash leaves that charge in the ordinary ledger. */
  reserveLeisure(
    policy: Partial<EmaBudgetPolicyConfig> | undefined,
    holdUsd: number,
    provider: string,
    model: string,
    world: string | null,
  ): string | undefined {
    this.assertOpen();
    // An explicit null means the Actor has no mounted residence.
    if ((world !== null && !world) || !Number.isFinite(holdUsd) || holdUsd <= 0) return;
    // Never round a reservation down to the ledger's six-place precision.
    const costUsd = Math.ceil(holdUsd * 1_000_000) / 1_000_000;
    const source = { track: "leisure", category: "world_proactive", world: world ?? undefined, trigger: "idle_wakeup" } as const;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const nowMs = this.clockNow();
      const gate = authorizeBudgetSpend({ ...source, estimatedUsd: costUsd, nowMs }, policy, this);
      let id: string | undefined;
      if (gate.allow) {
        id = LEISURE_HOLD_PREFIX + crypto.randomUUID();
        this.insertSpend(id, nowMs, { ...source, provider, model, costUsd, summary: "自主活动 · 预留" });
      }
      this.db.exec("COMMIT");
      return id;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  /** Only a confirmed, nonempty usage report can consume a leisure hold, once. */
  settleLeisure(id: string, actualUsd: number, prompt: number, output: number, world: string | null): void {
    this.assertOpen();
    if ((world !== null && !world) || !id.startsWith(LEISURE_HOLD_PREFIX) || !Number.isFinite(actualUsd) || actualUsd <= 0 ||
        !Number.isSafeInteger(prompt) || prompt < 0 || !Number.isSafeInteger(output) || output < 0 ||
        prompt + output === 0) return;
    const costUsd = Number(actualUsd.toFixed(6));
    if (!costUsd) return;
    this.db.prepare(
      `UPDATE budget_ledger SET cost_usd = ?, prompt_tokens = ?, response_tokens = ?, summary = '自主活动 · 已结算'
       WHERE id = ? AND track = 'leisure' AND category = 'world_proactive' AND world IS ?
         AND trigger = 'idle_wakeup' AND prompt_tokens = 0 AND response_tokens = 0`,
    ).run(costUsd, prompt, output, id, world);
  }

  getCachedMediaSense(
    world: string,
    itemId: string,
    modality: EmaMediaModality,
    maxAgeMs = 7 * 24 * 3600_000,
    nowMs = this.clockNow(),
  ): MediaSenseCacheEntry | null {
    this.assertOpen();
    const row = this.db
      .prepare(
        `SELECT * FROM media_sense_cache
         WHERE world = ? AND item_id = ? AND modality = ?`,
      )
      .get(world, itemId, modality) as Record<string, any> | undefined;
    if (!row) return null;
    if (nowMs - Number(row.updated_at_ms) > maxAgeMs) return null;
    try {
      return {
        world: String(row.world),
        itemId: String(row.item_id),
        modality: row.modality as EmaMediaModality,
        createdAtMs: Number(row.created_at_ms),
        updatedAtMs: Number(row.updated_at_ms),
        provider: String(row.provider || ""),
        model: String(row.model || ""),
        costUsd: Number(row.cost_usd || 0),
        payload: JSON.parse(String(row.payload_json || "{}")) as Record<string, unknown>,
      };
    } catch {
      return null;
    }
  }

  putCachedMediaSense(input: {
    world: string;
    itemId: string;
    modality: EmaMediaModality;
    provider?: string;
    model?: string;
    costUsd?: number;
    payload: Record<string, unknown>;
    nowMs?: number;
  }): void {
    this.assertOpen();
    const nowMs = input.nowMs ?? this.clockNow();
    this.db
      .prepare(
        `INSERT INTO media_sense_cache (
          world, item_id, modality, created_at_ms, updated_at_ms,
          provider, model, cost_usd, payload_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(world, item_id, modality) DO UPDATE SET
          updated_at_ms = excluded.updated_at_ms,
          provider = excluded.provider,
          model = excluded.model,
          cost_usd = excluded.cost_usd,
          payload_json = excluded.payload_json`,
      )
      .run(
        input.world,
        input.itemId,
        input.modality,
        nowMs,
        nowMs,
        input.provider || "",
        input.model || "",
        Number((input.costUsd ?? 0).toFixed(6)),
        JSON.stringify(input.payload),
      );
  }

  createApprovalRequest(input: {
    track: EmaBudgetTrack;
    category: EmaBudgetCategory;
    world: string;
    itemId: string;
    modality: EmaMediaModality;
    estimatedUsd: number;
    reason: string;
    title?: string;
    note?: string;
    ttlMs?: number;
    nowMs?: number;
  }): BudgetApprovalRequest {
    this.assertOpen();
    const nowMs = input.nowMs ?? this.clockNow();
    const ttlMs = Math.max(60_000, Math.min(24 * 3600_000, input.ttlMs ?? 2 * 3600_000));
    const existing = this.db
      .prepare(
        `SELECT * FROM budget_approvals
         WHERE world = ? AND item_id = ? AND modality = ? AND status = 'pending' AND expires_at_ms > ?
         ORDER BY created_at_ms DESC LIMIT 1`,
      )
      .get(input.world, input.itemId, input.modality, nowMs) as Record<string, any> | undefined;
    if (existing) {
      return mapApprovalRow(existing);
    }

    const req: BudgetApprovalRequest = {
      id: `apr_${nowMs}_${crypto.randomBytes(3).toString("hex")}`,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
      expiresAtMs: nowMs + ttlMs,
      status: "pending",
      track: input.track,
      category: input.category,
      world: input.world,
      itemId: input.itemId,
      modality: input.modality,
      estimatedUsd: Number(Math.max(0, input.estimatedUsd).toFixed(6)),
      reason: input.reason,
      title: (input.title || input.itemId).slice(0, 120),
      note: (input.note || "").slice(0, 240),
    };
    this.db
      .prepare(
        `INSERT INTO budget_approvals (
          id, created_at_ms, updated_at_ms, expires_at_ms, status,
          track, category, world, item_id, modality, estimated_usd,
          reason, title, note
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        req.id,
        req.createdAtMs,
        req.updatedAtMs,
        req.expiresAtMs,
        req.status,
        req.track,
        req.category,
        req.world,
        req.itemId,
        req.modality,
        req.estimatedUsd,
        req.reason,
        req.title,
        req.note,
      );
    return req;
  }

  resolveApproval(
    id: string,
    decision: "approved" | "denied",
    nowMs = this.clockNow(),
    note?: string,
  ): BudgetApprovalRequest | null {
    this.assertOpen();
    const minApprovedExpiry = nowMs + 2 * 3600_000;
    const updated = this.db
      .prepare(
        `UPDATE budget_approvals
         SET status = ?,
             updated_at_ms = ?,
             expires_at_ms = CASE WHEN ? = 'approved' THEN MAX(expires_at_ms, ?) ELSE expires_at_ms END,
             note = COALESCE(?, note)
         WHERE id = ? AND status = 'pending' AND expires_at_ms > ?
         RETURNING *`,
      )
      .get(
        decision,
        nowMs,
        decision,
        minApprovedExpiry,
        note !== undefined ? note.slice(0, 240) : null,
        id,
        nowMs,
      ) as Record<string, any> | undefined;
    if (!updated) return null;
    return mapApprovalRow(updated);
  }

  consumeActiveApproval(
    world: string,
    itemId: string,
    modality: EmaMediaModality,
    nowMs = this.clockNow(),
  ): BudgetApprovalRequest | null {
    this.assertOpen();
    const consumed = this.db
      .prepare(
        `UPDATE budget_approvals
         SET status = 'consumed', updated_at_ms = ?
         WHERE id = (
           SELECT id FROM budget_approvals
           WHERE world = ? AND item_id = ? AND modality = ? AND status = 'approved' AND expires_at_ms > ?
           ORDER BY updated_at_ms DESC LIMIT 1
         ) AND status = 'approved'
         RETURNING *`,
      )
      .get(nowMs, world, itemId, modality, nowMs) as Record<string, any> | undefined;
    if (!consumed) return null;
    return mapApprovalRow(consumed);
  }

  findActiveApproval(
    world: string,
    itemId: string,
    modality: EmaMediaModality,
    nowMs = this.clockNow(),
  ): BudgetApprovalRequest | null {
    this.assertOpen();
    const row = this.db
      .prepare(
        `SELECT * FROM budget_approvals
         WHERE world = ? AND item_id = ? AND modality = ? AND status = 'approved' AND expires_at_ms > ?
         ORDER BY updated_at_ms DESC LIMIT 1`,
      )
      .get(world, itemId, modality, nowMs) as Record<string, any> | undefined;
    return row ? mapApprovalRow(row) : null;
  }

  listPendingApprovals(nowMs = this.clockNow(), limit = 20): BudgetApprovalRequest[] {
    this.assertOpen();
    const rows = this.db
      .prepare(
        `SELECT * FROM budget_approvals
         WHERE status = 'pending' AND expires_at_ms > ?
         ORDER BY created_at_ms DESC LIMIT ?`,
      )
      .all(nowMs, Math.max(1, Math.min(100, limit))) as Array<Record<string, any>>;
    return rows.map(mapApprovalRow);
  }

  listRecentEntries(limit = 30): BudgetSpendEntry[] {
    this.assertOpen();
    const rows = this.db
      .prepare(`SELECT * FROM budget_ledger ORDER BY created_at_ms DESC LIMIT ?`)
      .all(Math.max(1, Math.min(200, limit))) as Array<Record<string, any>>;
    return rows.map((r) => ({
      id: String(r.id),
      createdAtMs: Number(r.created_at_ms),
      track: r.track as EmaBudgetTrack,
      category: r.category as EmaBudgetCategory,
      world: r.world ? String(r.world) : null,
      itemId: r.item_id ? String(r.item_id) : null,
      modality: r.modality ? (r.modality as EmaMediaModality) : null,
      provider: r.provider ? String(r.provider) : null,
      model: r.model ? String(r.model) : null,
      promptTokens: Number(r.prompt_tokens || 0),
      responseTokens: Number(r.response_tokens || 0),
      audioSeconds: Number(r.audio_seconds || 0),
      frameCount: Number(r.frame_count || 0),
      costUsd: Number(r.cost_usd || 0),
      summary: String(r.summary || ""),
      trigger: (r.trigger || "user_request") as BudgetSpendEntry["trigger"],
    }));
  }

  getSummary(
    policyInput?: Partial<EmaBudgetPolicyConfig>,
    nowMs = this.clockNow(),
  ): DualTrackBudgetSummary {
    this.assertOpen();
    const policy = this.policy(policyInput);
    const { dayStartMs, dayEndMs } = getLocalTimeParts(nowMs, policy.timeZone);
    const { monthStartMs, monthEndMs } = getLocalMonthBoundsMs(nowMs, policy.timeZone);

    const queryBreakdown = (track: EmaBudgetTrack, startMs: number, endMs: number): TrackBreakdown[] => {
      const rows = this.db
        .prepare(
          `SELECT category, COUNT(*) AS cnt, COALESCE(SUM(cost_usd), 0) AS total
           FROM budget_ledger
           WHERE track = ? AND created_at_ms >= ? AND created_at_ms < ?
           GROUP BY category
           ORDER BY total DESC`,
        )
        .all(track, startMs, endMs) as Array<{ category: string; cnt: number; total: number }>;
      return rows.map((r) => ({
        category: String(r.category),
        count: Number(r.cnt || 0),
        costUsd: Number(Number(r.total || 0).toFixed(6)),
      }));
    };

    const sumTrack = (rows: TrackBreakdown[]): number =>
      Number(rows.reduce((acc, r) => acc + r.costUsd, 0).toFixed(6));

    const essTodayBreakdown = queryBreakdown("essential", dayStartMs, dayEndMs);
    const essMonthBreakdown = queryBreakdown("essential", monthStartMs, monthEndMs);
    const leisTodayBreakdown = queryBreakdown("leisure", dayStartMs, dayEndMs);
    const leisMonthBreakdown = queryBreakdown("leisure", monthStartMs, monthEndMs);

    const essTodayUsd = sumTrack(essTodayBreakdown);
    const essMonthUsd = sumTrack(essMonthBreakdown);
    const leisTodayUsd = sumTrack(leisTodayBreakdown);
    const leisMonthUsd = sumTrack(leisMonthBreakdown);

    const senseRow = this.db
      .prepare(
        `SELECT
           SUM(CASE WHEN modality = 'frames' THEN 1 ELSE 0 END) AS watch_cnt,
           SUM(CASE WHEN modality IN ('audio_clip', 'audio_full') THEN 1 ELSE 0 END) AS listen_cnt,
           COALESCE(SUM(CASE WHEN modality IN ('audio_clip', 'audio_full') THEN audio_seconds ELSE 0 END), 0) AS listen_sec
         FROM budget_ledger
         WHERE track = 'leisure' AND created_at_ms >= ? AND created_at_ms < ?`,
      )
      .get(dayStartMs, dayEndMs) as { watch_cnt?: number; listen_cnt?: number; listen_sec?: number };

    const cacheRow = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM media_sense_cache`)
      .get() as { cnt?: number };

    const pct = (used: number, limit: number): number =>
      limit <= 0 ? (used > 0 ? 100 : 0) : Math.min(100, Math.round((used / limit) * 1000) / 10);

    return {
      nowMs,
      policy,
      essential: {
        todayUsd: essTodayUsd,
        monthUsd: essMonthUsd,
        dailyWarnUsd: policy.essentialDailyWarnUsd,
        monthlyWarnUsd: policy.essentialMonthlyWarnUsd,
        dailyWarnTriggered: policy.essentialDailyWarnUsd > 0 && essTodayUsd >= policy.essentialDailyWarnUsd,
        monthlyWarnTriggered: policy.essentialMonthlyWarnUsd > 0 && essMonthUsd >= policy.essentialMonthlyWarnUsd,
        todayPercent: pct(essTodayUsd, policy.essentialDailyWarnUsd),
        monthPercent: pct(essMonthUsd, policy.essentialMonthlyWarnUsd),
        todayBreakdown: essTodayBreakdown,
        monthBreakdown: essMonthBreakdown,
      },
      leisure: {
        todayUsd: leisTodayUsd,
        monthUsd: leisMonthUsd,
        dailyCapUsd: policy.leisureDailyCapUsd,
        monthlyCapUsd: policy.leisureMonthlyCapUsd,
        dailyRemainingUsd: Number(Math.max(0, policy.leisureDailyCapUsd - leisTodayUsd).toFixed(6)),
        monthlyRemainingUsd: Number(Math.max(0, policy.leisureMonthlyCapUsd - leisMonthUsd).toFixed(6)),
        dailyPercent: pct(leisTodayUsd, policy.leisureDailyCapUsd),
        monthPercent: pct(leisMonthUsd, policy.leisureMonthlyCapUsd),
        dailyCapped: leisTodayUsd >= policy.leisureDailyCapUsd,
        monthlyCapped: leisMonthUsd >= policy.leisureMonthlyCapUsd,
        watchFramesToday: Number(senseRow?.watch_cnt || 0),
        maxWatchFramesPerDay: policy.maxWatchFramesPerDay,
        listenClipsToday: Number(senseRow?.listen_cnt || 0),
        maxListenClipsPerDay: policy.maxListenClipsPerDay,
        listenSecondsToday: Number(senseRow?.listen_sec || 0),
        todayBreakdown: leisTodayBreakdown,
        monthBreakdown: leisMonthBreakdown,
      },
      estimatedUnitCosts: {
        inspectTextUsd: estimateMediaSenseCostUsd({ modality: "metadata_only" }),
        watchFramesUsd: estimateMediaSenseCostUsd({
          modality: "frames",
          modelId: policy.visionModel,
          frameCount: policy.maxFramesPerWatch,
        }),
        listenClip45sUsd: estimateMediaSenseCostUsd({
          modality: "audio_clip",
          modelId: policy.audioModel,
          audioSeconds: 45,
        }),
        listenFull240sUsd: estimateMediaSenseCostUsd({
          modality: "audio_full",
          modelId: policy.audioModel,
          audioSeconds: 240,
        }),
      },
      recentEntries: this.listRecentEntries(30),
      pendingApprovals: this.listPendingApprovals(nowMs, 20),
      cacheCount: Number(cacheRow?.cnt || 0),
    };
  }

  close(): void {
    if (!this.closed) {
      this.closed = true;
      this.db.close();
    }
  }
}

function mapApprovalRow(r: Record<string, any>): BudgetApprovalRequest {
  return {
    id: String(r.id),
    createdAtMs: Number(r.created_at_ms),
    updatedAtMs: Number(r.updated_at_ms),
    expiresAtMs: Number(r.expires_at_ms),
    status: r.status as BudgetApprovalRequest["status"],
    track: r.track as EmaBudgetTrack,
    category: r.category as EmaBudgetCategory,
    world: String(r.world),
    itemId: String(r.item_id),
    modality: r.modality as EmaMediaModality,
    estimatedUsd: Number(r.estimated_usd || 0),
    reason: String(r.reason || ""),
    title: String(r.title || ""),
    note: String(r.note || ""),
  };
}

/**
 * Kernel-level dual-track budget authorization gate.
 * - `essential` track NEVER blocks (only emits soft warnings when warn thresholds are crossed).
 * - `leisure` track enforces hard daily/monthly USD caps, per-sense daily count caps,
 *   `text_only` mode, `ask_before_heavy` confirmation threshold, and scoped approval tickets.
 */
export function authorizeBudgetSpend(
  request: BudgetAuthorizationRequest,
  policyInput: Partial<EmaBudgetPolicyConfig> | undefined,
  ledger: EmaBudgetLedger,
): BudgetAuthorizationDecision {
  const nowMs = request.nowMs ?? ledger.now();
  const modality = request.modality ?? "metadata_only";
  const estimatedUsd = Number(Math.max(0, request.estimatedUsd).toFixed(6));

  // 1. Cache hit -> always free & allowed!
  if (request.world && request.itemId && request.modality) {
    const cached = ledger.getCachedMediaSense(request.world, request.itemId, request.modality, undefined, nowMs);
    if (cached) {
      return {
        allow: true,
        cached: true,
        reason: "cache_hit",
        estimatedUsd: 0,
      };
    }
  }

  const summary = ledger.getSummary(policyInput, nowMs);
  const { policy } = summary;

  // 2. Essential track ("不得不做的事情"): ALWAYS allowed; soft warning only!
  if (request.track === "essential") {
    let warning: string | undefined;
    if (
      policy.essentialDailyWarnUsd > 0 &&
      summary.essential.todayUsd + estimatedUsd >= policy.essentialDailyWarnUsd
    ) {
      warning = "essential_daily_warn";
    } else if (
      policy.essentialMonthlyWarnUsd > 0 &&
      summary.essential.monthUsd + estimatedUsd >= policy.essentialMonthlyWarnUsd
    ) {
      warning = "essential_monthly_warn";
    }
    return {
      allow: true,
      reason: "essential_allowed",
      ...(warning ? { warning } : {}),
      estimatedUsd,
    };
  }

  // 3. Leisure track ("去 World 玩的事情"): check scoped one-time approval ticket first.
  if (request.world && request.itemId && request.modality) {
    const activeTicket = ledger.findActiveApproval(request.world, request.itemId, request.modality, nowMs);
    if (activeTicket) {
      return {
        allow: true,
        reason: "approved_ticket",
        usedApprovalId: activeTicket.id,
        estimatedUsd,
      };
    }
  }

  // 4. `text_only` mode blocks multimodal frames/audio on leisure track.
  if (policy.mode === "text_only" && modality !== "metadata_only") {
    return {
      allow: false,
      reason: "policy_text_only",
      fallbackModality: "metadata_only",
      canRequestApproval: true,
      estimatedUsd,
    };
  }

  // 5. Autonomous full-length audio requires explicit user approval or user_request.
  if (modality === "audio_full" && request.trigger !== "user_request") {
    return {
      allow: false,
      reason: "leisure_full_audio_requires_approval",
      requiresApproval: true,
      canRequestApproval: true,
      fallbackModality: "audio_clip",
      estimatedUsd,
    };
  }

  // 6. Per-sense daily count caps on leisure track.
  if (
    modality === "frames" &&
    summary.leisure.watchFramesToday >= policy.maxWatchFramesPerDay
  ) {
    return {
      allow: false,
      reason: `leisure_watch_count_cap:${summary.leisure.watchFramesToday}/${policy.maxWatchFramesPerDay}`,
      fallbackModality: "metadata_only",
      canRequestApproval: true,
      estimatedUsd,
    };
  }

  if (
    (modality === "audio_clip" || modality === "audio_full") &&
    summary.leisure.listenClipsToday >= policy.maxListenClipsPerDay
  ) {
    return {
      allow: false,
      reason: `leisure_listen_count_cap:${summary.leisure.listenClipsToday}/${policy.maxListenClipsPerDay}`,
      fallbackModality: "metadata_only",
      canRequestApproval: true,
      estimatedUsd,
    };
  }

  // 7. Hard daily & monthly USD caps on leisure track.
  if (summary.leisure.todayUsd + estimatedUsd > policy.leisureDailyCapUsd + 1e-9) {
    return {
      allow: false,
      reason: `leisure_daily_cap_reached:${summary.leisure.todayUsd.toFixed(4)}/${policy.leisureDailyCapUsd.toFixed(4)}`,
      fallbackModality: "metadata_only",
      requiresApproval: policy.mode === "ask_before_heavy",
      canRequestApproval: true,
      estimatedUsd,
    };
  }

  if (summary.leisure.monthUsd + estimatedUsd > policy.leisureMonthlyCapUsd + 1e-9) {
    return {
      allow: false,
      reason: `leisure_monthly_cap_reached:${summary.leisure.monthUsd.toFixed(4)}/${policy.leisureMonthlyCapUsd.toFixed(4)}`,
      fallbackModality: "metadata_only",
      requiresApproval: policy.mode === "ask_before_heavy",
      canRequestApproval: true,
      estimatedUsd,
    };
  }

  // 8. `ask_before_heavy` single-call threshold check.
  if (
    policy.mode === "ask_before_heavy" &&
    modality !== "metadata_only" &&
    estimatedUsd > policy.confirmThresholdUsd
  ) {
    return {
      allow: false,
      reason: `confirm_threshold_exceeded:${estimatedUsd.toFixed(4)}>${policy.confirmThresholdUsd.toFixed(4)}`,
      requiresApproval: true,
      canRequestApproval: true,
      fallbackModality: "metadata_only",
      estimatedUsd,
    };
  }

  return {
    allow: true,
    reason: "leisure_allowed",
    estimatedUsd,
  };
}
