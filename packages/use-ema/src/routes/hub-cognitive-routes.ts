import {
  formatSelfScheduleLocalTime,
  normalizeSelfScheduleKind,
  parseSelfScheduleTimeSpec,
  validateBudgetPolicyConfig,
  type SharedWorldHub,
} from "@prism-shadow/EverMemoryArchive";
import {
  assertSafeId,
  getOrCreateBudgetLedgerForPersona,
  getPersonaChatState,
  listPersonas,
  readCompanionActivityStatusSnapshot,
  readCompanionDreamStatusSnapshot,
  syncDreamTelemetryIntoBudgetLedger,
} from "../module.js";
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

export interface HubCognitiveRoutesDeps {
  companion: CompanionRuntime;
  senses: SenseRuntime;
}

/**
 * Registers runtime control & introspection routes on the shared `WorldHub`:
 *   - `/world/defer`, `/world/pending`
 *   - `/world/dream/status`, `/world/dream/trigger`
 *   - `/world/activity/status`, `/world/activity/tick`
 *   - `/world/senses/status`
 *   - `/world/budget/status`
 */
export function registerHubCognitiveRoutes(
  hub: SharedWorldHub,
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

  hub.router.serve(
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

  hub.router.serve(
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

  hub.router.serve(
    "/world/dream/status",
    (ctx) => {
      if (ctx.method !== "GET") {
        return jsonRes({ error: "GET required." }, 405);
      }
      const personaFilter = ctx.query.get("persona")?.trim() || undefined;
      const latestCfg = loadLatestConfig();
      if (personaFilter) {
        let safeId: string;
        try {
          safeId = assertSafeId(personaFilter, "persona");
        } catch (err) {
          return jsonRes(
            { error: err instanceof Error ? err.message : "Invalid persona id." },
            400,
          );
        }
        const existing = microDreamCoordinators.get(safeId);
        if (existing) {
          return { ok: true, personaId: safeId, status: existing.getStatus() };
        }
        const snapshot = readCompanionDreamStatusSnapshot({
          personaId: safeId,
          personasDir: latestCfg.personasDir,
          globalCfg: latestCfg,
        });
        if (!snapshot) {
          return jsonRes({ error: `Persona "${safeId}" not found.` }, 404);
        }
        return { ok: true, personaId: safeId, status: snapshot };
      }
      const personas: Record<string, unknown> = {};
      for (const [pid, coord] of microDreamCoordinators.entries()) {
        personas[pid] = coord.getStatus();
      }
      return { ok: true, personas };
    },
    "Read-only inspection of D_0 / D_1 micro-dream status and Memory Index byte budget",
  );

  hub.router.serve(
    "/world/dream/trigger",
    async (ctx) => {
      if (ctx.method !== "POST") {
        return jsonRes({ error: "POST required." }, 405);
      }
      if (
        ctx.body !== undefined &&
        (typeof ctx.body !== "object" || ctx.body === null || Array.isArray(ctx.body))
      ) {
        return jsonRes({ error: "JSON object body required." }, 400);
      }
      const body = (ctx.body ?? {}) as Record<string, unknown>;
      if (body.personaId !== undefined && typeof body.personaId !== "string") {
        return jsonRes({ error: "personaId must be a string." }, 400);
      }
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
      const rawPersonaId =
        (typeof body.personaId === "string" && body.personaId.trim()) ||
        latestCfg.world.qqbot?.defaultPersona ||
        "";
      if (!rawPersonaId) {
        return jsonRes({ error: "personaId is required." }, 400);
      }
      let personaId: string;
      try {
        personaId = assertSafeId(rawPersonaId, "personaId");
      } catch (err) {
        return jsonRes({ error: err instanceof Error ? err.message : "Invalid personaId." }, 400);
      }
      const validPersonaIds = new Set(listPersonas(latestCfg.personasDir).map((p) => p.id));
      if (!validPersonaIds.has(personaId)) {
        return jsonRes({ error: `Persona "${personaId}" not found.` }, 404);
      }

      const coord = getOrCreateMicroDreamCoordinator(personaId, latestCfg);
      if (!coord) {
        return jsonRes({ error: `Unable to initialize coordinator for ${personaId}.` }, 500);
      }

      const mode = (body.mode as "d0" | "d1" | "flush_idle" | undefined) ?? "d0";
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
      const chat = getPersonaChatState(personaId, latestCfg.personasDir);
      const sessionId = chat.worldRouteSessionId?.trim() || "";
      if (!sessionId) {
        return jsonRes({ error: `No active routeSessionId bound for ${personaId}.` }, 400);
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
          usedFork: result.usedFork,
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

  hub.router.serve(
    "/world/activity/status",
    (ctx) => {
      if (ctx.method !== "GET") {
        return jsonRes({ error: "GET required." }, 405, true);
      }
      const personaFilter = ctx.query.get("persona")?.trim() || undefined;
      const latestCfg = loadLatestConfig();
      if (personaFilter) {
        let safeId: string;
        try {
          safeId = assertSafeId(personaFilter, "persona");
        } catch (err) {
          return jsonRes(
            { error: err instanceof Error ? err.message : "Invalid persona id." },
            400,
            true,
          );
        }
        const existing = activitySchedulers.get(safeId);
        if (existing) {
          return jsonRes({ ok: true, personaId: safeId, status: existing.getStatus() }, 200, true);
        }
        const snap = readCompanionActivityStatusSnapshot({
          personaId: safeId,
          personasDir: latestCfg.personasDir,
          globalCfg: latestCfg,
        });
        if (!snap) {
          return jsonRes({ error: `Persona "${safeId}" not found.` }, 404, true);
        }
        return jsonRes({ ok: true, personaId: safeId, status: snap.status }, 200, true);
      }
      const personas: Record<string, unknown> = {};
      for (const [pid, sched] of activitySchedulers.entries()) {
        personas[pid] = sched.getStatus();
      }
      return jsonRes({ ok: true, personas }, 200, true);
    },
    "Read-only summary inspection of Open Loops, Dream Journal & Quiet Policy status",
  );

  hub.router.serve(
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

  hub.router.serve(
    "/world/activity/tick",
    async (ctx) => {
      if (ctx.method !== "POST") {
        return jsonRes({ error: "POST required." }, 405);
      }
      if (
        ctx.body !== undefined &&
        (typeof ctx.body !== "object" || ctx.body === null || Array.isArray(ctx.body))
      ) {
        return jsonRes({ error: "JSON object body required." }, 400);
      }
      const body = (ctx.body ?? {}) as Record<string, unknown>;
      if (body.personaId !== undefined && typeof body.personaId !== "string") {
        return jsonRes({ error: "personaId must be a string." }, 400);
      }
      if (body.dryRun !== undefined && typeof body.dryRun !== "boolean") {
        return jsonRes({ error: "dryRun must be a boolean." }, 400);
      }
      if (body.preview !== undefined && typeof body.preview !== "boolean") {
        return jsonRes({ error: "preview must be a boolean." }, 400);
      }
      const latestCfg = loadLatestConfig();
      const rawPersonaId =
        (typeof body.personaId === "string" && body.personaId.trim()) ||
        latestCfg.world.qqbot?.defaultPersona ||
        "";
      if (!rawPersonaId) {
        return jsonRes({ error: "personaId is required." }, 400);
      }
      let personaId: string;
      try {
        personaId = assertSafeId(rawPersonaId, "personaId");
      } catch (err) {
        return jsonRes({ error: err instanceof Error ? err.message : "Invalid personaId." }, 400);
      }
      const validIds = new Set(listPersonas(latestCfg.personasDir).map((p) => p.id));
      if (!validIds.has(personaId)) {
        return jsonRes({ error: `Persona "${personaId}" not found.` }, 404);
      }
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
          deliveryStatus: tick.deliveryOutcome?.status ?? null,
          expiredLoopsCount: tick.expiredLoopsCount,
          intentKind: tick.intent?.kind ?? null,
          intentMood: tick.intent?.mood ?? null,
          policyDecision: tick.policyDecision ?? null,
          journalEntryId: tick.journalEntry?.id ?? null,
        },
        status: scheduler.getStatus(),
      };
    },
    "Manually trigger an autonomous Open-Loop & Ambient Activity tick (defaults to dryRun: true)",
  );

  hub.router.serve(
    "/world/schedule",
    (ctx) => {
      const latestCfg = loadLatestConfig();
      const validIds = new Set(listPersonas(latestCfg.personasDir).map((p) => p.id));
      const resolvePersonaId = (raw?: unknown): string | Response => {
        const candidate =
          (typeof raw === "string" && raw.trim()) ||
          latestCfg.world.qqbot?.defaultPersona ||
          [...validIds][0] ||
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
        if (!validIds.has(safeId)) {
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

  hub.router.serve(
    "/world/budget/status",
    (ctx) => {
      const latest = loadLatestConfig();
      const rawPid =
        ctx.query?.get("personaId")?.trim() ||
        latest.world.qqbot?.defaultPersona ||
        listPersonas(latest.personasDir)[0]?.id ||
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
