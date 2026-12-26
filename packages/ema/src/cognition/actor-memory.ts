import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { historyWindow, withSnapshot } from "./history-window.js";
import { unseen, type ActorAudience, type ActorSession } from "./actor-session.js";
import type { EpochMemoryIndexItem, LiveConversationTurn, SceneMemoryIndexItem } from "./types.js";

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

/** D0 consumes the same committed evidence as the foreground, not a
 * reconstruction of model output. Group by the actual append transaction:
 * even adjacent device receipts are not answers to an earlier user. No
 * additional worker, wake or paid call is scheduled here. */
export function committedActorTurns(
  log: { personaId:string; messages:readonly ActorMessage[]; actorSession?:ActorSession } | undefined,
  cursors: Readonly<Record<string, number>>,
) {
  const turns: LiveConversationTurn[] = [];
  if (!log?.actorSession) return { sessionId: "", turns };
  const { messages, actorSession: session } = log;
  let previousSender: string | undefined;
  let i = Math.max(session.start, cursors[session.id] ?? 0);
  while (i < messages.length) {
    const m = messages[i];
    // Only World turns already eligible for background consolidation.
    // Private observations and Room receipts keep their existing local source.
    if (!m.world || !m.channel || Object.hasOwn(privateRoutes, m.world) || !startsAt(m.actorTurn, i)) { i++; continue; }
    if (turns.length && (m.world !== turns[0].world || m.channel !== turns[0].channel)) break;
    const first = i++;
    while (i < messages.length && sameBatch(messages[i-1], messages[i])) i++;
    const entries = messages.slice(first, i);
    const received = entries.filter(x => x.role === "user");
    const sent = entries.filter(x => x.role === "companion" && x.speaker === log.personaId);
    if (!received.length && !sent.length) continue;
    const single = received.length === 1 ? received[0] : undefined;
    const sender = single?.senderId;
    turns.push({
      turnId: session.id + "#" + i, turnIndex: i, timestamp: m.at,
      channel: m.channel, world: m.world,
      sender: single ? single.senderName || "对方" : received.length ? "多人" : "自己",
      sameSourceAsPrevious: !!sender && sender === previousSender && first === turns.at(-1)?.turnIndex,
      ...(!sender ? { ambiguousSource: true } : {}),
      inputText: single ? single.text : received.map(x => (x.senderName || "对方") + "：" + x.text).join("\n"),
      actionText: sent.map(x => x.text).join("\n"),
      latentOS: sent[0]?.os || "",
    });
    previousSender = sender;
  }
  return { sessionId:session.id, turns };
}

type Row = Record<string, unknown>;
export const ACTOR_MEMORY_BYTES = 8200;
export type DialogueItem = {
  at: number; visitor: string; self: string; origin?: "webui" | "hd0";
  world?: string; senderName?: string; elsewhere?: boolean;
};
export const row = (v:unknown): Row => v && typeof v==="object" && !Array.isArray(v) ? v as Row : {};
export const list = (v:unknown):unknown[] => Array.isArray(v)?v:[];
export const code = (v:unknown) => typeof v==="string" && /^[\w:.-]{1,100}$/.test(v)?v:"";
const plain = (v:unknown) => typeof v === "string" ? v.replace(/[\p{C}\s]+/gu," ").trim() : "";
export function clip(v:unknown,n:number) {
  const s=plain(v);
  return s.length<=n?s:Array.from(s.slice(0,2*n)).slice(0,n-1).join("")+"…";
}

export function normalizeFriendlySpeakerName(name: string | undefined, fallback: string) {
  const trimmed = name?.trim();
  return !trimmed || /^[0-9a-f]{24,}$/i.test(trimmed) ? fallback : trimmed;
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
  const visitor = clip(a.text, ACTOR_MEMORY_BYTES), self = clip(b.text, ACTOR_MEMORY_BYTES);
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
  const text = clip(m.text, ACTOR_MEMORY_BYTES);
  if (!text) return;
  const senderName = m.role === "user" && typeof m.senderName === "string" && clip(normalizeFriendlySpeakerName(m.senderName, ""), 64);
  return {at, world, visitor:m.role === "user" ? text : "", self:m.role === "companion" ? text : "",
    ...(senderName ? {senderName} : {}), ...(audience && !here ? {elsewhere:true} : {})};
}

/** Walk back only as far as could fit on the wire. Keep the newest unit
 * even if it alone needs fitting. The final projection owns that decision. */
export function actorHistory(chat: unknown, actor: string, now: number,
  audience?: ActorAudience, active?: ActorSession): DialogueItem[] {
  const log = row(chat), items: DialogueItem[] = [];
  if (log.personaId !== actor) return items;
  const messages = list(log.messages);
  let bytes = 1, start = messages.length;
  for (let i = messages.length - 1; i >= 0 && bytes < ACTOR_MEMORY_BYTES; --i) {
    if (active && !unseen(active, i)) {
      if (!active.late || i < active.late[0]) break;
      continue;
    }
    if (i < start) {
      start = i;
      while (start > 0 && sameBatch(row(messages[start - 1]), row(messages[start]))) --start;
    }
    const item = dialogueItem(row(messages[i - 1]), row(messages[i]), i, start, actor, now, audience);
    if (!item) continue;
    bytes += sizeOf(item) + 1;
    if (items.length && bytes > ACTOR_MEMORY_BYTES) break;
    items.push(item);
  }
  return items.reverse();
}

export function privatePairs(chat: unknown, actor: string, space: string, now: number): DialogueItem[] {
  return space === "studio:chat" ? actorHistory(chat,actor,now).filter(item => !item.world) : [];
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
  now: number, audience?: ActorAudience, log?: unknown): DialogueItem[] {
  if (space !== "studio:chat" || basename(directory) !== persona) return [];
  if (log) return actorHistory(log,persona,now,audience);
  return withSnapshot(join(directory, "chat-session.json"), false, (fd, size) => {
    if (size <= 12 * 1024 * 1024) return actorHistory(JSON.parse(readFileSync(fd, "utf8")), persona, now, audience);
    // Large snapshots stream forward. Validate the entire archive before
    // returning the same bounded suffix as the in-memory reader.
    const items: DialogueItem[] = [];
    let previous: Row = {}, i = 0, start = 0, bytes = 1;
    const header = historyWindow(fd, "messages", raw => {
      const current = row(raw);
      if (!sameBatch(previous, current)) start = i;
      const item = dialogueItem(previous, current, i++, start, persona, now, audience);
      previous = current;
      if (!item) return;
      items.push(item);
      bytes += sizeOf(item) + 1;
      while (items.length > 1 && bytes > ACTOR_MEMORY_BYTES) bytes -= sizeOf(items.shift()!) + 1;
    });
    return header.personaId === persona ? items : [];
  }) ?? [];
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

/** One bounded view of existing L0/L1 evidence. No preference extraction,
 * reclassification, second index or writeback. Large files stream the L0s. */
export function sceneWindow({directory, space, persona}: {directory: string; space?: string; persona?: string}): ActorScene[] {
  if (!space && (!persona || basename(directory) !== persona)) return [];
  return withSnapshot(join(directory, "cognitive-state.json"), false, (fd, size) => {
    const parents = new Map<string, string>();
    const active = recentScenes(), folded = recentScenes();
    function take(raw: unknown) {
      const m = row(raw), id = code(m.sceneId);
      if (!id || typeof m.scope !== "string" || !m.scope.trim()) return;
      // An explicit lookup stays scoped. The actor can also recall another
      // route's own scenes, not anonymous legacy data or authored background.
      if (space ? m.scope !== space : m.chapter !== "live_runtime" && !m.scope.includes(":")) return;
      const item = scene(id, m.summary, m.keyFacts);
      if (!m.rolledUpIntoEpochId) return active.add(item);
      parents.set(id, code(m.rolledUpIntoEpochId));
      folded.add(item);
    }
    const large = size > 16 * 1024 * 1024;
    const state = large ? historyWindow(fd, "memoryIndex", take) : row(JSON.parse(readFileSync(fd, "utf8")));
    if (persona && state.agentId !== undefined && state.agentId !== persona.replace(/-/g, "_")) return [];
    if (!large) list(state.memoryIndex).forEach(take);
    const epochs = list(state.l1MemoryIndex) as EpochMemoryIndexItem[];
    if (!epochs.length) return active.items;
    const children = new Map(folded.items.map(m => [m.scene, m]));
    const view = recentScenes();
    for (const item of rollups(epochs, parents)) {
      view.add(typeof item === "string" ? children.get(item)
        : scene(item.epochId, item.summary, item.consolidatedKeyFacts, true));
    }
    active.items.forEach(view.add);
    return view.items;
  }) ?? [];
}
