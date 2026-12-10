import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  EmaBetaWorldKernelStore,
  KILL_SWITCH_KEYS,
  PROACTIVE_CATEGORIES,
  inspectLegacyEjsonSnapshot,
  type EmaGlobalConfig,
  type GoalStatus,
  type KillSwitchKey,
  type ProactiveCategory,
  type SharedWorldHub,
} from "@prism-shadow/EverMemoryArchive";
import {
  assertSafeId,
  getAgentStateDir,
  toErrorMessage,
  type UseEmaRuntimeOptions,
  type WorkbenchHost,
  type WorkbenchRequest,
  type WorkbenchResponse,
} from "../shared.js";
import {
  ACTOR_DISABLED_BANNER,
  getPersona,
  listPersonas,
  resolveTargetPersonaId,
  stripActorDisabledBanner,
  createPersona,
  updatePersonaProfile,
} from "../services/persona-store.js";
import { getPersonaChatState, writeChatSessionAtomic } from "../services/chat-session.js";
import {
  runAutonomousWorldCycle,
  triggerProactiveWorldShare,
  type AutonomousWorldChoiceInput,
} from "../services/autonomous-life.js";
import {
  runBilibiliSensingTurn,
  type BilibiliSenseMode,
  type BilibiliSensingFixtureItem,
} from "../services/bilibili-sensing.js";
const kernelStores = new Map<string, EmaBetaWorldKernelStore>();

const WORLD_SCENE_MAP_ID_RE = /^[a-z0-9-]+$/;
const WORLD_SCENE_FURNITURE_ID_RE = /^[a-zA-Z0-9_-]+$/;

export function resolveWorldAssetsRoot(): string | null {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 8; i++) {
    const pkgPath = path.join(dir, "package.json");
    const assetsDir = path.join(dir, "world-assets");
    if (fs.existsSync(pkgPath) && fs.existsSync(assetsDir)) {
      try {
        if (fs.statSync(assetsDir).isDirectory()) {
          return assetsDir;
        }
      } catch {
        // continue walking
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

function readJsonFile<T = unknown>(filePath: string): T {
  return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
}

export function syncActorDisabledMarkers(
  safePid: string,
  enabled: boolean,
  globalCfg: EmaGlobalConfig,
): void {
  const agentStateDir = getAgentStateDir(safePid, globalCfg);
  const disabledLockPath = path.join(agentStateDir, ".ema_disabled");
  const agentsMdPath = path.join(agentStateDir, "AGENTS.md");

  if (!enabled) {
    fs.mkdirSync(agentStateDir, { recursive: true });
    fs.writeFileSync(
      disabledLockPath,
      JSON.stringify(
        {
          personaId: safePid,
          disabled: true,
          updatedAt: new Date().toISOString(),
        },
        null,
        2,
      ),
      "utf8",
    );
    const existing = fs.existsSync(agentsMdPath) ? fs.readFileSync(agentsMdPath, "utf8") : "";
    const cleaned = stripActorDisabledBanner(existing);
    const nextAgentsMd = cleaned
      ? `${ACTOR_DISABLED_BANNER}\n\n${cleaned}`
      : `${ACTOR_DISABLED_BANNER}\n`;
    fs.writeFileSync(agentsMdPath, nextAgentsMd, "utf8");
  } else {
    if (fs.existsSync(disabledLockPath)) {
      fs.rmSync(disabledLockPath, { force: true });
    }
    if (fs.existsSync(agentsMdPath)) {
      const existing = fs.readFileSync(agentsMdPath, "utf8");
      const cleaned = stripActorDisabledBanner(existing);
      if (cleaned !== existing) {
        fs.writeFileSync(agentsMdPath, cleaned, "utf8");
      }
    }
  }
}

export function getOrCreateKernelStore(globalCfg: EmaGlobalConfig): EmaBetaWorldKernelStore {
  const dbPath = path.resolve(path.join(globalCfg.world.dataDir, "world-kernel.sqlite"));
  const existing = kernelStores.get(dbPath);
  if (existing) return existing;
  const created = new EmaBetaWorldKernelStore(dbPath);
  kernelStores.set(dbPath, created);
  return created;
}

export function closeAllKernelStores(): void {
  for (const store of kernelStores.values()) {
    try {
      store.close();
    } catch {
      // ignore close failures on shutdown
    }
  }
  kernelStores.clear();
}

export interface KernelWorldRouteContext {
  req: WorkbenchRequest;
  routePath: string;
  personasDir: string;
  globalCfg: EmaGlobalConfig;
  host?: WorkbenchHost;
  runtime?: UseEmaRuntimeOptions;
  worldHub?: SharedWorldHub;
}

export async function handleKernelWorldRoute(
  ctx: KernelWorldRouteContext,
): Promise<WorkbenchResponse | null> {
  const { req, routePath, personasDir, globalCfg, host, runtime, worldHub } = ctx;
  if (!routePath.startsWith("/kernel")) return null;

  const store = getOrCreateKernelStore(globalCfg);

  if (req.method === "GET" && routePath === "/kernel/snapshot") {
    const personaId = resolveTargetPersonaId(req.query?.id, personasDir);
    if (!personaId) {
      return {
        status: 200,
        body: {
          ok: true,
          personaId: null,
          places: store.listPlaces(),
          snapshot: null,
          revision: store.getRevision(),
          killSwitches: store.getKillSwitches(),
        },
      };
    }
    const safePid = assertSafeId(personaId, "personaId");
    return {
      status: 200,
      body: {
        ok: true,
        personaId: safePid,
        snapshot: store.getSnapshot(safePid),
        revision: store.getRevision(),
        killSwitches: store.getKillSwitches(),
        proactivePreferences: store.getProactivePreferences(safePid),
      },
    };
  }

  if (req.method === "POST" && routePath === "/kernel/intent") {
    const body = (req.body || {}) as {
      id?: string;
      personaId?: string;
      actionId?: string;
      targetLocationId?: string;
      goalId?: string;
      proposalId?: string;
      idempotencyKey?: string;
      expectedFactToken?: string;
      expectedGeneration?: number;
      note?: string;
      forgedOutcome?: unknown;
      forgedRetryAt?: unknown;
    };
    const personaId = resolveTargetPersonaId(body.id || body.personaId, personasDir);
    if (!personaId) return { status: 400, body: { error: "personaId is required." } };
    if (!body.actionId || !body.expectedFactToken || !body.idempotencyKey) {
      return {
        status: 400,
        body: { error: "actionId, expectedFactToken, and idempotencyKey are required." },
      };
    }
    const safePid = assertSafeId(personaId, "personaId");
    const receipt = store.submitIntent({
      personaId: safePid,
      actionId: body.actionId.trim(),
      targetLocationId: body.targetLocationId?.trim() || undefined,
      goalId: body.goalId?.trim() || undefined,
      proposalId: body.proposalId?.trim() || undefined,
      idempotencyKey: body.idempotencyKey.trim(),
      expectedFactToken: body.expectedFactToken.trim(),
      expectedGeneration: body.expectedGeneration,
      note: body.note?.trim() || undefined,
      forgedOutcome: body.forgedOutcome,
      forgedRetryAt: body.forgedRetryAt,
    });
    return {
      status: receipt.accepted ? 200 : 409,
      body: {
        ok: receipt.accepted,
        receipt,
        snapshot: store.getSnapshot(safePid),
      },
    };
  }

  if (req.method === "POST" && routePath === "/kernel/actor-enabled") {
    const body = (req.body || {}) as { id?: string; personaId?: string; enabled?: boolean };
    const personaId = resolveTargetPersonaId(body.id || body.personaId, personasDir);
    if (!personaId) return { status: 400, body: { error: "personaId is required." } };
    if (typeof body.enabled !== "boolean") {
      return { status: 400, body: { error: "enabled boolean is required." } };
    }
    const safePid = assertSafeId(personaId, "personaId");
    const presence = store.setActorEnabled(safePid, body.enabled);
    syncActorDisabledMarkers(safePid, body.enabled, globalCfg);
    return {
      status: 200,
      body: {
        ok: true,
        presence,
        snapshot: store.getSnapshot(safePid),
      },
    };
  }

  if (req.method === "POST" && routePath === "/kernel/autonomous-cycle") {
    const body = (req.body || {}) as {
      id?: string;
      personaId?: string;
      cycleKey?: string;
      explicitChoices?: AutonomousWorldChoiceInput[];
      provider?: string;
      modelId?: string;
      projectId?: string;
    };
    const personaId = resolveTargetPersonaId(body.id || body.personaId, personasDir);
    if (!personaId) return { status: 400, body: { error: "personaId is required." } };
    const safePid = assertSafeId(personaId, "personaId");
    try {
      const result = await runAutonomousWorldCycle(safePid, {
        personasDir,
        globalCfg,
        runtime,
        host,
        provider: body.provider,
        modelId: body.modelId,
        projectId: body.projectId,
        cycleKey: body.cycleKey,
        explicitChoices: body.explicitChoices,
      });
      return {
        status: result.ok ? 200 : 409,
        body: {
          ...result,
          ...(result.ok ? {} : { error: result.reasonCode || "invalid_model_choice" }),
        },
      };
    } catch (err) {
      const msg = toErrorMessage(err);
      const status = msg.includes("KILL_SWITCH_ACTIVE")
        ? 403
        : msg.includes("ACTOR_DISABLED_FAIL_CLOSED") || msg.includes("EXECUTION_GUARD_BLOCKED")
          ? 409
          : 500;
      return { status, body: { ok: false, error: msg } };
    }
  }

  if (req.method === "POST" && routePath === "/kernel/kill-switch") {
    const body = (req.body || {}) as { key?: string; disabled?: boolean };
    const key = typeof body.key === "string" ? body.key.trim() : "";
    if (!KILL_SWITCH_KEYS.includes(key as KillSwitchKey) || typeof body.disabled !== "boolean") {
      return {
        status: 400,
        body: { error: "Valid kill-switch key and boolean disabled are required." },
      };
    }
    const killSwitches = store.setKillSwitch(key as KillSwitchKey, body.disabled);
    return {
      status: 200,
      body: {
        ok: true,
        key,
        disabled: body.disabled,
        killSwitches,
        revision: store.getRevision(),
      },
    };
  }

  if (req.method === "POST" && routePath === "/kernel/bilibili-sense") {
    const body = (req.body || {}) as {
      id?: string;
      personaId?: string;
      keyword?: string;
      bvid?: string;
      mode?: BilibiliSenseMode;
      trigger?: "user_request" | "idle_wakeup" | "manual_test";
      idempotencyKey?: string;
      naturalKey?: string;
      fixtureItem?: BilibiliSensingFixtureItem;
    };
    const personaId = resolveTargetPersonaId(body.id || body.personaId, personasDir);
    if (!personaId) return { status: 400, body: { error: "personaId is required." } };
    const safePid = assertSafeId(personaId, "personaId");
    try {
      const result = await runBilibiliSensingTurn(safePid, {
        personasDir,
        globalCfg,
        runtime,
        worldHub: worldHub ?? runtime?.worldHub,
        keyword: body.keyword,
        bvid: body.bvid,
        mode: body.mode,
        trigger: body.trigger,
        idempotencyKey: body.idempotencyKey,
        naturalKey: body.naturalKey,
        fixtureItem: body.fixtureItem,
      });
      if (result.status === "actor_disabled") {
        return {
          status: 409,
          body: { error: "ACTOR_DISABLED_FAIL_CLOSED", ...result },
        };
      }
      if (result.status === "kill_switch_blocked") {
        return {
          status: 403,
          body: { error: result.reason || "KILL_SWITCH_ACTIVE:bilibili_sense", ...result },
        };
      }
      return {
        status: 200,
        body: { ...result },
      };
    } catch (err) {
      return { status: 500, body: { ok: false, error: toErrorMessage(err) } };
    }
  }

  if (req.method === "POST" && routePath === "/kernel/proactive-preferences") {
    const body = (req.body || {}) as {
      id?: string;
      personaId?: string;
      category?: ProactiveCategory;
      enabled?: boolean;
      pausedUntilMs?: number | null;
      pauseReason?: string;
    };
    const personaId = resolveTargetPersonaId(body.id || body.personaId, personasDir);
    if (!personaId) return { status: 400, body: { error: "personaId is required." } };
    if (!body.category || !PROACTIVE_CATEGORIES.includes(body.category)) {
      return { status: 400, body: { error: "Valid proactive category is required." } };
    }
    const safePid = assertSafeId(personaId, "personaId");
    const preference = store.updateProactivePreference(safePid, body.category, {
      enabled: body.enabled,
      pausedUntilMs: body.pausedUntilMs,
      pauseReason: body.pauseReason,
    });
    return {
      status: 200,
      body: {
        ok: true,
        preference,
        proactivePreferences: store.getProactivePreferences(safePid),
      },
    };
  }

  if (req.method === "GET" && routePath === "/kernel/proactive-audit") {
    const personaId = resolveTargetPersonaId(req.query?.id, personasDir);
    if (!personaId) return { status: 400, body: { error: "personaId is required." } };
    const safePid = assertSafeId(personaId, "personaId");
    const rawLimit = Number(req.query?.limit);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : 50;
    const audit = store.listProactiveAudit(safePid, limit);
    return {
      status: 200,
      body: {
        ok: true,
        personaId: safePid,
        ...audit,
        audit,
      },
    };
  }

  if (req.method === "POST" && routePath === "/kernel/proactive-share") {
    const body = (req.body || {}) as {
      id?: string;
      personaId?: string;
      channelId?: string;
      force?: boolean;
      naturalKey?: string;
      explicitMessage?: string;
      shadowOnly?: boolean;
      isQuietHours?: boolean;
      nowMs?: number;
      provider?: string;
      modelId?: string;
      projectId?: string;
    };
    const personaId = resolveTargetPersonaId(body.id || body.personaId, personasDir);
    if (!personaId) return { status: 400, body: { error: "personaId is required." } };
    const safePid = assertSafeId(personaId, "personaId");
    try {
      const result = await triggerProactiveWorldShare(safePid, {
        personasDir,
        globalCfg,
        runtime,
        worldHub: worldHub ?? runtime?.worldHub,
        host,
        provider: body.provider,
        modelId: body.modelId,
        projectId: body.projectId,
        channelId: body.channelId,
        force: body.force,
        naturalKey: body.naturalKey,
        explicitMessage: body.explicitMessage,
        shadowOnly: body.shadowOnly,
        isQuietHours: body.isQuietHours,
        nowMs: body.nowMs,
      });
      if (result.status === "abstained" && result.reason === "actor_disabled") {
        return {
          status: 409,
          body: { ok: false, error: "ACTOR_DISABLED_FAIL_CLOSED", ...result },
        };
      }
      return {
        status: 200,
        body: {
          ok: result.status === "delivered" || result.status === "shadow",
          ...result,
        },
      };
    } catch (err) {
      return { status: 500, body: { ok: false, error: toErrorMessage(err) } };
    }
  }

  if (req.method === "POST" && routePath === "/kernel/goals") {
    const body = (req.body || {}) as {
      id?: string;
      personaId?: string;
      title?: string;
      category?: string;
      targetCount?: number;
    };
    const personaId = resolveTargetPersonaId(body.id || body.personaId, personasDir);
    if (!personaId) return { status: 400, body: { error: "personaId is required." } };
    if (!body.title?.trim()) return { status: 400, body: { error: "title is required." } };
    const safePid = assertSafeId(personaId, "personaId");
    const goal = store.createGoal({
      personaId: safePid,
      title: body.title,
      category: body.category,
      targetCount: body.targetCount,
    });
    return { status: 200, body: { ok: true, goal, snapshot: store.getSnapshot(safePid) } };
  }

  if (req.method === "POST" && routePath === "/kernel/goals/status") {
    const body = (req.body || {}) as {
      id?: string;
      personaId?: string;
      goalId?: string;
      status?: GoalStatus;
    };
    const personaId = resolveTargetPersonaId(body.id || body.personaId, personasDir);
    if (!personaId || !body.goalId || !body.status) {
      return { status: 400, body: { error: "personaId, goalId, and status are required." } };
    }
    const safePid = assertSafeId(personaId, "personaId");
    const goal = store.setGoalStatus(safePid, body.goalId, body.status);
    if (!goal) return { status: 404, body: { error: "Goal not found." } };
    return { status: 200, body: { ok: true, goal, snapshot: store.getSnapshot(safePid) } };
  }

  if (req.method === "POST" && routePath === "/kernel/proposals") {
    const body = (req.body || {}) as {
      id?: string;
      personaId?: string;
      title?: string;
      suggestedActionId?: string;
      targetLocationId?: string;
      reason?: string;
    };
    const personaId = resolveTargetPersonaId(body.id || body.personaId, personasDir);
    if (!personaId || !body.title?.trim() || !body.suggestedActionId?.trim()) {
      return {
        status: 400,
        body: { error: "personaId, title, and suggestedActionId are required." },
      };
    }
    const safePid = assertSafeId(personaId, "personaId");
    const proposal = store.createProposal({
      personaId: safePid,
      title: body.title,
      suggestedActionId: body.suggestedActionId,
      targetLocationId: body.targetLocationId,
      reason: body.reason,
    });
    return { status: 200, body: { ok: true, proposal, snapshot: store.getSnapshot(safePid) } };
  }

  if (req.method === "POST" && routePath === "/kernel/proposals/respond") {
    const body = (req.body || {}) as {
      id?: string;
      personaId?: string;
      proposalId?: string;
      decision?: "accept" | "reject" | "reschedule";
      rescheduledNote?: string;
      idempotencyKey?: string;
    };
    const personaId = resolveTargetPersonaId(body.id || body.personaId, personasDir);
    if (!personaId || !body.proposalId || !body.decision) {
      return {
        status: 400,
        body: { error: "personaId, proposalId, and decision are required." },
      };
    }
    const safePid = assertSafeId(personaId, "personaId");
    try {
      const outcome = store.respondProposal({
        personaId: safePid,
        proposalId: body.proposalId,
        decision: body.decision,
        rescheduledNote: body.rescheduledNote,
        idempotencyKey: body.idempotencyKey,
      });
      return {
        status: 200,
        body: { ok: true, ...outcome, snapshot: store.getSnapshot(safePid) },
      };
    } catch (err) {
      return { status: 409, body: { error: toErrorMessage(err) } };
    }
  }

  if (req.method === "POST" && routePath === "/kernel/import-legacy-preview") {
    const body = (req.body || {}) as { snapshotPath?: string; actorId?: number };
    if (!body.snapshotPath?.trim()) {
      return { status: 400, body: { error: "snapshotPath is required." } };
    }
    try {
      const summary = inspectLegacyEjsonSnapshot(body.snapshotPath.trim(), body.actorId ?? 1);
      return {
        status: 200,
        body: {
          ok: true,
          summary: {
            actorId: summary.actorId,
            name: summary.name,
            enabled: summary.enabled,
            messageCount: summary.messageCount,
            shortTermMemories: summary.shortTermMemories,
            longTermMemories: summary.longTermMemories,
          },
        },
      };
    } catch (err) {
      return { status: 400, body: { error: toErrorMessage(err) } };
    }
  }

  if (req.method === "POST" && routePath === "/kernel/import-legacy-apply") {
    const body = (req.body || {}) as {
      snapshotPath?: string;
      actorId?: number;
      targetPersonaId?: string;
    };
    if (!body.snapshotPath?.trim()) {
      return { status: 400, body: { error: "snapshotPath is required." } };
    }
    try {
      const summary = inspectLegacyEjsonSnapshot(body.snapshotPath.trim(), body.actorId ?? 1);
      const targetId = assertSafeId(
        (body.targetPersonaId || `legacy_${summary.name.toLowerCase().replace(/[^a-z0-9_-]+/g, "_")}`).trim(),
        "personaId",
      );
      if (!getPersona(targetId, personasDir, globalCfg)) {
        createPersona(
          {
            id: targetId,
            name: summary.name,
            owner: "主人",
          },
          personasDir,
          globalCfg,
        );
      }
      if (summary.memories.length > 0) {
        updatePersonaProfile(
          {
            id: targetId,
            displayName: `${summary.name} (导入副本)`,
            summary: summary.memories.slice(0, 6).join("；"),
          },
          personasDir,
          globalCfg,
        );
      }
      const chat = getPersonaChatState(targetId, personasDir);
      if (summary.messages.length > 0) {
        chat.messages = summary.messages.map((m, i) => ({
          id: `legacy_msg_${i + 1}`,
          role: m.role === "user" ? "user" : "companion",
          speaker: m.role === "user" ? "player" : targetId,
          text: m.text,
          at: new Date(m.timestamp ?? Date.now()).toISOString(),
        }));
        chat.updatedAt = new Date().toISOString();
        writeChatSessionAtomic(path.join(personasDir, targetId), chat);
      }
      // Preserve source disabled boundary (`enabled=false` stays disabled).
      const presence = store.setActorEnabled(targetId, summary.enabled);
      syncActorDisabledMarkers(targetId, summary.enabled, globalCfg);
      for (let i = 0; i < Math.min(8, summary.memories.length); i++) {
        store.upsertKnowledge(
          targetId,
          `legacy:memory:${i + 1}`,
          summary.memories[i],
          "reported",
          `snapshot:actor:${summary.actorId}`,
        );
      }
      return {
        status: 200,
        body: {
          ok: true,
          personaId: targetId,
          importedMessages: summary.messages.length,
          importedMemories: summary.memories.length,
          presence,
          personas: listPersonas(personasDir),
        },
      };
    } catch (err) {
      return { status: 400, body: { error: toErrorMessage(err) } };
    }
  }

  if (req.method === "GET" && routePath === "/kernel/world-scene") {
    const rawMap = typeof req.query?.map === "string" ? req.query.map.trim() : "";
    const mapId = rawMap || "living";
    if (!WORLD_SCENE_MAP_ID_RE.test(mapId)) {
      return { status: 400, body: { ok: false, error: "Invalid mapId." } };
    }
    const assetsRoot = resolveWorldAssetsRoot();
    if (!assetsRoot) {
      return { status: 404, body: { ok: false, error: "World assets directory not found." } };
    }
    const realAssetsRoot = fs.realpathSync(assetsRoot);
    const mapsIndexPath = path.join(realAssetsRoot, "maps", "index.json");
    const mapsIndex = fs.existsSync(mapsIndexPath)
      ? readJsonFile<{ maps?: Array<{ id?: unknown }> } & Record<string, unknown>>(mapsIndexPath)
      : { maps: [] };
    const allowedMapIds = new Set(
      (Array.isArray(mapsIndex.maps) ? mapsIndex.maps : [])
        .map((m) => (m && typeof m.id === "string" ? m.id : ""))
        .filter(Boolean),
    );
    if (!allowedMapIds.has(mapId)) {
      return { status: 404, body: { ok: false, error: `Map '${mapId}' not in index.` } };
    }
    const mapDir = path.join(realAssetsRoot, "maps", mapId);
    const scenePath = path.join(mapDir, "scene.json");
    const backgroundPath = path.join(mapDir, "background.json");
    if (!fs.existsSync(scenePath) || !fs.existsSync(backgroundPath)) {
      return { status: 404, body: { ok: false, error: `Map '${mapId}' not found.` } };
    }
    const realMapDir = fs.realpathSync(mapDir);
    if (!realMapDir.startsWith(realAssetsRoot + path.sep)) {
      return { status: 403, body: { ok: false, error: "Forbidden map directory." } };
    }
    const scene = readJsonFile<Record<string, unknown>>(scenePath);
    const background = readJsonFile<Record<string, unknown>>(backgroundPath);

    const furnitureIds = Array.isArray(scene.furniture) ? scene.furniture : [];
    const furniture: unknown[] = [];
    for (const fid of furnitureIds) {
      if (typeof fid !== "string" || !WORLD_SCENE_FURNITURE_ID_RE.test(fid)) continue;
      const fPath = path.join(mapDir, "furniture", `${fid}.json`);
      if (fs.existsSync(fPath)) {
        furniture.push(readJsonFile(fPath));
      }
    }

    const packDir = path.join(realAssetsRoot, "packs", "bigfish-adult");
    const petPath = path.join(packDir, "pet.json");
    const animationsPath = path.join(packDir, "animations.json");
    const pet = fs.existsSync(petPath) ? readJsonFile(petPath) : null;
    const animations = fs.existsSync(animationsPath) ? readJsonFile(animationsPath) : [];

    const actionsDir = path.join(packDir, "actions");
    const actions: Record<string, unknown> = {};
    if (fs.existsSync(actionsDir)) {
      try {
        if (fs.statSync(actionsDir).isDirectory()) {
          for (const entry of fs.readdirSync(actionsDir).sort()) {
            if (!entry.endsWith(".json") || entry === "index.json") continue;
            const actionId = entry.slice(0, -".json".length);
            actions[actionId] = readJsonFile(path.join(actionsDir, entry));
          }
        }
      } catch {
        // ignore actions directory read errors
      }
    }

    return {
      status: 200,
      body: {
        ok: true,
        mapsIndex,
        mapId,
        scene,
        background,
        furniture,
        pet,
        animations,
        actions,
      },
    };
  }

  if (req.method === "POST" && routePath === "/kernel/move-to") {
    const body = (req.body || {}) as {
      id?: string;
      personaId?: string;
      targetLocationId?: string;
    };
    const personaId = resolveTargetPersonaId(body.id || body.personaId, personasDir);
    if (!personaId) return { status: 400, body: { ok: false, error: "personaId is required." } };
    const targetLocationId =
      typeof body.targetLocationId === "string" ? body.targetLocationId.trim() : "";
    if (!targetLocationId) {
      return { status: 400, body: { ok: false, error: "targetLocationId is required." } };
    }
    const safePid = assertSafeId(personaId, "personaId");
    const initialSnapshot = store.getSnapshot(safePid);
    if (!initialSnapshot.presence.enabled) {
      return {
        status: 409,
        body: {
          ok: false,
          error: "ACTOR_DISABLED_FAIL_CLOSED",
          reasonCode: "ACTOR_DISABLED_FAIL_CLOSED",
          authorityDelta: 0,
          snapshot: initialSnapshot,
        },
      };
    }

    const publicPlaces = store.listPlaces();
    const placeMap = new Map(publicPlaces.map((p) => [p.placeId, p]));
    if (!placeMap.has(targetLocationId)) {
      return {
        status: 403,
        body: {
          ok: false,
          error: "FORBIDDEN_OR_UNKNOWN_TARGET",
          reasonCode: "FORBIDDEN_OR_UNKNOWN_TARGET",
          authorityDelta: 0,
          snapshot: initialSnapshot,
        },
      };
    }

    const startLocationId = initialSnapshot.presence.currentLocationId;
    if (startLocationId === targetLocationId) {
      return {
        status: 200,
        body: {
          ok: true,
          alreadyThere: true,
          receipts: [],
          snapshot: initialSnapshot,
        },
      };
    }

    const visited = new Set<string>([startLocationId]);
    const parent = new Map<string, string>();
    const queue: string[] = [startLocationId];
    let found = false;
    while (queue.length > 0) {
      const cur = queue.shift()!;
      if (cur === targetLocationId) {
        found = true;
        break;
      }
      const place = placeMap.get(cur);
      if (!place) continue;
      for (const nextId of place.connections) {
        if (!placeMap.has(nextId) || visited.has(nextId)) continue;
        visited.add(nextId);
        parent.set(nextId, cur);
        queue.push(nextId);
      }
    }

    if (!found) {
      return {
        status: 409,
        body: {
          ok: false,
          error: "NO_PATH_TO_TARGET",
          reasonCode: "NO_PATH_TO_TARGET",
          authorityDelta: 0,
          snapshot: initialSnapshot,
        },
      };
    }

    const hops: string[] = [];
    let curr: string | undefined = targetLocationId;
    while (curr && curr !== startLocationId) {
      hops.push(curr);
      curr = parent.get(curr);
    }
    hops.reverse();

    const batchId = crypto.randomUUID();
    let expectedFactToken = initialSnapshot.presence.factToken;
    const receipts = [];
    for (let i = 0; i < hops.length; i++) {
      const hop = hops[i]!;
      const receipt = store.submitIntent({
        personaId: safePid,
        actionId: `move:${hop}`,
        targetLocationId: hop,
        idempotencyKey: `move-to:${safePid}:${batchId}:${i}:${hop}`,
        expectedFactToken,
      });
      receipts.push(receipt);
      if (!receipt.accepted) {
        return {
          status: 409,
          body: {
            ok: false,
            error: receipt.reasonCode,
            reasonCode: receipt.reasonCode,
            authorityDelta: 0,
            path: hops,
            receipts,
            snapshot: store.getSnapshot(safePid),
          },
        };
      }
      expectedFactToken = receipt.factToken;
    }

    return {
      status: 200,
      body: {
        ok: true,
        path: hops,
        receipts,
        snapshot: store.getSnapshot(safePid),
      },
    };
  }

  return null;
}
