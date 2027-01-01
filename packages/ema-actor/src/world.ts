import type { ActorStoreMessage } from "@prism-shadow/ema-transcript/reader.js";
import type { EmaInput } from "@prism-shadow/ema-world/interfaces.js";
import type { ActionReceipt } from "@prism-shadow/ema-world/scene";
import type { ContextPerception } from "@prism-shadow/ema-cognition/context-perception.js";
import { addressedElsewhere, worldSpeaker } from "@prism-shadow/ema-cognition/speaker.js";
import {
  buildPrivateTurnPrompt, buildWorldAgentTurnPrompt, buildWorldDeferElapsedPrompt,
  type BuildWorldAgentTurnPromptOptions, type PrivateTurnOptions,
} from "@prism-shadow/ema-cognition/world-turn.js";
import type { World, Worlds } from "@prism-shadow/ema-action";
import { InboundClaim, type InboundRoute } from "./actions.js";
import { runActorSession, type ActorTurn } from "./session.js";
export { inActorTurn, whenActorIdle, type ActorTurn } from "./session.js";

/** A defer wakes the same actor without inventing a new message.
 * Only a granted reply can speak. Every World ACK is durable before the model finishes. */
export async function receiveWorld<Result extends { sessionId: string }>(turn: ActorTurn<Result>, event: WorldIncoming) {
  const { world, channel, options, defer } = event;
  const { start, store, perception: { now } } = turn;
  const batch = event.batch ?? [];
  const paired = !!event.peer && !batch.some(addressedElsewhere);
  const context = event.perception?.turn({ actor: start.personaId, world, channel }, paired);
  const prompt = defer
    ? buildWorldDeferElapsedPrompt({ ...options, ...defer, world, channelId: channel }, now)
    : buildWorldAgentTurnPrompt(batch, now, {
        ...options, pairedConversation: paired, contextLine: context?.include,
        protagonistName: paired ? options.protagonistName : undefined,
      });

  const claim = new InboundClaim({
    ...event, store, seed: start,
    incoming: batch.map((item, i) => receivedMessage(item, now, i)),
  });
  let completed = false;
  try {
    const result = await runActorSession(turn, {
      prompt: prompt + (event.hint ?? ""), reply: claim,
      route: event.action && { [world]: claim.action(event.action) },
      targets: event.request ? [claim] : undefined,
      onSubmitted() {
        context?.submitted();
        event.inboundStage?.("submitted");
      },
    });
    completed = true;
    return result;
  } finally {
    context?.settled(completed);
  }
}

/** A private post queues one line. Even silence closes the pair; neither a
 * room action nor the model's final text stands in for spoken words. */
export async function receivePrivate<Result extends { sessionId: string }>(
  turn: ActorTurn<Result>, { input, key, worlds, options, receiptKey, textTurn }: PrivateIncoming,
) {
  const { start, perception: { now } } = turn;
  const id = `msg_c_${key}`;
  let speech = "";
  const { res, saved } = await runActorSession(turn, {
    prompt: buildPrivateTurnPrompt([input], now, options), receiptKey, privateTurn: true, route: worlds,
    targets: [{
      label: "回复当前私聊（多段合为一句台词）：",
      post(messages) {
        if (speech) return { stage: "rejected", reason: "message" };
        speech = messages.join("\n");
        return { stage: "queued" };
      },
    }],
    reply: {
      remaining: () => [receivedMessage(input, now), {
        id, role: "companion", speaker: start.personaId, world: input.world, channel: input.partId,
        text: speech, at: new Date().toISOString(), ...(textTurn?.receipt && { worldReceipt: textTurn.receipt }),
      }],
    },
  });
  const reply = saved.messages.at(-1);
  if (reply?.id !== id) throw Error("Missing private reply");
  return { res, saved, reply };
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
  worlds?: Worlds;
  options?: PrivateTurnOptions;
  receiptKey?: string;
  textTurn?: { receipt?: ActionReceipt };
}
