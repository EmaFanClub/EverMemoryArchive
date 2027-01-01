import { receiveWorld, type WorldIncoming } from "./world.js";
import { sanitizeSingleLineText, assertSafeId } from "@prism-shadow/ema-core/config.js";
import { contactTurn } from "./shared-turn.js";
import { resolveActorContext, type ActorOptions } from "./connection.js";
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
import type { responseAccess } from "./receipts.js";

interface InboxOptions extends ActorOptions {
  actions?: { world: string; channel: string; run: World };
  mediaScratchpad?: EmaMediaScratchpad;
  perception?: WorldIncoming["perception"];
  responses?: ReturnType<typeof responseAccess>;
  inboundStage?: WorldIncoming["inboundStage"];
}

type Reminder = { world: string; channelId: string } & NonNullable<WorldIncoming["defer"]>;

export const claimedWorld = {
  async inbound(id: string, batch: readonly EmaInput[], dir: string, options?: InboxOptions) {
    if (!batch.length) return dispatchResult(assertSafeId(id, "persona id"));
    const world = batch[0]?.world?.trim(), channel = batch[0]?.partId?.trim();
    if (!world || !channel) throw Error("[EMA Route Isolation] Cannot dispatch batch without world and channelId.");
    for (const item of batch) if (item?.world !== world || item.partId !== channel) {
      throw Error("[EMA Route Isolation] Refusing mixed-route batch dispatch across multiple worlds or channels.");
    }
    return dispatch(id, dir, { world, channel, batch }, options);
  },
  defer(id: string, { world, channelId, waitedSeconds, reason }: Reminder, dir: string, options?: ActorOptions) {
    return dispatch(id, dir, { world, channel: channelId, defer: { waitedSeconds, reason } }, options);
  },
};

// An elapsed reminder uses the same route and session without inventing a user message.
async function dispatch(id: string, dir: string,
  { world, channel, batch: original, defer }: Pick<WorldIncoming, "world" | "channel" | "batch" | "defer">,
  options: InboxOptions = {},
) {
  const actor = await resolveActorContext(id, dir, options);
  const { safeId: personaId, directory, projectId, model } = actor;
  const { globalCfg, mediaScratchpad } = options;

  // Preserve the original inputs for recall and grants. Only the current turn sees previews.
  let batch = original;
  let images: string[] = [];
  if (batch?.some(item => item.attachments?.length)) {
    const root = globalCfg?.world?.dataDir;
    const pad = mediaScratchpad ?? (root && new EmaMediaScratchpad({ dir: path.join(root, "media-scratchpad") }));
    if (pad) try {
      const prepared = await pad.prepareBatch(batch);
      batch = prepared.batch;
      images = prepared.inlineImages.map(image => image.imageUrl);
    } finally {
      if (!mediaScratchpad) pad.dispose();
    }
  }

  const route = dialogueForRoute(globalCfg, personaId, world, channel);
  const pin = globalCfg?.activities?.personas[personaId];
  let placeReceipts: string[] = [];
  if (batch && pin) {
    try { placeReceipts = receivePlaceGuidance(directory, pin, batch); }
    catch { placeReceipts = ["去处设置暂不可用，本轮不能确认变更。"]; }
  }
  const nowMs = Date.now();
  const current = contactTurn(directory, projectId, personaId, globalCfg, world, channel, nowMs, original, false, actor.actors);
  const shared = actor.encounter?.remote(current);
  const { actions, perception, inboundStage } = original ? options : {};
  const contact = original && options.responses?.begin(personaId, original, () => inboundStage?.("phone"));
  const started = Date.now(), confirmed: string[] = [];
  let completed = false;
  let calls: Parameters<typeof noteTurn>[2];
  try {
    const turn = actor.turn({
      nowMs, audience: { world, channel }, batch: original, images: original && images, worlds: shared?.worlds,
      discover: !!original && route.publicShelf && current.eligible && !placeReceipts.length,
      transient: batch?.some(item => item.attachments?.some(a => a.localPath || a.fileDataBase64 || a.transcript)),
      finish({ metrics, toolCalls }) {
        calls = toolCalls;
        recordSessionBudgetSpend({
          personaId, personasDir: path.dirname(directory), instance: actor.instance ?? "",
          track: "essential", category: "chat_reply", world, provider: model.provider, model: model.modelId,
          metrics, trigger: "user_request",
          summary: batch ? `处理 ${world} 来信 (${batch.length} 条)` : `处理 ${world} 延迟提醒`,
        });
      },
    });
    const { res, saved } = await receiveWorld(turn, {
      world, channel, batch, defer, confirmed,
      options: batch ? { ...route, protagonistName: sanitizeSingleLineText(actor.protagonistName ?? ""),
        placeReceipts, inlineImagesCount: images.length } : route,
      peer: !!original && !!current.peer, perception, inboundStage,
      hint: (shared?.hint ?? "") + (contact?.hint ?? ""),
      request: contact?.canReply !== false ? actor.actors?.requestWorld : undefined,
      // Enrichment cannot redirect an installed World's grant. Replies have a separate window.
      action: current.eligible && actions?.world === world && actions.channel === channel ? actions.run : undefined,
    });
    completed = true;
    shared?.finish(confirmed.length > 0);
    return dispatchResult(personaId, { actorSessionId: saved.actorSession!.id, sessionId: res.sessionId ?? "",
      replyText: confirmed.join("\n"), toolCallsCount: res.toolCallsCount ?? 0 });
  } finally {
    noteTurn(directory, { world, channel, kind: batch ? "chat" : "defer",
      started, ended: Date.now(), failed: !completed, received: batch?.length ?? 0,
      posted: confirmed.length, shown: 0, preview: false }, calls);
    contact?.close();
  }
}

function dispatchResult(personaId: string, reply = { actorSessionId: "", sessionId: "", replyText: "", toolCallsCount: 0 }) {
  return { personaId, ...reply, handledByAgent: true as const };
}

// The inbox already owns the turn during enrichment. Only direct SDK calls need a lease.
function queued<E, O, R>(dispatch: (id: string, event: E, dir: string, options?: O) => Promise<R>) {
  return (id: string, event: E, dir = getPersonasDir(), options?: O) =>
    enqueueCompanionTurn(id, () => dispatch(id, event, dir, options), dir);
}
export const dispatchWorldInputToAgentSession = queued(claimedWorld.inbound);
export const dispatchWorldDeferElapsedToAgentSession = queued(claimedWorld.defer);
