import { basename } from "node:path";
import {
  actorBinding, contactFor, contactInputs, sharedAccess, escapeXml, privateOrigin, sharedHint, sharedPrivateTurn, sharedWorldTurn,
  type ActorBinding, type EmaGlobalConfig, type EmaInput, type SharedRecall, type WorldPost,
} from "@prism-shadow/EverMemoryArchive";
import type { Actors } from "./actor-host.js";
import type { PersonaChatSession } from "./chat-session.js";
import { recallWindow, type Shelf } from "./reading.js";
export { contactFor };

export function routePosts(posts: readonly WorldPost[] | undefined, world: string, channel: string) {
  return (posts ?? []).filter(p => p.world === world && p.channel === channel &&
    p.messageId?.trim() && p.text.trim());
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
  return { hint, choices: turn?.choices ?? [], finish: (spoken: boolean) => turn?.finish(spoken, Date.now()) };
}

// Identity and the current batch are available without a memory implementation.
export function contactTurn(dir: string, project: string, persona: string, config: EmaGlobalConfig | undefined,
  world: string, channel: string, at: number, batch: readonly EmaInput[] = [], preview = false, actors?: Actors, shelf?: Shelf) {
  const eligible = !preview && basename(dir) === persona && batch.every(m =>
    m.world === world && m.partId === channel && m.id &&
    (m.metadata?.targetPersona === undefined || m.metadata.targetPersona === persona));
  const current = { dir, world, channel, at, shelf: eligible ? shelf : undefined };
  if (eligible) try {
    const route = contactFor(world, channel, persona, config);
    const binding = route && boundActor(dir, project, actors);
    if (route && binding?.persona === persona) {
      const contact = sharedAccess(binding, route, at), inputs = batch.map(message);
      if (contact && contactInputs(route, contact, inputs)) return { ...current, peer: { binding, route, contact, inputs } };
    }
  } catch { /* A missing or revoked pairing must not prevent ordinary conversation. */ }
  return { ...current, peer: undefined };
}

function remote({ dir, world, channel, at, shelf, peer }: ReturnType<typeof contactTurn>) {
  const lookup = shelf && recallWindow(dir, shelf, world, channel, at);
  const turn = peer && sharedWorldTurn(peer.binding, peer.route, { at, inputs:peer.inputs, contact:peer.contact });
  return { hint: sharedHint(turn, "world", !!peer?.inputs.length), choices: turn?.choices ?? [], lookup,
    finish: (posts: readonly WorldPost[]) => turn?.finish(routePosts(posts, world, channel).length > 0, Date.now()) };
}

export const encounter = { local, remote };
