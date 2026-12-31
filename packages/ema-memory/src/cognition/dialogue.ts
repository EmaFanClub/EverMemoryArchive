import type { ActorMessage } from "@prism-shadow/ema-actor/actor-store.js";
import type { ActorAudience, ActorSession } from "@prism-shadow/ema-actor/cognition/actor-session.js";
import { actorEvidence, type DialogueItem } from "@prism-shadow/ema-actor/cognition/actor-evidence.js";
import type { RouteKey } from "@prism-shadow/ema-core/config.js";
import { isPrivateWorld, privateOrigin } from "@prism-shadow/ema-world/settings.js";

/** Use an installed scope only for the route it actually binds. Outside a
 * pin a fully qualified channel still identifies its own audience. */
export function memoryScope(
  world: string, channel: string, pin?: RouteKey,
): string | undefined {
  if (!world || !channel) return;
  if (isPrivateWorld(world)) return privateOrigin(world, channel) ? "studio:chat" : undefined;
  if (pin?.world === world && pin.channelId === channel) {
    return pin.scope && pin.scope !== "studio:chat" ? pin.scope : undefined;
  }
  return channel.startsWith(world + ":") && channel !== pin?.scope ? channel : undefined;
}

/** Default for identity and evidence together. Callers can pass their actual room. */
export const DEFAULT_ACTOR_CONTEXT_BYTES = 32 * 1024;

/** One row per line or exchange. Print the date and source once per run.
 * For byte accounting either neighbour works: reversing a run changes
 * which row pays for its header, never the size of the header. */
export function dialogueRow(d:DialogueItem, neighbour?:DialogueItem) {
  const time=new Date(d.at).toISOString().slice(0,16);
  const same=neighbour && d.world===neighbour.world && d.origin===neighbour.origin &&
    d.elsewhere===neighbour.elsewhere && Math.floor(d.at/86400000)===Math.floor(neighbour.at/86400000);
  const stamp=same ? time.slice(11) : time+"Z "+(d.elsewhere?"别处:":"")+(d.world??d.origin??"studio");
  return [stamp,d.senderName??"",d.visitor,...(d.self?[d.self]:[])];
}

export const evidence = (x:unknown)=>JSON.stringify(x).replace(/</g,"\\u003c").replace(/>/g,"\\u003e").replace(/&/g,"\\u0026");
export const sizeOf = (value: unknown) => Buffer.byteLength(evidence(value));

export function actorHistory(chat:unknown, actor:string, now:number,
  audience?:ActorAudience, active?:ActorSession, limit=DEFAULT_ACTOR_CONTEXT_BYTES):DialogueItem[] {
  const items:DialogueItem[] = [];
  let bytes = 1;
  for (const {item} of actorEvidence(chat,actor,now,audience).lines(active)) {
    bytes += sizeOf(dialogueRow(item,items.at(-1))) + 1;
    if (items.length && bytes > limit) break;
    items.push(item);
    if (bytes >= limit) break;
  }
  return items.reverse();
}

/** Flat view for callers that display individual lines, not a second history. */
export function actorDialogue(actor: string, messages: readonly ActorMessage[], audience: ActorAudience, active?: ActorSession) {
  type Line = Pick<ActorMessage, "role" | "text" | "at" | "senderName"> & {world:string; elsewhere:boolean};
  const lines: Line[] = [];
  for (const item of actorHistory({personaId:actor, messages}, actor, Date.now(), audience, active)) {
    const source = {world:item.world ?? item.origin ?? "studio", elsewhere:!!item.elsewhere, at:new Date(item.at).toISOString()};
    if (item.visitor) lines.push({...source, role:"user", text:item.visitor, senderName:item.senderName});
    if (item.self) lines.push({...source, role:"companion", text:item.self});
  }
  return lines;
}

// Forward-only stores retain the same bounded tail. Preserve the final
// exchange intact until the caller knows the real presentation budget.
export function suffix<T>(limit:number, cost:(item:T,next?:T)=>number) {
  const items:T[]=[];
  let bytes=1;
  function add(item?:T) {
    if (!item) return;
    bytes+=cost(item,items.at(-1))+1;
    items.push(item);
    while (items.length>1 && bytes>limit) bytes-=cost(items.shift()!,items[0])+1;
  }
  return { items, add };
}
