import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { ActorStore, historyWindow, type ActorStoreChat } from "#actor/actor-store.js";
import { actorEvidence, clip, code, isSnapshot, list, plain, row, sizeOf, suffix, turnId, type ActorEvidence, type Episode } from "#actor/cognition/actor-evidence.js";
import { withSnapshot } from "#actor/cognition/history-window.js";
import { coldArchive, readStoredScenes, verbatimScenes } from "../archive/verbatim.js";
import type { EpochMemoryIndexItem, SceneMemoryIndexItem } from "../records.js";

export interface ActorScene {
  scene: string;
  summary: string;
  keyFacts?: string[];
  epoch?: true;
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
  experience:Episode[] = []):string {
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
    for (const scene of verbatimScenes(coldArchive(directory).archiveDbPath, index.scopes, index.revision)) {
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
  try {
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
    const stored = readStoredScenes(directory, take);
    const state = stored ?? withSnapshot(coldArchive(directory).statePath, false, (fd, size) => {
      if (size > 16 * 1024 * 1024) return historyWindow(fd, "memoryIndex", take);
      const legacy = row(JSON.parse(readFileSync(fd, "utf8")));
      list(legacy.memoryIndex).forEach(take);
      return legacy;
    });
    if (!state || persona && state.agentId !== undefined && state.agentId !== persona.replace(/-/g, "_")) return;
    const revision = stored?.updatedAt ?? null;
    const epochs = list(state.l1MemoryIndex) as EpochMemoryIndexItem[];
    if (!epochs.length) return {scenes:active.items, scopes, revision};
    const children = new Map(folded.items.map(m => [m.scene, m]));
    const view = suffix<ActorScene>(SCENE_BYTES,sizeOf);
    for (const item of rollups(epochs, parents)) {
      view.add(typeof item === "string" ? children.get(item)
        : scene(item.epochId, item.summary, item.consolidatedKeyFacts, select, true));
    }
    active.items.forEach(view.add);
    return {scenes:view.items, scopes, revision};
  } catch { return; } // Damaged storage is not permission to re-open a superseded index.
}
