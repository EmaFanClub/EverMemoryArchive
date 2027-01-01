import { basename, join } from "node:path";
import { closeSync, constants, fsyncSync, lstatSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { hash } from "node:crypto";
import type { ActorBinding } from "@prism-shadow/ema-penguin/observation.js";
import { withSnapshot } from "@prism-shadow/ema-core/snapshot.js";
import { contactInputs, invitations, sharedRoute, type ContactTurn, type SharedRecall, type SharedRoute } from "@prism-shadow/ema-world/contact.js";
import { privateOrigin } from "@prism-shadow/ema-world/settings.js";
import { boundActor, currentBinding } from "./actor-binding.js";
import { escapeXml } from "@prism-shadow/ema-cognition/input-xml.js";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import type { EmaInput } from "@prism-shadow/ema-world/interfaces.js";
import type { Actors } from "./actor-host.js";
import type { PersonaChatSession } from "./chat-session.js";

// Without an installed contact provider there is no evidence of a paired peer.
export function contactFor(world:string, channel:string, persona:string, config?:EmaGlobalConfig, actors?:Pick<Actors,"local">) {
  return actors?.local?.(world)?.contact?.route(world, channel, persona, config);
}

function readPrivate(file:string, limit:number): Record<string,unknown> {
  if (!constants.O_NOFOLLOW && !lstatSync(file).isFile()) throw Error("untrusted");
  const data = withSnapshot(file, true, (fd,size) =>
    size <= limit ? JSON.parse(readFileSync(fd, "utf8")) : undefined);
  if (!data || typeof data !== "object" || Array.isArray(data)) throw Error("untrusted");
  return data;
}

// Only local recall has no live peer. No event can establish or extend a grant.
export function sharedAccess(b:ActorBinding, target:SharedRoute|null, at=Date.now()) {
  const g = readPrivate(join(b.privateDir, "shared-access.json"), 8192);
  const route = target === null ? g.route : sharedRoute(target), since = g.since;
  if (typeof route !== "string" || !/^[a-f0-9]{64}$/.test(route) || !Number.isSafeInteger(at) ||
      g.v !== 1 || g.key !== b.key || g.actor !== b.persona || g.space !== b.space ||
      g.source !== b.source || g.project !== b.project || g.route !== route ||
      typeof since !== "number" || !Number.isSafeInteger(since) || since <= 0 || since > at) return;
  return { at, route, since, offset:g.offset, activities:g.activities };
}

type Permit = NonNullable<ReturnType<typeof sharedAccess>>;
function ledger(b:ActorBinding, route:SharedRoute|null, permit:Permit) {
  const scopeOf = (g:Permit) => hash("sha256", JSON.stringify([b.key,b.project,b.space,b.source,g.route,g.since,g.activities,g.offset]));
  const scope = scopeOf(permit), file = join(b.privateDir,"shared-moments.json");
  const load = () => lstatSync(file,{throwIfNoEntry:false}) ? readPrivate(file,32768) : undefined;
  const saved = load();
  return invitations(saved, scope, permit, permit.at, (next, now) => {
    // Publish only on the same installation, live consent and unchanged ledger.
    const lock = file+".lock";
    let fd:number|undefined, published=false;
    try {
      fd=openSync(lock,"wx",0o600);
      if (!currentBinding(b)) return false;
      const live=sharedAccess(b,route,now);
      if (!live || scopeOf(live)!==scope || JSON.stringify(load())!==JSON.stringify(saved)) return false;
      writeFileSync(fd,JSON.stringify(next));
      fsyncSync(fd);
      renameSync(lock,file);
      published=true;
      return true;
    } catch { return false; }
    finally {
      if (fd!==undefined) closeSync(fd);
      if (fd!==undefined&&!published) try { unlinkSync(lock); } catch {}
    }
  });
}

export function sharedRecall(b:ActorBinding, now:number):SharedRecall[] {
  try {
    const permit=currentBinding(b) && sharedAccess(b,null,now);
    if (permit) return ledger(b,null,permit)?.rows ?? [];
  } catch { /* No trusted snapshot. */ }
  return [];
}

// The present peer is known even without an archive. Only Memory opens the ledger.
export function paired(b:ActorBinding, route:SharedRoute|null, turn:ContactTurn) {
  try {
    if (!route && !currentBinding(b)) return;
    const permit=sharedAccess(b,route,turn.at);
    if (!permit || !contactInputs(route,permit,turn.inputs)) return;
    return () => {
      try { return ledger(b,route,permit)?.open(route,turn); } catch { return; }
    };
  } catch { return; }
}

const message = (m: EmaInput) => ({ id: m.id, at: m.timestamp, sender: m.sender.id, content: m.content });

export function onRoute(m:EmaInput, world:string, channel:string, persona:string) {
  return m.world === world && m.partId === channel &&
    (m.metadata?.targetPersona === undefined || m.metadata.targetPersona === persona);
}

function invitation(peer:ReturnType<typeof paired>) {
  const turn = peer?.();
  return { hint: turn?.hint ?? "", worlds: { invitation: turn?.invitation },
    finish: (spoken: boolean) => turn?.finish(spoken, Date.now()) };
}

type Local = {
  at: number; input: EmaInput; chat: PersonaChatSession; scene?: string;
  binding?: ActorBinding; visible?: readonly SharedRecall[];
};

function local({ at, input, chat, scene, binding, visible }: Local) {
  if (!privateOrigin(input.world, input.partId) || input.sender.id !== "player" ||
      input.metadata?.targetPersona !== chat.personaId) return;
  const turn = invitation(binding?.persona === chat.personaId && visible?.length
    ? paired(binding, null, { at, inputs: [message(input)], visible }) : undefined);
  // The last receipt on this exact conversation is not a fresh physical observation.
  if (scene) for (let i = chat.messages.length - 1; i >= 0; i--) {
    const row = chat.messages[i];
    if (row.world !== input.world || row.channel !== input.partId) continue;
    const receipt = row.role === "companion" && row.speaker === chat.personaId && row.worldReceipt;
    if (receipt && receipt.world === scene) {
      const stage = receipt.stage === "started" ? "开始了，不代表完成" : receipt.stage === "completed" ? "完成" :
        receipt.stage === "cancelled" ? "已中断" : receipt.stage === "rejected" ? "未执行" : "未确认";
      turn.hint = "\n上次" + escapeXml(receipt.label || "行动") + "的回执：" + stage + "。以本轮状态为准，不自动重做。" + turn.hint;
    }
    break;
  }
  return turn;
}

// Identity and the current batch are available without a memory implementation.
export function contactTurn(dir: string, project: string, persona: string, config: EmaGlobalConfig | undefined,
  world: string, channel: string, at: number, batch: readonly EmaInput[] = [], preview = false, actors?: Actors) {
  const eligible = !preview && basename(dir) === persona && batch.every(m => m.id && onRoute(m,world,channel,persona));
  if (eligible) try {
    const route = contactFor(world, channel, persona, config, actors);
    const binding = route && boundActor(dir, project, actors);
    if (route && binding?.persona === persona) {
      return { eligible, peer: paired(binding, route, { at, inputs:batch.map(message) }) };
    }
  } catch { /* A missing or revoked pairing must not prevent ordinary conversation. */ }
  return { eligible, peer: undefined };
}

export const encounter = { local, remote: ({peer}:ReturnType<typeof contactTurn>) => invitation(peer) };
