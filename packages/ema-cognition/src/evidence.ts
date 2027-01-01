import type { ActorMessage, ActorReader } from "@prism-shadow/ema-transcript/reader.js";
import { row, list, code, plain, clip } from "./context-perception.js";
import { isPrivateWorld, privateOrigin } from "@prism-shadow/ema-world/settings.js";
import { normalizeFriendlySpeakerName, worldSpeaker } from "./speaker.js";
import type { ActorSession } from "@prism-shadow/ema-actor";

export interface ActorAudience {
  world: string;
  channel: string;
  scope?: string;
}

type Transcript = Pick<ActorReader, "head" | "scan">;

/** The actor's own message boundaries. One message uses the existing text
 * field; a joined batch needs the separate originals for verbatim recall. */
interface SpeechSource {
  world: string;
  received: { at:string; speaker:string; text?:string }[];
  sent: { at:string; text?:string }[];
}

/**
 * A live conversation turn extracted from an Actor's Route Session trace or transcript (RFC-0006 / RFC-0007).
 */
export interface LiveConversationTurn {
  /** End cursor: message count in the Actor log, turn count in a replay. */
  turnIndex: number;
  /** Stable turn identifier, e.g. "session-619e98db#turn-004" */
  turnId: string;
  /** ISO-8601 timestamp when the user message arrived */
  timestamp: string;
  /** Parsed sender display name or user ID */
  sender: string;
  /** Present when built from the committed Actor log, not a formatted trace. */
  speech?: SpeechSource;
  /** Normalized World from a trusted input or a committed receipt. */
  world?: string;
  /** Parsed channel or world context (e.g. "qq:group:2000000001", "direct") */
  channel: string;
  /** A wake, a batch or an unknown speaker cannot attest a personal follow-up. */
  ambiguousSource?: true;
  /** Resolved locally while reading the Actor log; never export the sender ID. */
  sameSourceAsPrevious?: boolean;
  /** User input text */
  inputText: string;
  /** Online: the note saved with the first confirmed post, if any. Trace replay reads the recorded private expression. */
  latentOS: string;
  /** Online: confirmed posts in this batch. Trace replay uses routed receipts or the recorded local speech. */
  actionText: string;
}

export const turnId = (session:string, end:number) => session + "#" + end;

/** Read one channel's committed batches in order. Adjacent independent
 * receipts are not answers to an earlier user; a reset invalidates the scan. */
export function committedActorTurns(store: Transcript, cursors: Readonly<Record<string, number>>) {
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
    const previous = batch.at(-1);
    if (previous && !sameBatch(previous, m) && !continuesPost(previous, m, i, personaId)) finish();
    if (!batch.length) {
      // Keep private turns local and stop at the next channel.
      if (!m.world || !m.channel || isPrivateWorld(m.world) || !startsAt(m.actorTurn, i)) return true;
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
export type DialogueItem = {
  /** Original receipt position. Local to this view, never serialized. */
  readonly position?: number;
  at: number; visitor: string; self: string; origin?: "webui" | "hd0";
  world?: string; senderName?: string; elsewhere?: boolean;
};

// A new input after an acknowledgement cannot continue its batch.
function sameBatch(a:Row | ActorMessage,b:Row | ActorMessage) {
  return a.actorTurn!==undefined && a.actorTurn===b.actorTurn && a.world===b.world &&
    a.channel===b.channel && !(a.role==="companion" && b.role==="user");
}
// Physical commits keep their own cursors: D0 can run between two ACKs.
// Only the writer can attest that consecutive commits belong to one post.
function continuesPost(a:Row | ActorMessage,b:Row | ActorMessage,i:number,actor:string) {
  const post=b.actorPost;
  return typeof post==="number" && Number.isSafeInteger(post) && post>0 && post<=i &&
    b.actorTurn===i+1 && b.role==="companion" && b.speaker===actor &&
    a.world===b.world && a.channel===b.channel && a.actorTurn!==undefined &&
    (a.role==="user" ? a.actorTurn===post : a.role==="companion" && a.speaker===actor && (a.actorPost??a.actorTurn)===post);
}
const startsAt=(turn:unknown,start:number)=>turn===undefined || turn===start+1;

type Range = {
  first?:number; end?:number; bytes?:number; perRow?:number; retain?:number;
  wanted?:ReadonlySet<number>; visible?:number; quotes?:boolean;
};
type Line = {item:DialogueItem; received:string; sent:string; i:number; start:number; end:number; postEnd:number};
const words=(text:unknown)=>typeof text==="string" ? text : "";

/** Validate once, retaining the original spelling beside its display form.
 * A private exchange is indivisible. Outside it, each bubble stands alone. */
function speech(a:Row, b:Row, i:number, start:number, actor:string, now:number, audience?:ActorAudience) {
  const at=Date.parse(String(b.at)), world=code(b.world);
  if (!Number.isFinite(at) || at>now+1000 || (b.role==="companion" && b.speaker!==actor)) return;
  const local=!b.world || isPrivateWorld(world);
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

export function unseen(session: ActorSession, position: number) {
  if (position >= session.seen) return true;
  const {late} = session;
  if (late) for (let i=0; i<late.length && position>=late[i]; i+=2) {
    if (position<late[i+1]) return true;
  }
  return false;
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
    let start=Math.min(range.end ?? length,length), end=start, postEnd=start;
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
        // A cold record may end at this ACK or any later contiguous ACK of the same post.
        if (!quotes || end>=postEnd || !continuesPost(row(messages[i]),row(messages[end]),end,actor)) postEnd=end;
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
      if (!prior) Object.defineProperty(data.item,"position",{value:i});
      if (!prior && !quotes && (retain-=data.received.length+data.sent.length)>=0) checked.set(i,data);
      yield {i,start,end,postEnd,...data};
    }
  }
  return {[signed]:true,chat,actor,now,audience,messages,lines};
}

/** Protect only what a reused handle heard. A recalled position represents a
 * whole exchange; private messages sent directly need no memory provider. */
export function priorWords(chat:unknown, actor:string, now:number, active?:ActorSession) {
  const result:string[]=[];
  if (!active || active.privateFrom===undefined && !active.recalled?.length) return result;
  const source=actorEvidence(chat,actor,now);
  if (active.recalled?.length) {
    const range={wanted:new Set(active.recalled),end:active.seen,retain:0};
    for (const {item} of source.lines(undefined,range))
      if (!item.world) result.push(item.visitor,item.self);
  }
  const end=Math.min(active.seen,source.messages.length);
  for (let i=active.privateFrom ?? end; i<end; i++) {
    const m=row(source.messages[i]);
    if (m.actorTurn && privateOrigin(m.world,m.channel)) result.push(words(m.text));
  }
  return result;
}

/** Verify a forward-only archive without holding its history in memory.
 * The caller must discard the collected tail if the archive belongs to another actor. */
export function scanDialogue(store: Transcript, actor: string, now: number, audience: ActorAudience | undefined,
  add: (item?: DialogueItem) => void): boolean {
  let previous: Row = {}, start = 0;
  const head = store.scan((message,i) => {
    const current = row(message);
    if (!sameBatch(previous,current)) start = i;
    add(speech(previous,current,i,start,actor,now,audience)?.item);
    previous = current;
  });
  return head?.personaId === actor;
}
