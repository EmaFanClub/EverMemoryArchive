import { join } from "node:path";
import {
  formatSelfScheduleLocalTime,
  normalizeSelfScheduleKind,
  parseSelfScheduleTimeSpec,
  validateBudgetPolicyConfig,
  type EmaGlobalConfig,
  type EmaRouteContext,
  type SimpleEmaRouter,
} from "@prism-shadow/EverMemoryArchive";
import { assertSafeId } from "../shared.js";
import { getOrCreateBudgetLedgerForPersona, syncDreamTelemetryIntoBudgetLedger } from "../services/budget-ledger.js";
import { readCompanionActivityStatusSnapshot, readCompanionDreamStatusSnapshot } from "../services/companion-lifecycle.js";
import { chatStore } from "../services/chat-session.js";
import { listPersonaIds } from "../services/persona-store.js";
import { routeTupleKey, type CompanionRuntime } from "../services/companion-runtime.js";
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

// Unlike schedule inspection, neither manual action can select an arbitrary first persona.
function commandPersona(raw: unknown, cfg: EmaGlobalConfig) {
  const id = (typeof raw === "string" && raw.trim()) || cfg.world.qqbot?.defaultPersona;
  if (!id) return jsonRes({ error: "personaId is required." }, 400);
  let personaId: string;
  try {
    personaId = assertSafeId(id, "personaId");
  } catch (err) {
    return jsonRes({ error: err instanceof Error ? err.message : "Invalid personaId." }, 400);
  }
  return listPersonaIds(cfg.personasDir).includes(personaId)
    ? personaId : jsonRes({ error: `Persona "${personaId}" not found.` }, 404);
}

export interface HubCognitiveRoutesDeps {
  companion: CompanionRuntime;
  actors?: Pick<import("../services/actor-host.js").Actors, "status">;
  senses: SenseRuntime;
}

/**
 * Registers runtime control & introspection routes in UseEma:
 *   - `/world/defer`, `/world/pending`
 *   - `/world/dream/status`, `/world/dream/trigger`
 *   - `/world/activity/status`, `/world/activity/tick`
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
    activitySchedulers,
    channelLastPersona,
    loadLatestConfig,
    getOrCreateActivityScheduler,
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
            : channelLastPersona.get(routeTupleKey(world, channelId)),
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

  // Only inspect an existing worker or its on-disk snapshot. Never start a clock here.
  function serveStatus(kind: "activity" | "dream", description: string) {
    const activity = kind === "activity";
    const live = activity ? activitySchedulers : microDreamCoordinators;
    const ok = (body: object) => activity ? jsonRes(body, 200, true) : body;
    // For managed actors the scheduler reports delivery policy, not the clock.
    function statusFor(id: string, status: object) {
      const actor = activity && deps.actors?.status(id);
      return actor && actor.state !== "unmanaged" ? { ...status, actor } : status;
    }
    host.router.serve(`/world/${kind}/status`, ctx => {
      if (ctx.method !== "GET") return jsonRes({ error: "GET required." }, 405, activity);
      const filter = ctx.query.get("persona")?.trim();
      if (!filter) {
        const personas: Record<string, unknown> = {};
        for (const [id, worker] of live) personas[id] = statusFor(id, worker.getStatus());
        return ok({ ok: true, personas });
      }
      let personaId: string;
      try {
        personaId = assertSafeId(filter, "persona");
      } catch (err) {
        return jsonRes({ error: err instanceof Error ? err.message : "Invalid persona id." }, 400, activity);
      }
      const worker = live.get(personaId);
      if (worker) return ok({ ok: true, personaId, status: statusFor(personaId, worker.getStatus()) });
      const globalCfg = loadLatestConfig();
      const options = { personaId, globalCfg, personasDir: globalCfg.personasDir };
      const status = activity ? readCompanionActivityStatusSnapshot(options)?.status
        : readCompanionDreamStatusSnapshot(options);
      if (!status) return jsonRes({ error: `Persona "${personaId}" not found.` }, 404, activity);
      return ok({ ok: true, personaId, status: statusFor(personaId, status) });
    }, description);
  }

  serveStatus("dream", "Read-only inspection of D_0 / D_1 micro-dream status and Memory Index byte budget");
  serveStatus("activity", "Read-only summary inspection of Open Loops, Dream Journal & Quiet Policy status");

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
      const sessionId = mode === "d0" ? chatStore(join(latestCfg.personasDir, personaId)).head()?.actorSession?.id : undefined;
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
    "Manually trigger D_0 micro-dream, D_1 compression dream, or idle flush",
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

  host.router.serve(
    "/world/activity/tick",
    async (ctx) => {
      const body = commandBody(ctx);
      if (body instanceof Response) return body;
      if (body.dryRun !== undefined && typeof body.dryRun !== "boolean") {
        return jsonRes({ error: "dryRun must be a boolean." }, 400);
      }
      if (body.preview !== undefined && typeof body.preview !== "boolean") {
        return jsonRes({ error: "preview must be a boolean." }, 400);
      }
      const latestCfg = loadLatestConfig();
      const personaId = commandPersona(body.personaId, latestCfg);
      if (personaId instanceof Response) return personaId;
      // Default to zero-side-effect local dryRun=true; `preview: true` runs read-only eval; live requires `dryRun: false`!
      const preview = body.preview === true;
      const dryRun = preview ? false : body.dryRun !== false;
      const scheduler = getOrCreateActivityScheduler(personaId, latestCfg, {
        startTimer: !dryRun && !preview,
      });
      if (!scheduler) {
        return jsonRes({ error: `Unable to initialize activity scheduler for ${personaId}.` }, 500);
      }
      const tick = await scheduler.runTick({ dryRun, preview });
      return {
        ok: true,
        personaId,
        dryRun,
        preview,
        tick: {
          skipped: tick.skipped,
          reason: tick.reason,
          delivered: tick.delivered,
          deliveryStatus: tick.deliveryStatus ?? null,
          expiredLoopsCount: tick.expiredLoopsCount,
          policyDecision: tick.policyDecision ?? null,
          journalEntryId: tick.journalEntry?.id ?? null,
        },
        status: scheduler.getStatus(),
      };
    },
    "Manually trigger an autonomous Open-Loop & Ambient Activity tick (defaults to dryRun: true)",
  );

  host.router.serve(
    "/world/schedule",
    (ctx) => {
      const latestCfg = loadLatestConfig();
      const validIds = listPersonaIds(latestCfg.personasDir);
      const resolvePersonaId = (raw?: unknown): string | Response => {
        const candidate =
          (typeof raw === "string" && raw.trim()) ||
          latestCfg.world.qqbot?.defaultPersona ||
          validIds[0] ||
          "";
        if (!candidate) {
          return jsonRes({ error: "personaId is required." }, 400, true);
        }
        let safeId: string;
        try {
          safeId = assertSafeId(candidate, "personaId");
        } catch (err) {
          return jsonRes(
            { error: err instanceof Error ? err.message : "Invalid personaId." },
            400,
            true,
          );
        }
        if (!validIds.includes(safeId)) {
          return jsonRes({ error: `Persona "${safeId}" not found.` }, 404, true);
        }
        return safeId;
      };

      if (ctx.method === "GET") {
        const pidOrErr = resolvePersonaId(ctx.query.get("persona"));
        if (pidOrErr instanceof Response) return pidOrErr;
        const scheduler = getOrCreateActivityScheduler(pidOrErr, latestCfg, { startTimer: true });
        if (!scheduler) {
          return jsonRes({ error: `Unable to initialize scheduler for ${pidOrErr}.` }, 500, true);
        }
        const includeAll = ctx.query.get("all") === "1";
        const worldFilter = ctx.query.get("world")?.trim() || undefined;
        const channelFilter = ctx.query.get("channel")?.trim() || undefined;
        const schedules = scheduler.store.listSelfSchedules({
          ...(worldFilter ? { world: worldFilter } : {}),
          ...(channelFilter ? { channelId: channelFilter } : {}),
          ...(!includeAll ? { statuses: ["pending"] } : {}),
          limit: 20,
        });
        return jsonRes(
          {
            ok: true,
            personaId: pidOrErr,
            schedules: schedules.map((s) => ({
              ...s,
              localTime: formatSelfScheduleLocalTime(s.fireAtMs, scheduler.policy.timeZone),
            })),
          },
          200,
          true,
        );
      }

      if (ctx.method === "POST") {
        if (!ctx.body || typeof ctx.body !== "object" || Array.isArray(ctx.body)) {
          return jsonRes({ error: "JSON object body required." }, 400, true);
        }
        const body = ctx.body as Record<string, unknown>;
        const pidOrErr = resolvePersonaId(body.personaId);
        if (pidOrErr instanceof Response) return pidOrErr;
        const scheduler = getOrCreateActivityScheduler(pidOrErr, latestCfg, { startTimer: true });
        if (!scheduler) {
          return jsonRes({ error: `Unable to initialize scheduler for ${pidOrErr}.` }, 500, true);
        }
        if (scheduler.deliveryOnly) return jsonRes({ error: "actor_owned" }, 409, true);
        const status = scheduler.getStatus();
        const fallbackRoute = status.pinnedRoute || status.lastActiveRoute;
        const channelId =
          (typeof body.channelId === "string" && body.channelId.trim()) ||
          fallbackRoute?.channelId ||
          "";
        const world =
          (typeof body.world === "string" && body.world.trim()) ||
          fallbackRoute?.world ||
          (channelId.includes(":") ? channelId.split(":")[0] : "");
        const scope =
          (typeof body.scope === "string" && body.scope.trim()) ||
          (channelId && fallbackRoute && channelId === fallbackRoute.channelId
            ? fallbackRoute.scope
            : channelId);
        if (!world || !channelId || !scope) {
          return jsonRes(
            { error: "Unable to resolve target route; pass channelId (or configure a pinned route)." },
            400,
            true,
          );
        }
        try {
          const kind = normalizeSelfScheduleKind(
            typeof body.kind === "string" ? body.kind : undefined,
          );
          const fireAtMs = parseSelfScheduleTimeSpec({
            inSpec: typeof body.in === "string" ? body.in : undefined,
            atSpec: typeof body.at === "string" ? body.at : undefined,
            fireAtMs: typeof body.fireAtMs === "number" ? body.fireAtMs : undefined,
            timeZone: scheduler.policy.timeZone,
          });
          const record = scheduler.store.createSelfSchedule({
            personaId: pidOrErr,
            world,
            channelId,
            scope,
            kind,
            fireAtMs,
            note: typeof body.note === "string" ? body.note : "",
            ...(typeof body.cancelOnUserReply === "boolean"
              ? { cancelOnUserReply: body.cancelOnUserReply }
              : {}),
          });
          scheduler.rescheduleForSelfSchedules();
          return jsonRes(
            {
              ok: true,
              personaId: pidOrErr,
              schedule: {
                ...record,
                localTime: formatSelfScheduleLocalTime(record.fireAtMs, scheduler.policy.timeZone),
              },
            },
            200,
            true,
          );
        } catch (err) {
          return jsonRes(
            { error: err instanceof Error ? err.message : "Invalid self-schedule request." },
            400,
            true,
          );
        }
      }

      if (ctx.method === "DELETE") {
        const body =
          ctx.body && typeof ctx.body === "object" && !Array.isArray(ctx.body)
            ? (ctx.body as Record<string, unknown>)
            : {};
        const pidOrErr = resolvePersonaId(body.personaId ?? ctx.query.get("persona"));
        if (pidOrErr instanceof Response) return pidOrErr;
        const id =
          (typeof body.id === "string" && body.id.trim()) || ctx.query.get("id")?.trim() || "";
        if (!id) {
          return jsonRes({ error: "Schedule id is required." }, 400, true);
        }
        const scheduler = getOrCreateActivityScheduler(pidOrErr, latestCfg, { startTimer: true });
        if (!scheduler) {
          return jsonRes({ error: `Unable to initialize scheduler for ${pidOrErr}.` }, 500, true);
        }
        const cancelled = scheduler.store.cancelSelfSchedule(id);
        if (cancelled) {
          scheduler.rescheduleForSelfSchedules();
        }
        return jsonRes({ ok: true, personaId: pidOrErr, id, cancelled }, 200, true);
      }

      return jsonRes({ error: "GET, POST, or DELETE required." }, 405, true);
    },
    "Companion-owned Self-Schedule (create, list, cancel future wakeups)",
  );

  host.router.serve(
    "/world/budget/status",
    (ctx) => {
      const latest = loadLatestConfig();
      const rawPid =
        ctx.query?.get("personaId")?.trim() ||
        latest.world.qqbot?.defaultPersona ||
        listPersonaIds(latest.personasDir)[0] ||
        "";
      let safePid = "";
      try {
        safePid = rawPid ? assertSafeId(rawPid, "personaId") : "";
      } catch (err) {
        return jsonRes({ error: err instanceof Error ? err.message : "Invalid personaId." }, 400);
      }
      const policy = validateBudgetPolicyConfig(latest.budget);
      const ledger = safePid ? getOrCreateBudgetLedgerForPersona(safePid, latest.personasDir) : null;
      if (ledger && safePid) {
        syncDreamTelemetryIntoBudgetLedger(safePid, latest.personasDir, ledger);
      }
      return {
        ok: true,
        personaId: safePid || null,
        summary: ledger ? ledger.getSummary(policy) : null,
      };
    },
    "Inspect dual-track companion budget summary (essential vs leisure)",
  );
}
