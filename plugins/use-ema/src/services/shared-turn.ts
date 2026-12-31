import { basename } from "node:path";
import {
  actorBinding, contactInputs, sharedAccess, privateOrigin, sharedHint, sharedPrivateTurn,
  sharedWorldTurn, type ActorBinding, type SharedRecall,
} from "@prism-shadow/ema-actor";
import { escapeXml } from "@prism-shadow/ema-cognition/input-xml.js";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import type { EmaInput } from "@prism-shadow/ema-world/interfaces.js";
import type { Actors } from "./actor-host.js";
import type { PersonaChatSession } from "./chat-session.js";

// Without an installed contact provider there is no evidence of a paired peer.
export function contactFor(world:string, channel:string, persona:string, config?:EmaGlobalConfig, actors?:Pick<Actors,"local">) {
  return actors?.local?.(world)?.contact?.route(world, channel, persona, config);
}

// A provisioned actor never falls through to another installation's grant.
export function boundActor(dir:string,project:string,actors?:Actors) {
 const id=basename(dir);
 if (!actors || actors.status(id).state==="unmanaged") return actorBinding(dir,project,"studio:chat");
 const root=actors.space(id);
 return root ? actorBinding(dir,project,"studio:chat",root) : undefined;
}

const message = (m: EmaInput) => ({ id: m.id, at: m.timestamp, sender: m.sender.id, content: m.content });

type Local = {
  at: number; input: EmaInput; chat: PersonaChatSession; scene?: string;
  binding?: ActorBinding; visible?: readonly SharedRecall[];
};

function local({ at, input, chat, scene, binding, visible }: Local) {
  if (!privateOrigin(input.world, input.partId) || input.sender.id !== "player" ||
      input.metadata?.targetPersona !== chat.personaId) return;
  const turn = binding?.persona === chat.personaId && visible?.length
    ? sharedPrivateTurn(binding, { at, inputs: [message(input)], visible }) : undefined;
  let hint = sharedHint(turn, "private");
  // The last receipt on this exact conversation is not a fresh physical observation.
  if (scene) for (let i = chat.messages.length - 1; i >= 0; i--) {
    const row = chat.messages[i];
    if (row.world !== input.world || row.channel !== input.partId) continue;
    const receipt = row.role === "companion" && row.speaker === chat.personaId && row.worldReceipt;
    if (receipt && receipt.world === scene) {
      const stage = receipt.stage === "started" ? "开始了，不代表完成" : receipt.stage === "completed" ? "完成" :
        receipt.stage === "cancelled" ? "已中断" : receipt.stage === "rejected" ? "未执行" : "未确认";
      hint = "\n上次" + escapeXml(receipt.label || "行动") + "的回执：" + stage + "。以本轮状态为准，不自动重做。" + hint;
    }
    break;
  }
  return { hint, worlds: { invitation: turn?.invitation }, finish: (spoken: boolean) => turn?.finish(spoken, Date.now()) };
}

// Identity and the current batch are available without a memory implementation.
export function contactTurn(dir: string, project: string, persona: string, config: EmaGlobalConfig | undefined,
  world: string, channel: string, at: number, batch: readonly EmaInput[] = [], preview = false, actors?: Actors) {
  const eligible = !preview && basename(dir) === persona && batch.every(m =>
    m.world === world && m.partId === channel && m.id &&
    (m.metadata?.targetPersona === undefined || m.metadata.targetPersona === persona));
  const current = { at, eligible };
  if (eligible) try {
    const route = contactFor(world, channel, persona, config, actors);
    const binding = route && boundActor(dir, project, actors);
    if (route && binding?.persona === persona) {
      const contact = sharedAccess(binding, route, at), inputs = batch.map(message);
      if (contact && contactInputs(route, contact, inputs)) return { ...current, peer: { binding, route, contact, inputs } };
    }
  } catch { /* A missing or revoked pairing must not prevent ordinary conversation. */ }
  return { ...current, peer: undefined };
}

function remote({ at, peer }: ReturnType<typeof contactTurn>) {
  const turn = peer && sharedWorldTurn(peer.binding, peer.route, { at, inputs:peer.inputs, contact:peer.contact });
  return { hint: sharedHint(turn, "world", !!peer?.inputs.length), worlds: { invitation: turn?.invitation },
    finish: (spoken: boolean) => turn?.finish(spoken, Date.now()) };
}

export const encounter = { local, remote };
