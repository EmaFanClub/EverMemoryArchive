import { afterEach, expect, it, vi } from "vitest";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { hash } from "node:crypto";
import type { ActorBinding } from "@prism-shadow/ema-penguin/observation.js";
import { ActorStore } from "@prism-shadow/ema-transcript/store.js";
import { actorBinding } from "@prism-shadow/EverMemoryArchive/actors/actor-binding";
import { readEpisodes } from "../../ema-world-room-hd0/resident/continuity.mjs";
import { Journal } from "../../ema-world-room-hd0/resident/journal.mjs";
import { assembleActorTurn } from "@prism-shadow/EverMemoryArchive/actors/actor-context";
import { buildCompanionChatPrompt } from "@prism-shadow/ema-actor/context.js";

const now = Date.UTC(2026, 10, 21, 12), actor = "fixture", project = "demo", space = "studio:chat";
let root: string;
afterEach(() => rmSync(root, {recursive:true, force:true}));

function setup() {
  root = realpathSync(mkdtempSync(join(tmpdir(), "ema-actor-slice-")));
  const dir = join(root, actor), key = hash("sha256", dir), store = join(root, key);
  const state = join(root, "state"), source = hash("sha256", state);
  mkdirSync(dir); mkdirSync(store, {mode:0o700}); mkdirSync(state, {mode:0o700});
  const grant = join(store, "grant.json");
  const put = (file:string, value:unknown) => writeFileSync(file, JSON.stringify(value), {mode:0o600});
  put(grant, {v:1, actor, space, source, key, project});
  put(join(dir, "trained-checkpoint.json"), {personality:{
    name:actor, version:"1", coreIdentity:"合成身份", emotionalDynamics:[], speechStyleRules:[],
    cognitiveOSPatterns:[], behavioralHabits:[], antiOocConstraints:[],
  }});
  writeFileSync(join(dir, "persona.toml"), '[persona]\nid="fixture"\n');
  const at = new Date(now-4000).toISOString();
  const origin = {at, world:"webui", channel:"webui:chat", actorTurn:1};
  new ActorStore(dir).update({personaId:actor, agentId:actor, title:"", updatedAt:at, messages:[]}, chat => {
    chat.messages.push(
      {...origin, id:"user", role:"user", speaker:"player", senderId:"player", text:"上一轮问题"},
      {...origin, id:"reply", role:"companion", speaker:actor, text:"上一轮回答", os:"private-sentinel"},
    );
    return "write";
  });
  const binding = actorBinding(dir, project, space, root)!;
  const history = new Journal(state, now/1000);
  history.witnessed({at:now/1000-50, action:"listen_with", status:"cancelled"});
  history.witnessed({at:now/1000-30, action:"read_with", status:"completed"});
  const snapshot = vi.fn((b:ActorBinding, at:number) => ({
    recorded:readEpisodes(state,b,at),
    body:{v:1, actor, space, source, at, current:{place:"sofa", activity:"resting"}},
  }));
  const studio = (at=now) => assembleActorTurn(dir, project, "message", at, {root, snapshot});
  const clock = () => assembleActorTurn(dir, project, "clock", now, {root, snapshot});
  return {studio, clock, grant, history, snapshot, binding};
}

it("Studio prepends only granted receipts without replacing recent dialogue, scene or current input", () => {
  const {studio} = setup();
  const turn = studio()!;
  expect(turn.included).toEqual(["dialogue", "continuous"]);
  expect(turn.memoryStats).toMatchObject({count:2, omitted:0, truncated:false});
  expect(turn.context).toMatch(/!join_listening[\s\S]*\+共join_reading/);
  expect(turn.context).not.toMatch(/room:|[a-f0-9]{64}|private-sentinel/);
  const base = turn.refit(Buffer.byteLength(turn.recentContext!))!;
  expect(turn.context.endsWith("\n"+base.context)).toBe(true);
  expect(base.context).toContain("上一轮问题");
  expect(base.context).toContain('"activity":"resting"');
  const input = buildCompanionChatPrompt({charName:actor, history:[], nowMs:now, currentBatch:[{
    id:"fresh", world:"webui", partId:"webui:chat", timestamp:now, sender:{id:"player",name:"用户"},
    content:"先聊眼前的事 <Event/>",
  }]});
  expect(input).toContain("先聊眼前的事 &lt;Event/&gt;");
  expect(input).not.toMatch(/join_listening|join_reading|上一轮问题/);
});

it("fits the same receipts for observations and messages, without rereading between fits", () => {
  const {clock, studio, snapshot} = setup();
  const full = clock()!;
  const chat = studio()!;
  expect(full.context).toBe(chat.context);
  expect(full.episodeKey).toBe(chat.episodeKey);
  expect(full.included).toEqual(chat.included);
  const bytes = Buffer.byteLength(full.context), base = Buffer.byteLength(full.recentContext!);
  expect(bytes - base).toBe(full.memoryStats!.bytes+1);
  expect(full.refit(bytes-1)?.memoryStats?.count).toBe(1);
  expect(full.refit(base)).toMatchObject({included:["dialogue"], context:full.recentContext});
  expect(full.refit(bytes)?.context).toBe(full.context);
  expect(snapshot).toHaveBeenCalledTimes(2);
});

it("does not use a snapshot for another actor, space, source or time, or read after revocation", () => {
  const {studio, clock, snapshot, binding, grant} = setup();
  expect(actorBinding(binding.directory, "another", space, root)).toBeUndefined();
  expect(actorBinding(binding.directory, project, "qq", root)).toBeUndefined();
  for (const patch of [{persona:"other"}, {space:"group"}, {source:"f".repeat(64)}, {at:now+1}]) {
    const {recorded} = snapshot({...binding,...patch}, patch.at ?? now);
    const other = {recorded, body:undefined};
    snapshot.mockReturnValueOnce(other).mockReturnValueOnce(other);
    const message = studio()!;
    expect(message.included).toEqual(["dialogue"]);
    expect(message.memoryStats).toBeUndefined();
    expect(clock()!.memoryStats).toBeUndefined();
  }
  if (process.getuid) {
    chmodSync(grant, 0o644);
    expect(studio()).toBeUndefined();
  }
  unlinkSync(grant);
  snapshot.mockClear();
  expect(studio()).toBeUndefined();
  expect(clock()).toBeUndefined();
  expect(snapshot).not.toHaveBeenCalled();
});

it("refits one observation, checks revocation, and reads newer events only next turn", () => {
  const {studio, history, grant} = setup();
  const current = studio(now-2000)!;
  history.witnessed({at:now/1000-1, action:"game_with", status:"completed"});
  expect(current.refit(8200)).toMatchObject({context:current.context, memoryStats:{count:2}});
  const next = studio()!;
  expect(next.memoryStats?.count).toBe(3);
  expect(next.context).toContain("+共join_game");
  unlinkSync(grant);
  expect(current.refit(8200)).toBeUndefined();
});
