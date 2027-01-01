import { readDeviceScreen, replyWindow } from "@prism-shadow/ema-actor/receipts.js";
import { join } from "node:path";
import { readSelfSchedules } from "@prism-shadow/ema-action/delivery-store.js";
import { localClock } from "@prism-shadow/ema-budget/local-clock.js";
import { loadEmaGlobalConfig, type EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import type { SimpleEmaRouter } from "@prism-shadow/ema-world/router.js";
import { asRecord, assertSafeId, SAFE_SEGMENT_RE } from "@prism-shadow/ema-core/config.js";
import { jsonRes } from "@prism-shadow/ema-world/world-http.js";
import { openBudgetLedger } from "@prism-shadow/ema-penguin/meter.js";
import { readCompanionDreamStatusSnapshot } from "@prism-shadow/ema-persona/dreaming/micro-dream.js";
import { findPersonaId, listPersonaIds, personaExists, resolveTargetPersonaId } from "@prism-shadow/ema-persona/store.js";
import type { Inbox } from "@prism-shadow/ema-actor/inbox.js";
import type { ActorHost } from "@prism-shadow/ema-actor/host.js";
import type { SenseRuntime } from "@prism-shadow/ema-penguin/sense-runtime.js";

function commandPersona(raw: unknown, cfg: EmaGlobalConfig) {
  const persona = findPersonaId(raw, cfg.personasDir);
  if (persona && personaExists(persona, cfg.personasDir)) return persona;
  const id = persona ?? (typeof raw === "string" && raw.trim());
  if (!id) return jsonRes({ error: "personaId is required." }, 400);
  if (!SAFE_SEGMENT_RE.test(id)) return jsonRes({ error: `Invalid personaId: '${id}'` }, 400);
  return jsonRes({ error: `Persona "${id}" not found.` }, 404);
}

export function registerHubCognitiveRoutes(
  host: { router: SimpleEmaRouter },
  { inbox, senses, actors, loadLatestConfig }: {
    inbox: Inbox; senses: SenseRuntime; actors: ActorHost; loadLatestConfig(): EmaGlobalConfig;
  },
): void {
  const { inputBatcher, deferManager } = inbox;

  host.router.serve("/world/defer", ({ method, body: raw }) => {
    if (method === "GET") return { ok: true, defers: deferManager.list() };
    const body = asRecord(raw);
    const channelId = typeof body.channelId === "string" && body.channelId.trim();
    if (!channelId) return jsonRes({ error: "channelId is required." }, 400);
    const world = typeof body.world === "string" ? body.world.trim() || undefined : undefined;
    if (body.cancel === true) {
      const cancelled = deferManager.cancel(channelId, world);
      return { ok: true, cancelled, world: world ?? null, channelId };
    }
    return deferManager.schedule({
      channelId, world,
      seconds: typeof body.seconds === "number" ? body.seconds : undefined,
      reason: typeof body.reason === "string" ? body.reason : undefined,
      personaId: typeof body.personaId === "string" ? body.personaId : inputBatcher.latestRecipient(world, channelId),
    });
  }, "Non-blocking interruptible channel patience defer");

  host.router.serve("/world/pending", ({ query }) => {
    const channelId = query.get("channel")?.trim() || undefined;
    const world = query.get("world")?.trim() || undefined;
    if (channelId && query.get("clearDefer") === "1") deferManager.cancel(channelId, world);
    const pendingInbound = inputBatcher.peekPending({ partId: channelId, world });
    return { ok: true, channelId: channelId ?? null, pendingInbound };
  }, "Inspect unread pending inbound messages in InputBatcher");

  // Inspect only: these reads never start a worker or open a delivery store.
  host.router.serve("/world/activity/status", async ctx => {
    if (ctx.method !== "GET") return jsonRes({ error: "GET required." }, 405, true);
    const cfg = loadLatestConfig();
    const filter = ctx.query.get("persona")?.trim();
    if (filter) {
      const personaId = commandPersona(filter, cfg);
      if (personaId instanceof Response) return personaId;
      const pair = ctx.headers?.get("x-ema-pair");
      if (pair !== null && pair !== undefined) {
        const passive = await replyWindow(personaId, pair, () => loadEmaGlobalConfig(cfg.configPath), actors, host.router);
        return jsonRes({passive}, 200, true);
      }
      return jsonRes({ ok: true, personaId, status: actors.status(personaId) }, 200, true);
    }
    const ids = listPersonaIds(cfg.personasDir).filter(id => personaExists(id, cfg.personasDir));
    const personas = Object.fromEntries(ids.map(id => [id, actors.status(id)]));
    return jsonRes({ ok: true, personas }, 200, true);
  }, "Inspect the managed actor's current activity");

  host.router.serve("/world/activity/qq-screen", async ({ method, body }) => {
    if (method !== "POST") return jsonRes({ error: "POST required." }, 405, true);
    const { configPath } = loadLatestConfig();
    return jsonRes(await readDeviceScreen("qqbot", () => loadEmaGlobalConfig(configPath), body,
      uri => host.router.read(uri, { method: "GET" }), actors), 200, true);
  }, "Read the paired QQ screen on the active device");

  host.router.serve("/world/dream/status", ctx => {
    if (ctx.method !== "GET") return jsonRes({ error: "GET required." }, 405);
    const filter = ctx.query.get("persona")?.trim();
    if (!filter) {
      return { ok: true, personas: actors.dreamStatuses() };
    }
    const globalCfg = loadLatestConfig();
    const personaId = commandPersona(filter, globalCfg);
    if (personaId instanceof Response) return personaId;
    const status = actors.dreamStatus(personaId) ??
      readCompanionDreamStatusSnapshot({ personaId, globalCfg, personasDir: globalCfg.personasDir });
    return { ok: true, personaId, status };
  }, "Inspect background indexing, compression and the memory index byte budget");

  host.router.serve("/world/senses/status", ({ method }) => method === "GET"
    ? jsonRes({ ok: true, senses: senses.status() }, 200, true)
    : jsonRes({ error: "GET required." }, 405, true),
  "Read-only status of configured voice providers");

  host.router.serve("/world/schedule", ctx => {
    if (ctx.method !== "GET" && ctx.method !== "DELETE")
      return jsonRes({ error: "GET or DELETE required." }, 405, true);
    const cfg = loadLatestConfig();
    const body = asRecord(ctx.method === "DELETE" ? ctx.body : undefined);
    const personaId = commandPersona(body.personaId ?? ctx.query.get("persona"), cfg);
    if (personaId instanceof Response) return personaId;
    if (ctx.method === "DELETE") {
      const id = (typeof body.id === "string" && body.id.trim()) || ctx.query.get("id")?.trim();
      if (!id) return jsonRes({ error: "Schedule id is required." }, 400, true);
      const cancelled = inbox.cancelSelfSchedule(personaId, cfg, id);
      if (cancelled === undefined) return jsonRes({ error: "Activity archive unavailable." }, 503, true);
      return jsonRes({ ok: true, personaId, id, cancelled }, 200, true);
    }
    const timeZone = cfg.activities?.personas?.[personaId]?.quietPolicy?.timeZone;
    const clock = localClock(timeZone);
    const schedules = readSelfSchedules(join(cfg.personasDir, personaId, "activities.sqlite"), {
      world: ctx.query.get("world")?.trim() || undefined,
      channelId: ctx.query.get("channel")?.trim() || undefined,
      pending: ctx.query.get("all") !== "1",
    }).map(s => ({ ...s, localTime: clock.read(s.fireAtMs).localTimeText }));
    return jsonRes({ ok: true, personaId, schedules }, 200, true);
  }, "List or cancel archived schedules");

  host.router.serve("/world/budget/status", ({ query }) => {
    const { personasDir, budget } = loadLatestConfig();
    const personaId = resolveTargetPersonaId(query.get("personaId") ?? undefined, personasDir);
    try {
      if (personaId) assertSafeId(personaId, "personaId");
    } catch (err) {
      return jsonRes({ error: err instanceof Error ? err.message : "Invalid personaId." }, 400);
    }
    using ledger = personaId ? openBudgetLedger(personaId, personasDir) : null;
    return { ok: true, personaId, summary: ledger?.getSummary(budget) ?? null };
  }, "Inspect dual-track companion budget summary (essential vs leisure)");
}
