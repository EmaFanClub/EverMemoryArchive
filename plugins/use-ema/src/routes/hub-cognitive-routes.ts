import { replyWindow } from "../services/inbox-receipts.js";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { readSelfSchedules } from "../services/activity-archive.js";
import { localClock } from "@prism-shadow/ema-budget/local-clock.js";
import { loadEmaGlobalConfig, type EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import { validateBudgetPolicyConfig } from "@prism-shadow/ema-budget/pricing-policy.js";
import type { EmaRouteContext } from "@prism-shadow/ema-world/interfaces.js";
import type { SimpleEmaRouter } from "@prism-shadow/ema-world/router.js";
import { assertSafeId } from "../shared.js";
import { getOrCreateBudgetLedgerForPersona } from "../services/budget-ledger.js";
import { readCompanionDreamStatusSnapshot } from "../services/companion-lifecycle.js";
import { ActorReader } from "@prism-shadow/ema-transcript/reader.js";
import { listPersonaIds, personaExists, resolveTargetPersonaId } from "../services/persona-store.js";
import type { CompanionRuntime } from "../services/companion-runtime.js";
import type { SenseRuntime } from "../services/sense-runtime.js";

function jsonRes(body: unknown, status: number, noStore = false): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: noStore
      ? { "content-type": "application/json", "cache-control": "no-store" }
      : { "content-type": "application/json" },
  });
}

function commandBody(ctx: EmaRouteContext) {
  if (ctx.method !== "POST") return jsonRes({ error: "POST required." }, 405);
  if (ctx.body !== undefined && (!ctx.body || typeof ctx.body !== "object" || Array.isArray(ctx.body))) {
    return jsonRes({ error: "JSON object body required." }, 400);
  }
  const body = (ctx.body ?? {}) as Record<string, unknown>;
  if (body.personaId !== undefined && typeof body.personaId !== "string") {
    return jsonRes({ error: "personaId must be a string." }, 400);
  }
  return body;
}

function commandPersona(raw: unknown, cfg: EmaGlobalConfig, archive = false) {
  const ids = listPersonaIds(cfg.personasDir);
  const id = (typeof raw === "string" && raw.trim()) || (archive && ids.length === 1 ? ids[0] : undefined);
  if (!id) return jsonRes({ error: "personaId is required." }, 400);
  let personaId: string;
  try {
    personaId = assertSafeId(id, "personaId");
  } catch (err) {
    return jsonRes({ error: err instanceof Error ? err.message : "Invalid personaId." }, 400);
  }
  return ids.includes(personaId) && personaExists(personaId, cfg.personasDir)
    ? personaId : jsonRes({ error: `Persona "${personaId}" not found.` }, 404);
}

export interface HubCognitiveRoutesDeps {
  companion: CompanionRuntime;
  actors: import("../services/actor-host.js").Actors;
  senses: SenseRuntime;
}

/**
 * Registers runtime control & introspection routes in UseEma:
 *   - `/world/defer`, `/world/pending`
 *   - `/world/dream/status`, `/world/dream/trigger`
 *   - `/world/activity/status`, `/world/schedule` (archive only)
 *   - `/world/senses/status`
 *   - `/world/budget/status`
 */
export function registerHubCognitiveRoutes(
  host: { router: SimpleEmaRouter },
  deps: HubCognitiveRoutesDeps,
): void {
  const { companion, senses } = deps;
  const {
    inputBatcher,
    deferManager,
    microDreamCoordinators,
    loadLatestConfig,
    getDeliveryStore,
    getOrCreateMicroDreamCoordinator,
  } = companion;

  host.router.serve(
    "/world/defer",
    async (ctx) => {
      if (ctx.method === "GET") {
        return { ok: true, defers: deferManager.list() };
      }
      const body = (ctx.body && typeof ctx.body === "object" ? ctx.body : {}) as {
        channelId?: string;
        world?: string;
        seconds?: number;
        reason?: string;
        personaId?: string;
        cancel?: boolean;
      };
      const channelId = typeof body.channelId === "string" ? body.channelId.trim() : "";
      if (!channelId) {
        return jsonRes({ error: "channelId is required." }, 400);
      }
      const world = typeof body.world === "string" ? body.world.trim() || undefined : undefined;
      if (body.cancel === true) {
        const cancelled = deferManager.cancel(channelId, world);
        return { ok: true, cancelled, world: world ?? null, channelId };
      }
      return deferManager.schedule({
        channelId,
        world,
        seconds: typeof body.seconds === "number" ? body.seconds : undefined,
        reason: typeof body.reason === "string" ? body.reason : undefined,
        personaId:
          typeof body.personaId === "string"
            ? body.personaId
            : inputBatcher.latestRecipient(world, channelId),
      });
    },
    "Non-blocking interruptible channel patience defer",
  );

  host.router.serve(
    "/world/pending",
    (ctx) => {
      const channelId = ctx.query.get("channel")?.trim() || undefined;
      const world = ctx.query.get("world")?.trim() || undefined;
      const clearDefer = ctx.query.get("clearDefer") === "1";
      if (clearDefer && channelId) {
        deferManager.cancel(channelId, world);
      }
      const pendingInbound = inputBatcher.peekPending({
        ...(channelId ? { partId: channelId } : {}),
        ...(world ? { world } : {}),
      });
      return { ok: true, channelId: channelId ?? null, pendingInbound };
    },
    "Inspect unread pending inbound messages in InputBatcher",
  );

  // Inspect only: neither route starts a worker or opens a delivery store.
  host.router.serve("/world/activity/status", async ctx => {
    if (ctx.method !== "GET") return jsonRes({ error: "GET required." }, 405, true);
    const cfg = loadLatestConfig();
    const filter = ctx.query.get("persona")?.trim();
    if (filter) {
      const personaId = commandPersona(filter, cfg);
      if (personaId instanceof Response) return personaId;
      const pair = ctx.headers?.get("x-ema-pair");
      if (pair !== null && pair !== undefined) {
        const passive = await replyWindow(personaId, pair, () => loadEmaGlobalConfig(cfg.configPath), deps.actors, host.router);
        return jsonRes({passive}, 200, true);
      }
      return jsonRes({ ok: true, personaId, status: deps.actors.status(personaId) }, 200, true);
    }
    const ids = listPersonaIds(cfg.personasDir).filter(id => personaExists(id, cfg.personasDir));
    const personas = Object.fromEntries(ids.map(id => [id, deps.actors.status(id)]));
    return jsonRes({ ok: true, personas }, 200, true);
  }, "Inspect the managed actor's current activity");

  host.router.serve("/world/dream/status", ctx => {
    if (ctx.method !== "GET") return jsonRes({ error: "GET required." }, 405);
    const filter = ctx.query.get("persona")?.trim();
    if (!filter) {
      const personas = Object.fromEntries(Array.from(microDreamCoordinators, ([id, worker]) => [id, worker.getStatus()]));
      return { ok: true, personas };
    }
    const globalCfg = loadLatestConfig();
    const personaId = commandPersona(filter, globalCfg);
    if (personaId instanceof Response) return personaId;
    const status = microDreamCoordinators.get(personaId)?.getStatus() ??
      readCompanionDreamStatusSnapshot({ personaId, globalCfg, personasDir: globalCfg.personasDir });
    return { ok: true, personaId, status };
  }, "Inspect background indexing, compression and the memory index byte budget");

  host.router.serve(
    "/world/dream/trigger",
    async (ctx) => {
      const body = commandBody(ctx);
      if (body instanceof Response) return body;
      if (
        body.mode !== undefined &&
        body.mode !== "d0" &&
        body.mode !== "d1" &&
        body.mode !== "flush_idle"
      ) {
        return jsonRes({ error: "mode must be one of: d0, d1, flush_idle." }, 400);
      }
      if (body.forceSyncAgentsMd !== undefined && typeof body.forceSyncAgentsMd !== "boolean") {
        return jsonRes({ error: "forceSyncAgentsMd must be a boolean." }, 400);
      }
      if (body.routeSessionId !== undefined) {
        return jsonRes(
          { error: "routeSessionId override is not permitted on this endpoint." },
          400,
        );
      }

      const latestCfg = loadLatestConfig();
      const personaId = commandPersona(body.personaId, latestCfg);
      if (personaId instanceof Response) return personaId;
      const mode = body.mode ?? "d0";
      const sessionId = mode === "d0" ? new ActorReader(join(latestCfg.personasDir, personaId)).head()?.actorSession?.id : undefined;
      if (mode === "d0" && !sessionId) {
        return jsonRes({ error: `No committed Actor session for ${personaId}.` }, 400);
      }
      const coord = getOrCreateMicroDreamCoordinator(personaId, latestCfg);
      if (!coord) {
        return jsonRes({ error: `Unable to initialize coordinator for ${personaId}.` }, 500);
      }

      if (mode === "d1") {
        const result = await coord.triggerD1({ force: true });
        if (!result) {
          return jsonRes({ ok: false, personaId, mode, error: "D_1 execution failed." }, 500);
        }
        return {
          ok: true,
          personaId,
          mode,
          summary: {
            skipped: result.skipped,
            accepted: result.accepted,
            reason: result.reason,
            rejectReason: result.rejectReason,
            bytesBefore: result.bytesBefore,
            bytesAfter: result.bytesAfter,
            attemptsRun: result.attemptsRun,
            bestForgottenCount: result.bestForgottenCount,
            bestAvgScore: result.bestAvgScore,
          },
          status: coord.getStatus(),
        };
      }
      if (mode === "flush_idle") {
        await coord.flushOnIdle();
        return { ok: true, personaId, mode, status: coord.getStatus() };
      }
      const result = await coord.triggerD0(sessionId, {
        forceSyncAgentsMd: body.forceSyncAgentsMd === true,
      });
      if (!result) {
        return jsonRes({ ok: false, personaId, mode, error: "D_0 execution failed." }, 500);
      }
      return {
        ok: true,
        personaId,
        mode,
        summary: {
          status: result.status,
          skipped: result.skipped,
          reason: result.reason,
          archivedTurnsCount: result.archivedTurnsCount,
          indexBytesBefore: result.indexBytesBefore,
          indexBytesAfter: result.indexBytesAfter,
          agentsMdSynced: result.agentsMdSynced,
          d1Triggered: result.d1Triggered,
        },
        status: coord.getStatus(),
      };
    },
    "Trigger scene indexing (D_0), index compression (D_1), or idle flush",
  );

  host.router.serve(
    "/world/senses/status",
    (ctx) => {
      if (ctx.method !== "GET") {
        return jsonRes({ error: "GET required." }, 405, true);
      }
      senses.refreshSensesFromConfig();
      return jsonRes({ ok: true, senses: senses.senseRegistry.getPublicStatus() }, 200, true);
    },
    "Read-only secret-free status of configured Senses (TTS & STT / SILK voice codecs)",
  );

  host.router.serve("/world/schedule", ctx => {
    if (ctx.method !== "GET" && ctx.method !== "DELETE")
      return jsonRes({ error: "GET or DELETE required." }, 405, true);
    const cfg = loadLatestConfig();
    const body = ctx.method === "DELETE" && ctx.body && typeof ctx.body === "object"
      ? ctx.body as Record<string, unknown> : {};
    const personaId = commandPersona(body.personaId ?? ctx.query.get("persona"), cfg, true);
    if (personaId instanceof Response) return personaId;
    const file = join(cfg.personasDir, personaId, "activities.sqlite");
    if (ctx.method === "DELETE") {
      const id = (typeof body.id === "string" && body.id.trim()) || ctx.query.get("id")?.trim();
      if (!id) return jsonRes({ error: "Schedule id is required." }, 400, true);
      const cancelled = existsSync(file) && getDeliveryStore(personaId, cfg)?.cancelSelfSchedule(id);
      if (cancelled === undefined) return jsonRes({ error: "Activity archive unavailable." }, 503, true);
      return jsonRes({ ok: true, personaId, id, cancelled }, 200, true);
    }
    const timeZone = cfg.activities?.personas?.[personaId]?.quietPolicy?.timeZone;
    const clock = localClock(timeZone);
    const schedules = readSelfSchedules(file, {
      world: ctx.query.get("world")?.trim() || undefined,
      channelId: ctx.query.get("channel")?.trim() || undefined,
      pending: ctx.query.get("all") !== "1",
    }).map(s => ({ ...s, localTime: clock.read(s.fireAtMs).localTimeText }));
    return jsonRes({ ok: true, personaId, schedules }, 200, true);
  }, "List or cancel archived schedules");

  host.router.serve(
    "/world/budget/status",
    (ctx) => {
      const latest = loadLatestConfig();
      const rawPid = resolveTargetPersonaId(ctx.query?.get("personaId") ?? undefined, latest.personasDir);
      let safePid = "";
      try {
        safePid = rawPid ? assertSafeId(rawPid, "personaId") : "";
      } catch (err) {
        return jsonRes({ error: err instanceof Error ? err.message : "Invalid personaId." }, 400);
      }
      const policy = validateBudgetPolicyConfig(latest.budget);
      const ledger = safePid ? getOrCreateBudgetLedgerForPersona(safePid, latest.personasDir) : null;
      return {
        ok: true,
        personaId: safePid || null,
        summary: ledger ? ledger.getSummary(policy) : null,
      };
    },
    "Inspect dual-track companion budget summary (essential vs leisure)",
  );
}
