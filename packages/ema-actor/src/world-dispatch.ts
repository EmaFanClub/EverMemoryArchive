import { receiveWorld, type WorldIncoming } from "./world.js";
import { sanitizeSingleLineText, assertSafeId } from "@prism-shadow/ema-core/config.js";
import { contactTurn, type encounter } from "./shared-turn.js";
import { actorConnection, resolveActorContext, type ActorContext, type ActorOptions } from "./connection.js";
import * as path from "node:path";
import type { World } from "@prism-shadow/ema-action";
import { receivePlaceGuidance } from "@prism-shadow/ema-world/reading/index.js";
import { dialogueForRoute } from "@prism-shadow/ema-penguin/activities.js";
import { EmaMediaScratchpad } from "@prism-shadow/ema-cognition/media-scratchpad.js";
import type { EmaInput } from "@prism-shadow/ema-world/interfaces.js";
import { getPersonasDir } from "@prism-shadow/ema-penguin/project.js";
import { noteTurn } from "@prism-shadow/ema-transcript/trajectory.js";
import { recordSessionBudgetSpend } from "@prism-shadow/ema-penguin/meter.js";
import { enqueueCompanionTurn } from "./chat.js";

/** Supply the installed tools, original input for memory and accounting.
 * The actor owns speech, including ACKs received before a broken stream. */
async function dispatch(ctx: ActorContext, nowMs: number, event: Omit<WorldIncoming, "confirmed">,
  shared: ReturnType<typeof encounter.remote> | undefined,
  source?: { original: readonly EmaInput[]; images: string[]; discover?: boolean },
) {
  const {world, channel, batch} = event;
  const started = Date.now(), confirmed: string[] = [];
  let completed = false;
  let calls: Parameters<typeof noteTurn>[2];
  try {
    const connection = actorConnection(ctx, {
      nowMs, audience:{world,channel}, batch:source?.original, images:source?.images,
      worlds: shared?.worlds,
      discover: source?.discover,
      transient: batch?.some(item => item.attachments?.some(a => a.localPath || a.fileDataBase64 || a.transcript)),
      finish({ metrics, toolCalls }) {
        calls = toolCalls;
        recordSessionBudgetSpend({
          personaId: ctx.safeId, personasDir: path.dirname(ctx.directory), instance: ctx.instance ?? "",
          track: "essential", category: "chat_reply", world, provider: ctx.provider, model: ctx.modelId,
          metrics, trigger: "user_request",
          summary: batch ? `处理 ${world} 来信 (${batch.length} 条)` : `处理 ${world} 延迟提醒`,
        });
      },
    });
    const { res, saved } = await receiveWorld(ctx.chat, connection, { ...event, confirmed });
    completed = true;
    shared?.finish(confirmed.length > 0);
    return dispatchResult(ctx.safeId, { actorSessionId: saved.actorSession!.id, sessionId: res.sessionId ?? "",
      replyText: confirmed.join("\n"), toolCallsCount: res.toolCallsCount ?? 0 });
  } finally {
    noteTurn(ctx.directory, { world, channel, kind: batch ? "chat" : "defer",
      started, ended: Date.now(), failed: !completed, received: batch?.length ?? 0,
      posted: confirmed.length, shown: 0, preview: false }, calls);
  }
}

function dispatchResult(personaId: string, reply = { actorSessionId: "", sessionId: "", replyText: "", toolCallsCount: 0 }) {
  return { personaId, ...reply, handledByAgent: true as const };
}

/**
 * Dispatches a lightweight `defer_elapsed` wakeup turn into the companion's persistent
 * Penguin Agent Session without adding a synthetic user message to the actor's log.
 */
async function defer(
  personaId: string,
  event: {
    world: string;
    channelId: string;
    waitedSeconds: number;
    reason?: string;
  },
  personasDir: string,
  options?: ActorOptions,
) {
  const ctx = await resolveActorContext(personaId, personasDir, options);
  const nowMs = Date.now();
  const shared = ctx.encounter?.remote(contactTurn(ctx.directory,ctx.projectId,ctx.safeId,options?.globalCfg,
    event.world,event.channelId,nowMs,[],false,options?.runtime?.actors));
  return dispatch(ctx, nowMs, {
    world: event.world, channel: event.channelId,
    defer: { waitedSeconds: event.waitedSeconds, reason: event.reason },
    options: dialogueForRoute(options?.globalCfg, ctx.safeId, event.world, event.channelId),
    hint: shared?.hint, request: ctx.actors?.requestWorld,
  }, shared);
}

/**
 * Delivers an RFC-0001 `<Input>` XML batch into the companion's persistent Penguin Agent Session.
 * Only the bound post tool can speak to the current route. A final answer stays private.
 */
async function inbound(
  personaId: string,
  batch: ReadonlyArray<EmaInput>,
  personasDir: string,
  options?: ActorOptions & {
    actions?: { world: string; channel: string; run: World };
    mediaScratchpad?: EmaMediaScratchpad;
    perception?: WorldIncoming["perception"];
    responses?: ReturnType<typeof import("./receipts.js").responseAccess>;
    inboundStage?: WorldIncoming["inboundStage"];
  },
) {
  const safeId = assertSafeId(personaId, "persona id");
  if (!batch.length) return dispatchResult(safeId);

  const primaryWorld = batch[0]?.world?.trim() || "";
  const primaryChannel = batch[0]?.partId?.trim() || "";
  if (!primaryWorld || !primaryChannel) {
    throw new Error("[EMA Route Isolation] Cannot dispatch batch without world and channelId.");
  }
  for (const item of batch) {
    if (item.world !== primaryWorld || item.partId !== primaryChannel) {
      throw new Error(
        "[EMA Route Isolation] Refusing mixed-route batch dispatch across multiple worlds or channels.",
      );
    }
  }

  const ctx = await resolveActorContext(safeId, personasDir, options);

  let effectiveBatch: ReadonlyArray<EmaInput> = batch;
  let inlineImageUrls: string[] = [];
  const hasAttachments = batch.some((item) => item.attachments && item.attachments.length > 0);
  if (hasAttachments) {
    const borrowed = options?.mediaScratchpad;
    const dir = options?.globalCfg?.world?.dataDir;
    const scratchpad = borrowed ??
      (dir && new EmaMediaScratchpad({ dir: path.join(dir, "media-scratchpad") }));
    if (scratchpad) {
      try {
        const prepared = await scratchpad.prepareBatch(batch);
        effectiveBatch = prepared.batch;
        inlineImageUrls = prepared.inlineImages.map((img) => img.imageUrl);
      } finally {
        if (!borrowed) scratchpad.dispose();
      }
    }
  }

  const route = dialogueForRoute(options?.globalCfg, ctx.safeId, primaryWorld, primaryChannel);
  // Cross-world control is opt-in per sender. Never parse recaps, titles or model output.
  const pin = options?.globalCfg?.activities?.personas[ctx.safeId];
  let placeReceipts: string[] = [];
  if (pin?.publicShelf && pin.placeGuides?.length) {
    try {
      placeReceipts = receivePlaceGuidance(ctx.directory, pin, effectiveBatch);
    } catch {
      placeReceipts = ["去处设置暂不可用，本轮不能确认变更。"];
    }
  }
  const nowMs = Date.now();
  const current = contactTurn(ctx.directory,ctx.projectId,ctx.safeId,options?.globalCfg,
    primaryWorld,primaryChannel,nowMs,batch,false,options?.runtime?.actors);
  const shared = ctx.encounter?.remote(current);
  const contact = options?.responses?.begin(ctx.safeId, batch, () => options?.inboundStage?.("phone"));
  const actions = options?.actions;
  return dispatch(ctx, nowMs, {
    world: primaryWorld, channel: primaryChannel, batch: effectiveBatch,
    options: { ...route, protagonistName: sanitizeSingleLineText(ctx.protagonistName ?? ""),
      placeReceipts, inlineImagesCount: inlineImageUrls.length },
    peer: !!current.peer, perception: options?.perception, inboundStage: options?.inboundStage,
    hint: (shared?.hint ?? "") + (contact?.hint ?? ""),
    request: contact?.canReply !== false ? ctx.actors?.requestWorld : undefined,
    // Enrichment cannot redirect an installed World's grant. A reply window is separate.
    action: current.eligible && actions?.world === primaryWorld && actions.channel === primaryChannel
      ? actions.run : undefined,
  }, shared, {
    original: batch, images: inlineImageUrls,
    discover: route.publicShelf && current.eligible && !placeReceipts.length,
  }).finally(() => contact?.close());
}

// The inbox already owns the turn while it prepares an observation. Only
// direct SDK callers need to claim it here; never enqueue twice.
function queued<E, O, R>(dispatch: (id:string, event:E, dir:string, options?:O) => Promise<R>) {
  return (id:string, event:E, dir=getPersonasDir(), options?:O) =>
    enqueueCompanionTurn(id, () => dispatch(id, event, dir, options), dir);
}
export const dispatchWorldInputToAgentSession = queued(inbound);
export const dispatchWorldDeferElapsedToAgentSession = queued(defer);

export const claimedWorld = { inbound, defer };
