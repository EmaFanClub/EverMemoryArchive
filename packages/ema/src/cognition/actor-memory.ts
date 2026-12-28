import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { ActorStore, ActorStoreError, historyWindow, type ActorStoreChat } from "../actor-store.js";
import { normalizeFriendlySpeakerName, worldSpeaker } from "../channel.js";
import { verbatimScenes } from "../compaction/verbatim.js";
import type { ActorFrame } from "./actor-turn.js";
import { withSnapshot } from "./history-window.js";
import { unseen, type ActorAudience, type ActorSession } from "./actor-session.js";
import type { EpochMemoryIndexItem, LiveConversationTurn, SceneMemoryIndexItem } from "./types.js";

export { normalizeFriendlySpeakerName, worldSpeaker };

export interface ActorScene {
  scene: string;
  summary: string;
  keyFacts?: string[];
  epoch?: true;
}

export interface ActorMessage {
  /** One-based start of the committed batch. An independent ACK has no pair. */
  actorTurn?: number;
  os?: string;
  role: "user" | "companion";
  speaker: string;
  world?: string;
  channel?: string;
  text: string;
  at: string;
  senderName?: string;
  senderId?: string;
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
const sizeOf = (value: unknown) => Buffer.byteLength(evidence(value));

/** A private exchange is indivisible. Only a matching committed turn
 * attests silence; a legacy Studio reply may omit its route, not its words. */
function privatePair(a: Row, b: Row, actor: string, now: number, turn: number): DialogueItem | undefined {
  const origin = privateOrigin(a.world, a.channel);
  if (!origin || a.role !== "user" || a.speaker !== "player" || a.senderId !== "player" ||
      b.role !== "companion" || b.speaker !== actor) return;
  const legacy = a.actorTurn === undefined && b.actorTurn === undefined;
  if (legacy) {
    if (origin !== "studio" || (b.world !== undefined && b.world !== a.world) ||
        (b.channel !== undefined && b.channel !== a.channel)) return;
  } else if (a.actorTurn !== turn || b.actorTurn !== turn || b.world !== a.world || b.channel !== a.channel) return;
  const at = Date.parse(String(b.at)), start = Date.parse(String(a.at));
  if (!Number.isFinite(start) || !Number.isFinite(at) || at < start || at > now + 1000) return;
  const visitor = plain(a.text), self = plain(b.text);
  return visitor && (self || (!legacy && b.text === "")) ? {at, visitor, self, ...(origin === "studio" ? {} : {origin})} : undefined;
}

// A commit appends its inputs, then its receipts. Neither a route change
// nor a new input after a receipt can continue the previous batch.
function sameBatch(a: Row | ActorMessage, b: Row | ActorMessage) {
  return a.actorTurn !== undefined && a.actorTurn === b.actorTurn && a.world === b.world &&
    a.channel === b.channel && !(a.role === "companion" && b.role === "user");
}

function startsAt(turn: unknown, start: number) {
  return turn === undefined || turn === start + 1;
}

/** World batches may include several speakers, no reply, or an independent
 * delivery receipt. Keep each real line, never invent a conversational pair. */
function dialogueItem(previous: Row, m: Row, i: number, start: number, actor: string, now: number, audience?: ActorAudience): DialogueItem | undefined {
  const world = code(m.world);
  if (!m.world || (world && Object.hasOwn(privateRoutes, world))) {
    const pair = privatePair(previous, m, actor, now, i);
    if (pair && audience && (previous.world !== audience.world || previous.channel !== audience.channel)) pair.elsewhere = true;
    return pair;
  }
  if (!world || typeof m.channel !== "string" || !m.channel ||
      (m.role !== "user" && !(m.role === "companion" && m.speaker === actor))) return;
  const here = audience?.world === world && audience.channel === m.channel;
  // A bare legacy channel is ambiguous outside its own route. New batches
  // start at their one-based append position; a stale turn cannot start again.
  if (!startsAt(m.actorTurn, start) || (m.actorTurn === undefined && !here && !m.channel.startsWith(world + ":"))) return;
  const at = Date.parse(String(m.at));
  if (!Number.isFinite(at) || at > now + 1000) return;
  const text = plain(m.text);
  if (!text) return;
  const id = typeof m.senderId === "string" ? m.senderId : undefined;
  const name = typeof m.senderName === "string" ? m.senderName : undefined;
  const senderName = m.role === "user" && clip(id ? worldSpeaker(world,m.channel,id,name) : normalizeFriendlySpeakerName(name,""), 64);
  return {at, world, visitor:m.role === "user" ? text : "", self:m.role === "companion" ? text : "",
    ...(senderName ? {senderName} : {}), ...(audience && !here ? {elsewhere:true} : {})};
}

/** Reverse the same append batches used for D0. Keep their actual end,
 * even when a match is an earlier bubble of a multi-message reply. */
export function* dialogue(chat:unknown, actor:string, now:number, audience?:ActorAudience, active?:ActorSession,
  range?:{first:number;end:number;bytes?:number;perRow?:number}) {
  const log = row(chat);
  if (log.personaId !== actor) return;
  const messages = list(log.messages);
  const first=range?.first ?? 0;
  let start = range?.end ?? messages.length, end = start, left=range?.bytes ?? Infinity;
  for (let i = start - 1; i >= first; --i) {
    if (active && !unseen(active, i)) {
      if (!active.late || i < active.late[0]) break;
      continue;
    }
    if (i < start) {
      end = i + 1;
      start = i;
      while (start > 0 && sameBatch(row(messages[start - 1]), row(messages[start]))) {
        if (start===first) return; // The true start of this batch is outside the lookback.
        --start;
      }
    }
    const previous=i===first ? {} : row(messages[i-1]), current=row(messages[i]);
    if (range) {
      // Charge before normalization, including a possible private pair's other half.
      left-=(range.perRow??0)+(typeof current.text==="string" ? Buffer.byteLength(current.text) : 0);
      if (left<0 || (current.role==="companion" && typeof previous.text==="string" && Buffer.byteLength(previous.text)>left)) return;
    }
    const item = dialogueItem(previous,current,i,start,actor,now,audience);
    if (item) yield {item, i, start, end};
  }
}

export function actorHistory(chat:unknown, actor:string, now:number,
  audience?:ActorAudience, active?:ActorSession, limit=DEFAULT_ACTOR_CONTEXT_BYTES):DialogueItem[] {
  const items:DialogueItem[] = [];
  let bytes = 1;
  for (const {item} of dialogue(chat,actor,now,audience,active)) {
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
  const items: DialogueItem[] = [];
  let previous: Row = {}, start = 0, bytes = 1;
  try {
    const head = new ActorStore(directory).scan((message,i) => {
      const current = row(message);
      if (!sameBatch(previous, current)) start = i;
      const item = dialogueItem(previous, current, i, start, persona, now, audience);
      previous = current;
      if (!item) return;
      bytes += sizeOf(dialogueRow(item,items.at(-1))) + 1;
      items.push(item);
      while (items.length > 1 && bytes > limit) bytes -= sizeOf(dialogueRow(items.shift()!,items[0])) + 1;
    });
    return head?.personaId === persona ? items : [];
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

function scene(id: string, text: unknown, facts: unknown, epoch = false): ActorScene | undefined {
  const item: ActorScene = { scene:id, summary:"", ...(epoch ? { epoch:true } : {}) };
  item.summary = sceneText(plain(text), SCENE_BYTES - sizeOf([item]));
  let room = SCENE_BYTES - sizeOf([{ ...item, keyFacts:[""] }]);
  for (const fact of list(facts)) {
    if (room <= 0) break;
    const value = plain(fact);
    if (!value) continue;
    const line = sceneText(value, room);
    if (line) (item.keyFacts ??= []).push(line);
    if (line !== value) break;
    room -= sizeOf(line) + 1; // next comma and quoted field
  }
  return item.summary || item.keyFacts ? item : undefined;
}

function recentScenes() {
  const items: ActorScene[] = [];
  let bytes = 1; // First bracket; one comma or closing bracket per entry.
  function add(item?: ActorScene) {
    if (!item) return;
    items.push(item);
    bytes += sizeOf(item) + 1;
    while (bytes > SCENE_BYTES) bytes -= sizeOf(items.shift()!) + 1;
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
export function recallMemory(directory:string, chat:ActorStoreChat, query:string,
  experience:ActorFrame["experience"] = []):string {
  const actor = basename(directory), key = compact(query);
  if (!key || chat.personaId !== actor || chat.agentId !== actor.replace(/-/g,"_")) return missing;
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
  for (const {item,i,start,end} of dialogue(chat,actor,Date.now())) {
    const message = chat.messages[item.world ? i : i-1];
    const visitor = item.visitor && excerpt(message.text);
    const self = item.self && excerpt(chat.messages[i].text);
    if (!visitor && !self) continue;
    if (item.world && session && start >= session.start) matched.add(turnId(session.id,end));
    const world = item.world ?? item.origin ?? "studio";
    const speaker = item.world && visitor ? worldSpeaker(world,message.channel!,message.senderId,message.senderName) : undefined;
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
    const active = recentScenes(), folded = recentScenes();
    const scopes = new Map<string,string>();
    function select(id:string, summary:unknown, facts:unknown, epoch = false) {
      if (!excerpt) return scene(id, summary, facts, epoch);
      return scene(id, excerpt(plain(summary)), list(facts).map(f => excerpt(plain(f))), epoch);
    }
    function take(raw: unknown) {
      const m = row(raw), id = code(m.sceneId);
      if (!id || typeof m.scope !== "string" || !m.scope.trim()) return;
      // An explicit lookup stays scoped. The actor can also recall another
      // route's own scenes, not anonymous legacy data or authored background.
      if (space ? m.scope !== space : m.chapter !== "live_runtime" && !m.scope.includes(":")) return;
      if (excerpt) scopes.set(id, m.scope);
      if (m.rolledUpIntoEpochId) parents.set(id, code(m.rolledUpIntoEpochId));
      const target = m.rolledUpIntoEpochId && !excerpt ? folded : active;
      target.add(select(id, m.summary, m.keyFacts));
    }
    const large = size > 16 * 1024 * 1024;
    const state = large ? historyWindow(fd, "memoryIndex", take) : row(JSON.parse(readFileSync(fd, "utf8")));
    if (persona && state.agentId !== undefined && state.agentId !== persona.replace(/-/g, "_")) return;
    if (!large) list(state.memoryIndex).forEach(take);
    const epochs = list(state.l1MemoryIndex) as EpochMemoryIndexItem[];
    if (!epochs.length) return {scenes:active.items, scopes};
    const children = new Map(folded.items.map(m => [m.scene, m]));
    const view = recentScenes();
    for (const item of rollups(epochs, parents)) {
      view.add(typeof item === "string" ? children.get(item)
        : select(item.epochId, item.summary, item.consolidatedKeyFacts, true));
    }
    active.items.forEach(view.add);
    return {scenes:view.items, scopes};
  });
}
