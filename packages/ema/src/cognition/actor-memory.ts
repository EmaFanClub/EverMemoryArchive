import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { ActorStore, ActorStoreError, historyWindow, type ActorMessage, type ActorStoreChat } from "../actor-store.js";
import { normalizeFriendlySpeakerName, worldSpeaker } from "../channel.js";
import { verbatimScenes } from "../compaction/verbatim.js";
import type { ActorFrame } from "./actor-turn.js";
import { withSnapshot } from "./history-window.js";
import { unseen, type ActorAudience, type ActorSession } from "./actor-session.js";
import type { EpochMemoryIndexItem, LiveConversationTurn, SceneMemoryIndexItem } from "./types.js";

export { normalizeFriendlySpeakerName, worldSpeaker };
export type { ActorMessage } from "../actor-store.js";

export interface ActorScene {
  scene: string;
  summary: string;
  keyFacts?: string[];
  epoch?: true;
}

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

const turnId = (session:string, end:number) => session + "#" + end;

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
const plain = (v:unknown) => typeof v === "string" ? v.replace(/[\p{C}\s]+/gu," ").trim() : "";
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
  sameSpeaker(i:number,j:number):boolean;
};
const isSnapshot=<T>(log:T|ActorEvidence<T>):log is ActorEvidence<T> => (log as ActorEvidence<T>)?.[signed]===true;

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
  // Compare only positions returned by lines(). A private exchange is
  // indexed by its reply; a public reply has no visitor of its own.
  function visitor(i:number) {
    if (i>=length) return;
    const m=row(messages[i]);
    const sender=m.role==="companion" && (!m.world || privateOrigin(m.world,m.channel)) ? row(messages[i-1]) : m;
    return sender.role==="user" && words(sender.senderId).trim() ? sender : undefined;
  }
  function sameSpeaker(i:number,j:number) {
    const a=visitor(i), b=visitor(j);
    return !!a && !!b && a.world===b.world && a.channel===b.channel && a.senderId===b.senderId;
  }
  return {[signed]:true,chat,actor,now,audience,messages,lines,sameSpeaker};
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

/** A mixed epoch can't be shown as a whole. Fall back to its own visible
 * children, never the other sources, a missing parent or an orphan. */
function* rollups(epochs: EpochMemoryIndexItem[], parents: Map<string, string>) {
  for (const ep of epochs) {
    if (!ep?.epochId || !Array.isArray(ep.sourceSceneIds) || !ep.sourceSceneIds.length) continue;
    const visible = (id: string) => parents.get(id) === ep.epochId;
    if (ep.sourceSceneIds.every(visible)) yield ep;
    else yield* ep.sourceSceneIds.filter(visible);
  }
}

/** The installed agent prefix is shared by every audience. Only authored
 * background belongs there, never live dialogue (including older unscoped D0). */
export function prefixMemory(index: SceneMemoryIndexItem[], epochs: EpochMemoryIndexItem[] = []) {
  const authored = index.filter(m => !m.scope && m.chapter !== "live_runtime" && !m.sceneId.startsWith("live_"));
  const parents = new Map(authored.map(m => [m.sceneId, m.rolledUpIntoEpochId ?? ""]));
  const l1MemoryIndex: EpochMemoryIndexItem[] = [];
  const separate = new Set<string>();
  for (const item of rollups(epochs, parents)) {
    if (typeof item === "string") separate.add(item);
    else l1MemoryIndex.push(item);
  }
  const memoryIndex = authored.map(m => separate.has(m.sceneId) ? { ...m, rolledUpIntoEpochId: undefined } : m);
  return { memoryIndex, l1MemoryIndex };
}

const SCENE_BYTES = 4096;

// The empty field already paid for its quotes. Only an overflowing value
// needs a code-point walk, reserving three UTF-8 bytes for the ellipsis.
function sceneText(text: string, room: number) {
  if (text.length <= room && sizeOf(text) - 2 <= room) return text;
  let end = 0;
  for (const char of text) {
    room -= sizeOf(char) - 2;
    if (room < 3) break;
    end += char.length;
  }
  return end ? text.slice(0, end) + "…" : "";
}

function scene(id: string, text: unknown, facts: unknown, select: (v: unknown) => string, epoch = false): ActorScene | undefined {
  const item: ActorScene = { scene:id, summary:"", ...(epoch ? { epoch:true } : {}) };
  item.summary = sceneText(select(text), SCENE_BYTES - sizeOf([item]));
  let room = SCENE_BYTES - sizeOf([{ ...item, keyFacts:[""] }]);
  for (const fact of list(facts)) {
    if (room <= 0) break;
    const value = select(fact);
    if (!value) continue;
    const line = sceneText(value, room);
    if (line) (item.keyFacts ??= []).push(line);
    if (line !== value) break;
    room -= sizeOf(line) + 1; // next comma and quoted field
  }
  return item.summary || item.keyFacts ? item : undefined;
}

// Forward-only stores retain the same bounded tail. Preserve the final
// exchange intact until the caller knows the real presentation budget.
function suffix<T>(limit:number, cost:(item:T,next?:T)=>number) {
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

type SceneSource = {directory: string; space?: string; persona?: string};

/** One bounded view of existing L0/L1 evidence. No preference extraction,
 * reclassification, second index or writeback. Large files stream the L0s. */
export function sceneWindow(source: SceneSource): ActorScene[] {
  return readScenes(source)?.scenes ?? [];
}

const missing = "没有找到相关经历。";
const compact = (text:string) => text.toLowerCase().replace(/\s+/gu, "");

/** Match a remembered fragment, not an inferred topic. Keep the source
 * spelling, and mark both cuts if it falls deep inside a long message. */
function fragment(key:string) {
  return (line:string) => {
    const at = compact(line).indexOf(key);
    if (at < 0) return "";
    if (line.length <= 200) return line;
    let start = 0, offset = 0;
    for (const char of line) {
      if (offset >= at) break;
      start += char.length;
      offset += compact(char).length;
    }
    const left = Array.from(line.slice(Math.max(0,start-96),start)).slice(-48).join("");
    const right = Array.from(line.slice(start,start+300)).slice(0,150).join("");
    return (left.length < start ? "…" : "") + left + right + (start + right.length < line.length ? "…" : "");
  };
}

/** The old D0 envelope was not escaped. Only a single unambiguous boundary
 * with the indexed channel and the writer's ISO timestamp is reversible. */
function legacyInput(text:string, scope:string | undefined) {
  if (!text.startsWith("[")) return text.startsWith("【") ? "" : text;
  const end = text.indexOf("] ");
  if (end < 0 || end !== text.lastIndexOf("] ")) return "";
  const [stamp, channel, speaker, extra] = text.slice(1,end).split(" | ");
  if (channel !== scope || !speaker || speaker === "多人" || extra !== undefined) return "";
  const time = Date.parse(stamp);
  if (!Number.isFinite(time)) return "";
  const iso = new Date(time).toISOString();
  return stamp === iso || stamp === iso.replace(".000Z","Z") ? text.slice(end+2) : "";
}

/** The caller supplies the current actor's snapshot and installed experiences.
 * No audience, file, route or identifier is accepted from the model. */
export function recallMemory(directory:string, source:ActorStoreChat | ActorEvidence<ActorStoreChat>, query:string,
  experience:ActorFrame["experience"] = []):string {
  const actor = basename(directory), key = compact(query);
  const original = isSnapshot(source) ? source : actorEvidence(source,actor,Date.now());
  const {chat} = original;
  if (!key || original.actor !== actor || chat.personaId !== actor || chat.agentId !== actor.replace(/-/g,"_")) return missing;
  if (new ActorStore(directory).head()?.resetId !== chat.resetId) return missing;
  const excerpt = fragment(key);
  const found:string[] = [], matched = new Set<string>();
  const add = (source:string, text:string, at?:number, world?:string, speaker?:string) => {
    if (!text || found.length >= 4) return;
    const date = at ? new Date(at).toLocaleDateString("zh-CN") + " " : "";
    const place = world === "qqbot" ? "QQ" : world === "hd0" ? "Room" : world === "webui" ? "工坊" : code(world);
    const label = [place, clip(speaker,64), source].filter(Boolean).join(" ");
    found.push(date + label + "：「" + text + "」");
  };
  // Same newest-first order as the actor log, including within a batch.
  const quotes = (source:string, world:string, messages:unknown, single:string) => {
    const lines = list(messages);
    for (let i=lines.length-1; i>=0 && found.length<4; --i) {
      const {at, text, speaker} = row(lines[i]);
      const body = lines.length === 1 ? single : text;
      if (typeof body === "string" && typeof at === "string")
        add(source, excerpt(body), Date.parse(at), world, typeof speaker === "string" ? speaker : undefined);
    }
  };

  const session = chat.actorSession;
  for (const {item,start,end,received,sent} of original.lines(undefined,{quotes:true})) {
    const visitor = excerpt(received);
    const self = excerpt(sent);
    if (!visitor && !self) continue;
    if (item.world && session && start >= session.start) matched.add(turnId(session.id,end));
    const world = item.world ?? item.origin ?? "studio";
    const speaker = item.world ? item.senderName ?? "对方" : undefined;
    add("收到的原话", visitor, item.at, world, speaker);
    add("自己说过", self, item.at, world);
    if (found.length >= 4) break;
  }
  for (let i = experience.length-1; i >= 0 && found.length < 4; --i) {
    add("最近的经历", excerpt(experience[i].text), experience[i].at);
  }
  const index = found.length < 4 && readScenes({directory, persona:actor}, excerpt);
  if (index) {
    for (const scene of verbatimScenes(join(directory,"cold-archive.sqlite"), index.scopes)) {
      for (const turn of scene.items.reverse()) {
        if (turn?.origin !== "live" || turn.sceneId !== scene.sceneId || matched.has(turn.turnId)) continue;
        const {speech, inputText, gtActionText} = turn;
        if (speech) {
          quotes("自己说过", speech.world, speech.sent, gtActionText);
          quotes("收到的原话", speech.world, speech.received, inputText);
        } else {
          // A legacy newline may be either a bubble break or a line break.
          if (typeof gtActionText === "string") {
            for (const line of gtActionText.split("\n").reverse()) add("自己说过", excerpt(line));
          }
          if (typeof inputText === "string") add("收到的原话",
            excerpt(legacyInput(inputText, index.scopes.get(scene.sceneId))));
        }
        if (found.length >= 4) break;
      }
      if (found.length >= 4) break;
    }
    for (const scene of index.scenes.reverse()) {
      add("回忆摘要", scene.summary);
      for (const fact of scene.keyFacts ?? []) add("记下的事", fact);
    }
  }
  return found.join("\n") || missing;
}

function readScenes({directory, space, persona}: SceneSource, excerpt?: (text:string) => string) {
  if (!space && (!persona || basename(directory) !== persona)) return;
  return withSnapshot(join(directory, "cognitive-state.json"), false, (fd, size) => {
    const parents = new Map<string, string>();
    const active = suffix<ActorScene>(SCENE_BYTES,sizeOf), folded = suffix<ActorScene>(SCENE_BYTES,sizeOf);
    const scopes = new Map<string,string>();
    const select = excerpt ? (v: unknown) => excerpt(plain(v)) : plain;
    function take(raw: unknown) {
      const m = row(raw), id = code(m.sceneId);
      if (!id || typeof m.scope !== "string" || !m.scope.trim()) return;
      // An explicit lookup stays scoped. The actor can also recall another
      // route's own scenes, not anonymous legacy data or authored background.
      if (space ? m.scope !== space : m.chapter !== "live_runtime" && !m.scope.includes(":")) return;
      if (excerpt) scopes.set(id, m.scope);
      if (m.rolledUpIntoEpochId) parents.set(id, code(m.rolledUpIntoEpochId));
      const target = m.rolledUpIntoEpochId && !excerpt ? folded : active;
      target.add(scene(id, m.summary, m.keyFacts, select));
    }
    const large = size > 16 * 1024 * 1024;
    const state = large ? historyWindow(fd, "memoryIndex", take) : row(JSON.parse(readFileSync(fd, "utf8")));
    if (persona && state.agentId !== undefined && state.agentId !== persona.replace(/-/g, "_")) return;
    if (!large) list(state.memoryIndex).forEach(take);
    const epochs = list(state.l1MemoryIndex) as EpochMemoryIndexItem[];
    if (!epochs.length) return {scenes:active.items, scopes};
    const children = new Map(folded.items.map(m => [m.scene, m]));
    const view = suffix<ActorScene>(SCENE_BYTES,sizeOf);
    for (const item of rollups(epochs, parents)) {
      view.add(typeof item === "string" ? children.get(item)
        : scene(item.epochId, item.summary, item.consolidatedKeyFacts, select, true));
    }
    active.items.forEach(view.add);
    return {scenes:view.items, scopes};
  });
}
