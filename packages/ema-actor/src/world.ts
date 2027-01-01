import type { ActorStoreChat, ActorStoreMessage } from "@prism-shadow/ema-transcript/reader.js";
import type { EmaInput } from "@prism-shadow/ema-world/interfaces.js";
import type { ActionReceipt } from "@prism-shadow/ema-world/scene";
import { actorCurrent, type ContextPerception, type Episode } from "@prism-shadow/ema-cognition/context-perception.js";
import { addressedElsewhere, worldSpeaker } from "@prism-shadow/ema-cognition/speaker.js";
import {
  buildPrivateTurnPrompt, buildWorldAgentTurnPrompt, buildWorldDeferElapsedPrompt,
  type BuildWorldAgentTurnPromptOptions, type PrivateTurnOptions,
} from "@prism-shadow/ema-cognition/world-turn.js";
import type { World } from "@prism-shadow/ema-action";
import { InboundClaim, type InboundRoute } from "./actions.js";
import { runActorSession, type ActorConnection } from "./session.js";
export { inActorTurn, whenActorIdle, type ActorConnection, type SessionMemory } from "./session.js";

/** Reserve the live scene before fitting history. Pausing a residence hides
 * its present activity, not the verified events a mounted archive can use. */
export function perceive(binding: Parameters<typeof actorCurrent>[0], now: number, body: unknown,
  available: number, { offline, collectExperience }: { offline?: boolean; collectExperience: boolean }) {
  const experience: Episode[] | undefined = collectExperience ? [] : undefined;
  const live = actorCurrent(binding, now, body, experience);
  const block = live && !offline
    ? "<ActorContext>" + JSON.stringify({current:live}).replaceAll("<","\\u003c") + "</ActorContext>" : undefined;
  const size = block ? Buffer.byteLength(block) : 0;
  const current = size <= available ? block : undefined;
  const reserved = current ? size + 1 : 0;
  return { current, reserved, budget: Math.max(0, available - reserved), experience };
}

/** A defer wakes the same actor without inventing a new message.
 * Only a granted reply can speak. Every World ACK is durable before the model finishes. */
export async function receiveWorld<Result extends { sessionId: string }>(
  start: ActorStoreChat, connection: ActorConnection<Result>, event: WorldIncoming,
) {
  const { world, channel, nowMs, options, defer } = event;
  const batch = event.batch ?? [];
  const paired = !!event.peer && !batch.some(addressedElsewhere);
  const context = event.perception?.turn({ actor: start.personaId, world, channel }, paired);
  const prompt = defer
    ? buildWorldDeferElapsedPrompt({ ...options, ...defer, world, channelId: channel }, nowMs)
    : buildWorldAgentTurnPrompt(batch, nowMs, {
        ...options, pairedConversation: paired, contextLine: context?.include,
        protagonistName: paired ? options.protagonistName : undefined,
      });

  const claim = new InboundClaim({
    ...event, store: connection.store, seed: start,
    incoming: batch.map((item, i) => receivedMessage(item, nowMs, i)),
  });
  const { actions } = connection;
  if (actions && event.action) {
    const worlds = { [world]: claim.action(event.action), ...actions.worlds };
    connection = { ...connection, actions: { ...actions, worlds } };
  }
  let completed = false;
  try {
    const turn = await runActorSession(start, connection, {
      prompt: prompt + (event.hint ?? ""), reply: claim,
      targets: event.request ? [claim] : undefined,
      onSubmitted() {
        context?.submitted();
        event.inboundStage?.("submitted");
      },
    });
    completed = true;
    return turn;
  } finally {
    context?.settled(completed);
  }
}

/** A private post queues one line. Even silence closes the pair; neither a
 * room action nor the model's final text stands in for spoken words. */
export async function receivePrivate<Result extends { sessionId: string }>(
  start: ActorStoreChat, connection: ActorConnection<Result>,
  { input, key, nowMs, options, receiptKey, worldReceipt }: PrivateIncoming,
) {
  let speech = "";
  const turn = await runActorSession(start, connection, {
    prompt: buildPrivateTurnPrompt([input], nowMs, options), receiptKey, privateTurn: true,
    targets: [{
      label: "回复当前私聊（多段合为一句台词）：",
      post(messages) {
        if (speech) return { stage: "rejected", reason: "message" };
        speech = messages.join("\n");
        return { stage: "queued" };
      },
    }],
    reply: {
      remaining() {
        const receipt = worldReceipt?.();
        return [receivedMessage(input, nowMs), {
          ...(receipt ? { worldReceipt: receipt } : {}),
          id: `msg_c_${key}`, role: "companion", speaker: start.personaId,
          world: input.world, channel: input.partId, text: speech, at: new Date().toISOString(),
        }];
      },
    },
  });
  return { ...turn, speech };
}

function receivedMessage(item: EmaInput, now: number, index = 0): ActorStoreMessage {
  const labels = (item.attachments ?? []).map(att => att.kind === "sticker"
    ? (item.content ? "" : "[表情]") : att.kind === "image" ? "[图片]" : `[${att.kind}]`);
  return {
    id: item.id || `msg_u_${now}_${index}`,
    role: "user", speaker: "player",
    text: [item.content, ...labels].filter(Boolean).join(" ").trim() || "[附件]",
    at: new Date(item.timestamp || now).toISOString(),
    world: item.world, channel: item.partId,
    senderId: item.sender.id,
    senderName: worldSpeaker(item.world, item.partId, item.sender.id, item.sender.name),
  };
}

export type WorldIncoming = Omit<InboundRoute, "seed" | "store" | "incoming"> & {
  action?: World;
  nowMs: number;
  batch?: readonly EmaInput[];
  defer?: { waitedSeconds: number; reason?: string };
  options: BuildWorldAgentTurnPromptOptions;
  peer?: boolean;
  perception?: ContextPerception;
  hint?: string;
};

interface PrivateIncoming {
  input: EmaInput;
  key: string;
  nowMs: number;
  options?: PrivateTurnOptions;
  receiptKey?: string;
  worldReceipt?(): ActionReceipt | undefined;
}
