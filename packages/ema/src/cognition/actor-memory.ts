import { readFileSync } from "node:fs";
import { join } from "node:path";
import { historyWindow, withSnapshot } from "./history-window.js";
import { unseen, type ActorAudience, type ActorSession } from "./actor-session.js";
import type { EpochMemoryIndexItem, LiveConversationTurn, SceneMemoryIndexItem } from "./types.js";

export interface ActorScene {
  scene: string;
  summary: string;
  keyFacts?: string[];
  epoch?: true;
}

interface Message {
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

/** Use an installed scope only for the route it actually binds. Outside a
 * pin a fully qualified channel still identifies its own audience. */
export function memoryScope(
  world: string, channel: string, pin?: { world: string; channelId: string; scope: string },
): string | undefined {
  if (!world || !channel) return;
  if (world === "studio") return channel === "studio:chat" ? channel : undefined;
  if (pin?.world === world && pin.channelId === channel) {
    return pin.scope && pin.scope !== "studio:chat" ? pin.scope : undefined;
  }
  return channel.startsWith(world + ":") && channel !== pin?.scope ? channel : undefined;
}

/** A previously submitted turn is already in the warm transport. A device
 * ACK may arrive at any time, including during a different incoming turn. */
export function actorDialogue(
  actor: string, messages: readonly Message[], audience: ActorAudience, active?: ActorSession,
) {
  const lines: Pick<Message, "role" | "text" | "at" | "senderName" | "senderId">[] = [];
  for (let i = messages.length - 1; i >= 0 && lines.length < 12; --i) {
    if (active && !unseen(active, i)) {
      if (!active.late || i < active.late[0]) break;
      continue;
    }
    const m = messages[i];
    if (m.world !== audience.world || m.channel !== audience.channel ||
        (m.role !== "user" && !(m.role === "companion" && m.speaker === actor))) continue;
    const text = clip(m.text, 240);
    if (text) lines.unshift({ role:m.role, text, at:m.at, senderName:m.senderName, senderId:m.senderId });
  }
  return lines;
}

/** D0 consumes the same committed evidence as the foreground, not a
 * reconstruction of model output. Group by the actual append transaction:
 * even adjacent device receipts are not answers to an earlier user. No
 * additional worker, wake or paid call is scheduled here. */
export function committedActorTurns(
  log: { personaId:string; messages:readonly Message[]; actorSession?:ActorSession },
  cursors: Readonly<Record<string, number>>,
) {
  const session = log.actorSession;
  if (!session) return;
  const turns: LiveConversationTurn[] = [];
  const { messages } = log;
  let i = Math.max(session.start, cursors[session.id] ?? 0);
  while (i < messages.length) {
    const m = messages[i];
    // Only World turns already eligible for background consolidation.
    // Private observations and Room receipts keep their existing local source.
    if (!m.world || !m.channel || m.world === "studio") { i++; continue; }
    if (turns.length && (m.world !== turns[0].world || m.channel !== turns[0].channel)) break;
    const first = i++;
    if (m.actorTurn !== undefined) {
      while (i < messages.length && messages[i].actorTurn === m.actorTurn &&
        messages[i].world === m.world && messages[i].channel === m.channel) i++;
    }
    const entries = messages.slice(first, i);
    const received = entries.filter(x => x.role === "user");
    const sent = entries.filter(x => x.role === "companion" && x.speaker === log.personaId);
    if (!received.length && !sent.length) continue;
    const sender = (x: Message) => x.senderName || "对方";
    turns.push({
      turnId: session.id + "#" + i, turnIndex: i, timestamp: m.at,
      channel: m.channel, world: m.world,
      sender: !received.length ? "自己" : received.length === 1 ? sender(m) : "多人",
      ...(received.length !== 1 ? { ambiguousSource: true as const } : {}),
      inputText: received.map(x => received.length === 1 ? x.text : sender(x) + "：" + x.text).join("\n"),
      actionText: sent.map(x => x.text).join("\n"),
      latentOS: sent[0]?.os || "",
    });
  }
  return { sessionId:session.id, turns };
}

type Row = Record<string, unknown>;
export type Pair = { at: number; visitor: string; self: string };
export const row = (v:unknown): Row => v && typeof v==="object" && !Array.isArray(v) ? v as Row : {};
export const list = (v:unknown):unknown[] => Array.isArray(v)?v:[];
export const code = (v:unknown) => typeof v==="string" && /^[\w:.-]{1,100}$/.test(v)?v:"";
export function clip(v:unknown,n:number) {
  if(typeof v!=="string")return "";
  const s=v.replace(/[\p{C}\s]+/gu," ").trim();
  return s.length<=n?s:Array.from(s.slice(0,2*n)).slice(0,n-1).join("")+"…";
}

function privatePair(a: Row, b: Row, actor: string, space: string, now: number): Pair | undefined {
  if(a.role!=="user"||a.world!=="studio"||a.channel!==space||a.speaker!=="player"||a.senderId!=="player"||
     b.role!=="companion"||b.speaker!==actor||
     (b.world!==undefined && b.world!=="studio")||(b.channel!==undefined && b.channel!==space))return;
  const at=Date.parse(String(b.at)),start=Date.parse(String(a.at));
  if(!Number.isFinite(start)||!Number.isFinite(at)||at<start||at>now+1000)return;
  const visitor=clip(a.text,180),self=clip(b.text,200);
  return visitor && self ? {at, visitor, self} : undefined;
}

/** Only closed adjacent private pairs. Older companion entries have no channel:
 * require their exact authenticated predecessor. Never recover an orphan or OS. */
export function privatePairs(chat:unknown,actor:string,space:string,now:number):Pair[] {
  const data=row(chat),pairs:Pair[]=[];
  if(data.personaId!==actor || space!=="studio:chat")return pairs;
  const items=list(data.messages);
  for(let i=items.length-1;i>0 && pairs.length<6;i--){
    const pair = privatePair(row(items[i-1]), row(items[i]), actor, space, now);
    if (pair) pairs.unshift(pair);
  }
  return pairs;
}

export function dialogueWindow({ directory, persona, space }: {directory:string; persona:string; space:string}, now: number): Pair[] {
  if (space !== "studio:chat") return [];
  return withSnapshot(join(directory, "chat-session.json"), false, (fd, size) => {
    if (size <= 12 * 1024 * 1024) {
      return privatePairs(JSON.parse(readFileSync(fd, "utf8")), persona, space, now);
    }
    // Filter adjacent pairs before trimming: never stitch across worlds.
    const pairs: Pair[] = [];
    let previous: Row = {};
    const header = historyWindow(fd, "messages", item => {
      const current = row(item);
      const pair = privatePair(previous, current, persona, space, now);
      if (pair && pairs.push(pair) > 6) pairs.shift();
      previous = current;
    });
    return header.personaId === persona ? pairs : [];
  }) ?? [];
}

/** A roll-up is visible only if every immutable source is visible and
 * belongs to this epoch. Unknown and mixed origins do not become public. */
function covered(ep: EpochMemoryIndexItem, parents: Map<string, string>) {
  return !!ep?.epochId && Array.isArray(ep.sourceSceneIds) && ep.sourceSceneIds.length > 0 &&
    ep.sourceSceneIds.every(id => parents.get(id) === ep.epochId);
}

/** The installed agent prefix is shared by every audience. Only authored
 * background belongs there, never live dialogue (including older unscoped D0). */
export function prefixMemory(index: SceneMemoryIndexItem[], epochs: EpochMemoryIndexItem[] = []) {
  const memoryIndex = index.filter(m => !m.scope && m.chapter !== "live_runtime" && !m.sceneId.startsWith("live_"));
  const parents = new Map(memoryIndex.map(m => [m.sceneId, m.rolledUpIntoEpochId ?? ""]));
  return { memoryIndex, l1MemoryIndex: epochs.filter(ep => covered(ep, parents)) };
}

function scene(id: string, text: unknown, facts: unknown, epoch = false): ActorScene | undefined {
  const summary = clip(text, 240);
  const keyFacts = list(facts).map(x => clip(x, 160)).filter(Boolean);
  if (!summary && !keyFacts.length) return;
  return { scene:id, summary, ...(keyFacts.length ? { keyFacts } : {}), ...(epoch ? { epoch:true } : {}) };
}

/** One bounded view of existing L0/L1 evidence. No preference extraction,
 * reclassification, second index or writeback. Large files stream the L0s. */
export function sceneWindow({directory, space}: {directory: string; space?: string}): ActorScene[] {
  if (!space) return [];
  return withSnapshot(join(directory, "cognitive-state.json"), false, (fd, size) => {
    const parents = new Map<string, string>();
    const scenes: ActorScene[] = [];
    let bytes = 0;
    function add(item: ActorScene | undefined, older = false) {
      if (!item) return;
      const cost = Buffer.byteLength(JSON.stringify(item));
      if (cost > 4096 || (older && bytes + cost > 4096)) return;
      if (older) scenes.unshift(item); else scenes.push(item);
      bytes += cost;
      while (bytes > 4096) bytes -= Buffer.byteLength(JSON.stringify(scenes.shift()));
    }
    function take(raw: unknown) {
      const m = row(raw), id = code(m.sceneId);
      if (m.scope !== space || !id) return;
      if (m.rolledUpIntoEpochId) parents.set(id, code(m.rolledUpIntoEpochId));
      else add(scene(id, m.summary, m.keyFacts));
    }
    const large = size > 16 * 1024 * 1024;
    const state = large ? historyWindow(fd, "memoryIndex", take) : row(JSON.parse(readFileSync(fd, "utf8")));
    if (!large) list(state.memoryIndex).forEach(take);
    const epochs = list(state.l1MemoryIndex) as EpochMemoryIndexItem[];
    for (let i = epochs.length - 1; i >= 0; --i) {
      const ep = epochs[i];
      if (covered(ep, parents)) add(scene(ep.epochId, ep.summary, ep.consolidatedKeyFacts, true), true);
    }
    return scenes;
  }) ?? [];
}
