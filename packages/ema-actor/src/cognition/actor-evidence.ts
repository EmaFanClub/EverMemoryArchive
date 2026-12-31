import { basename } from "node:path";
import { ActorStore, ActorStoreError, type ActorMessage } from "../actor-store.js";
import { normalizeFriendlySpeakerName, worldSpeaker } from "../contact.js";
import { unseen, type ActorAudience, type ActorSession, type LiveConversationTurn } from "./actor-session.js";

export { normalizeFriendlySpeakerName, worldSpeaker };
export type { ActorMessage } from "../actor-store.js";

const privateRoutes = { studio:"studio:chat", webui:"webui:chat", hd0:"hd0:room" } as const;
type Origin = keyof typeof privateRoutes;

/** Source of a local conversation, not the grant that owns its archive.
 * Studio records predate the distinction: never infer a room or a device. */
export function privateOrigin(world: unknown, channel: unknown): Origin | undefined {
  if (typeof world !== "string" || !Object.hasOwn(privateRoutes, world)) return;
  const origin = world as Origin;
  return privateRoutes[origin] === channel ? origin : undefined;
}

/** Use an installed scope only for the route it actually binds. Outside a
 * pin a fully qualified channel still identifies its own audience. */
export function memoryScope(
  world: string, channel: string, pin?: { world: string; channelId: string; scope: string },
): string | undefined {
  if (!world || !channel) return;
  if (Object.hasOwn(privateRoutes, world)) return privateOrigin(world, channel) ? "studio:chat" : undefined;
  if (pin?.world === world && pin.channelId === channel) {
    return pin.scope && pin.scope !== "studio:chat" ? pin.scope : undefined;
  }
  return channel.startsWith(world + ":") && channel !== pin?.scope ? channel : undefined;
}

export const turnId = (session:string, end:number) => session + "#" + end;

/** D0 consumes the same committed evidence as the foreground, not a
 * reconstruction of model output. Group by the actual append transaction:
 * even adjacent device receipts are not answers to an earlier user. No
 * additional worker, wake or paid call is scheduled here. */
export function committedActorTurns(store: ActorStore, cursors: Readonly<Record<string, number>>) {
  const turns: LiveConversationTurn[] = [];
  const head = store.head();
  if (!head?.actorSession) return { sessionId: "", turns };
  const {actorSession:session, personaId} = head;
  const from = Math.max(session.start, cursors[session.id] ?? 0);
  const batch: ActorMessage[] = [];
  let first = from, previousSender: string | undefined;
  function finish() {
    const m = batch[0], end = first + batch.length;
    const received = batch.filter(x => x.role === "user");
    const sent = batch.filter(x => x.role === "companion" && x.speaker === personaId);
    batch.length = 0;
    if (!received.length && !sent.length) return;
    const single = received.length === 1 ? received[0] : undefined;
    const sender = single?.senderId;
    const line = (x:ActorMessage, count:number) => count === 1 ? {at:x.at} : {at:x.at,text:x.text};
    const incoming = received.map(x => ({...line(x,received.length),
      speaker:worldSpeaker(m.world!, m.channel!, x.senderId, x.senderName),
    }));
    turns.push({
      turnId: turnId(session.id, end), turnIndex: end, timestamp: m.at,
      channel: m.channel!, world: m.world,
      sender: single ? incoming[0].speaker : received.length ? "多人" : "自己",
      speech: {world:m.world!, received:incoming, sent:sent.map(x => line(x,sent.length))},
      sameSourceAsPrevious: !!sender && sender === previousSender && first === turns.at(-1)?.turnIndex,
      ...(!sender ? { ambiguousSource: true } : {}),
      inputText: single ? single.text : incoming.map(x => x.speaker + "：" + x.text).join("\n"),
      actionText: sent.map(x => x.text).join("\n"),
      latentOS: sent[0]?.os || "",
    });
    previousSender = sender;
  }

  const snapshot = store.scan((m, i) => {
    if (batch.length && !sameBatch(batch[batch.length-1], m)) finish();
    if (!batch.length) {
      // Private turns remain local. The next channel starts its own scene.
      if (!m.world || !m.channel || Object.hasOwn(privateRoutes, m.world) || !startsAt(m.actorTurn, i)) return true;
      if (turns.length && (m.world !== turns[0].world || m.channel !== turns[0].channel)) return false;
      first = i;
    }
    batch.push(m);
    return true;
  }, from);
  // A reset between head and scan must never apply the old cursor to a new log.
  if (snapshot?.actorSession?.id !== session.id || snapshot.resetId !== head.resetId) return { sessionId:"", turns:[] };
  if (batch.length) finish();
  return { sessionId:session.id, turns };
}

type Row = Record<string, unknown>;
/** Default for identity and evidence together. Callers can pass their actual room. */
export const DEFAULT_ACTOR_CONTEXT_BYTES = 32 * 1024;
export type Episode = { at: number; kind: "activity" | "reflection" | "displayed"; text: string };
export type CurrentActivity = { at: number; place: string; activity: string; book?: string; page?: number };
export type DialogueItem = {
  at: number; visitor: string; self: string; origin?: "webui" | "hd0";
  world?: string; senderName?: string; elsewhere?: boolean;
};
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
export const row = (v:unknown): Row => v && typeof v==="object" && !Array.isArray(v) ? v as Row : {};
export const list = (v:unknown):unknown[] => Array.isArray(v)?v:[];
export const code = (v:unknown) => typeof v==="string" && /^[\w:.-]{1,100}$/.test(v)?v:"";
export const plain = (v:unknown) => typeof v === "string" ? v.replace(/[\p{C}\s]+/gu," ").trim() : "";
export function clip(v:unknown,n:number) {
  const s=plain(v);
  return s.length<=n?s:Array.from(s.slice(0,2*n)).slice(0,n-1).join("")+"…";
}

export const evidence = (x:unknown)=>JSON.stringify(x).replace(/</g,"\\u003c").replace(/>/g,"\\u003e").replace(/&/g,"\\u0026");
export const sizeOf = (value: unknown) => Buffer.byteLength(evidence(value));

// A new input after an acknowledgement cannot continue its batch.
function sameBatch(a:Row | ActorMessage,b:Row | ActorMessage) {
  return a.actorTurn!==undefined && a.actorTurn===b.actorTurn && a.world===b.world &&
    a.channel===b.channel && !(a.role==="companion" && b.role==="user");
}
const startsAt=(turn:unknown,start:number)=>turn===undefined || turn===start+1;

type Range = {
  first?:number; end?:number; bytes?:number; perRow?:number; retain?:number;
  wanted?:ReadonlySet<number>; visible?:number; quotes?:boolean;
};
type Line = {item:DialogueItem; received:string; sent:string; i:number; start:number; end:number};
const words=(text:unknown)=>typeof text==="string" ? text : "";

/** Validate once, retaining the original spelling beside its display form.
 * A private exchange is indivisible. Outside it, each bubble stands alone. */
function speech(a:Row, b:Row, i:number, start:number, actor:string, now:number, audience?:ActorAudience) {
  const at=Date.parse(String(b.at)), world=code(b.world);
  if (!Number.isFinite(at) || at>now+1000 || (b.role==="companion" && b.speaker!==actor)) return;
  const local=!b.world || Object.hasOwn(privateRoutes,world);
  const source=local ? a : b;
  const elsewhere=audience && (audience.world!==source.world || audience.channel!==source.channel);
  if (local) {
    const origin=privateOrigin(a.world,a.channel), time=Date.parse(String(a.at));
    if (!origin || a.role!=="user" || a.speaker!=="player" || a.senderId!=="player" ||
        b.role!=="companion" || !Number.isFinite(time) || time>at) return;
    const old=a.actorTurn===undefined && b.actorTurn===undefined;
    if (old ? origin!=="studio" || b.world!==undefined && b.world!==a.world || b.channel!==undefined && b.channel!==a.channel
            : a.actorTurn!==i || b.actorTurn!==i || b.world!==a.world || b.channel!==a.channel) return;
    const sent=b.text, received=words(a.text), visitor=plain(received), self=plain(sent);
    if (!visitor || !self && (old || sent!=="")) return;
    const item:DialogueItem={at,visitor,self};
    if (origin!=="studio") item.origin=origin;
    if (elsewhere) item.elsewhere=true;
    return {item,received,sent:words(sent)};
  }
  if (!world || typeof b.channel!=="string" || !b.channel || !startsAt(b.actorTurn,start) ||
      (b.role!=="user" && b.role!=="companion")) return;
  const bare=b.actorTurn===undefined && !b.channel.startsWith(world+":");
  if (bare && (!audience || elsewhere)) return;
  const text=words(b.text), rendered=plain(text);
  if (!rendered) return;
  const user=b.role==="user";
  const item:DialogueItem={at,world,visitor:user ? rendered : "",self:user ? "" : rendered};
  if (user) {
    const name=words(b.senderName), id=words(b.senderId);
    const label=clip(id ? worldSpeaker(world,b.channel,id,name) : normalizeFriendlySpeakerName(name,""),64);
    if (label) item.senderName=label;
  }
  if (elsewhere) item.elsewhere=true;
  return {item,received:user ? text : "",sent:user ? "" : text,bare};
}

const signed=Symbol();
export type ActorEvidence<T=unknown> = {
  readonly [signed]:true; readonly chat:T; readonly actor:string; readonly now:number;
  readonly messages:unknown[]; readonly audience?:ActorAudience;
  lines(active?:ActorSession,range?:Range):IterableIterator<Line>;
};
export const isSnapshot=<T>(log:T|ActorEvidence<T>):log is ActorEvidence<T> => (log as ActorEvidence<T>)?.[signed]===true;

/** Per-turn only. Readers share verified positions but a quote search can
 * walk past the bounded windows without retaining the rest of the archive. */
export function actorEvidence<T>(input:T|ActorEvidence<T>,actor:string,now:number,audience?:ActorAudience):ActorEvidence<T> {
  if (isSnapshot(input) && input.actor===actor && input.now===now && input.audience===audience) return input;
  const chat=isSnapshot(input) ? input.chat : input, log=row(chat);
  const messages=log.personaId===actor ? list(log.messages) : [], length=messages.length;
  const checked=new Map<number,NonNullable<ReturnType<typeof speech>>>();
  function* lines(active?:ActorSession,range:Range={}) {
    const {first=0,quotes,wanted}=range;
    const positions=wanted && [...wanted].filter(Number.isSafeInteger).sort((a,b)=>a-b);
    let {visible=0,retain=Infinity,bytes=Infinity}=range;
    let start=Math.min(range.end ?? length,length), end=start;
    for (let i=start-1; i>=first; --i) {
      // Count the visible suffix by verified evidence, then seek only the
      // requested positions. Never materialize the intervening history.
      if (positions && visible<=0) {
        while (positions.at(-1)!>i) positions.pop();
        if (!positions.length || (i=positions.pop()!)<first) return;
      }
      if (active && !unseen(active,i)) {
        if (!active.late || i<active.late[0]) break;
        continue;
      }
      if (i<start) {
        end=i+1;
        start=i;
        while (start>0 && sameBatch(row(messages[start-1]),row(messages[start]))) {
          if (start===first) return;
          --start;
        }
      }
      const a=i===first ? {} : row(messages[i-1]), b=row(messages[i]);
      if (range.bytes!==undefined) {
        bytes-=(range.perRow??0)+Buffer.byteLength(words(b.text));
        if (bytes<0 || b.role==="companion" && Buffer.byteLength(words(a.text))>bytes) return;
      }
      const prior=checked.get(i), data=prior ?? speech(a,b,i,start,actor,now,audience);
      if (!data || (!data.item.world && i===first) || (quotes && data.bare)) continue;
      if (visible-- > 0) continue;
      if (!prior && !quotes && (retain-=data.received.length+data.sent.length)>=0) checked.set(i,data);
      yield {i,start,end,...data};
    }
  }
  return {[signed]:true,chat,actor,now,audience,messages,lines};
}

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

export function dialogueWindow({directory, persona, space}: {directory:string; persona:string; space:string},
  now: number, audience?: ActorAudience, log?: unknown, limit=DEFAULT_ACTOR_CONTEXT_BYTES): DialogueItem[] {
  if (space !== "studio:chat" || basename(directory) !== persona) return [];
  if (log) return actorHistory(log,persona,now,audience,undefined,limit);
  // The standalone reader keeps only the suffix that could fit on the wire.
  const window=suffix<DialogueItem>(limit,(item,next)=>sizeOf(dialogueRow(item,next)));
  let previous: Row = {}, start = 0;
  try {
    const head = new ActorStore(directory).scan((message,i) => {
      const current = row(message);
      if (!sameBatch(previous, current)) start = i;
      window.add(speech(previous,current,i,start,persona,now,audience)?.item);
      previous = current;
    });
    return head?.personaId === persona ? window.items : [];
  } catch (err) {
    if (err instanceof ActorStoreError) return [];
    throw err;
  }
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
