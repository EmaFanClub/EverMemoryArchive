import { afterEach, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ActorStore, actorBinding, actorDigest, type ActorBinding } from "@prism-shadow/EverMemoryArchive";
import { body, readEpisodes } from "../../ema/runtime/actor/continuity.mjs";
import { ActorRuntime } from "../../ema/runtime/actor/service.mjs";
import { openStudio } from "../../ema/runtime/tests/studio-peer.mjs";
import { assembleActorTurn, buildCompanionChatPrompt } from "../src/studio-chat.js";
import { openScene } from "./hd0.js";

const now = Date.UTC(2026, 10, 21, 12), actor = "fixture", project = "demo", space = "studio:chat";
let root: string, close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
  rmSync(root, {recursive:true, force:true});
});

async function setup() {
  root = realpathSync(mkdtempSync(join(tmpdir(), "ema-actor-slice-")));
  const dir = join(root, actor), key = actorDigest(dir), store = join(root, key);
  const state = join(root, "state"), source = actorDigest(state);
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
    return true;
  });
  const binding = actorBinding(dir, project, space, root)!;
  let accepted = now/1000 - 50;
  const resident = await ActorRuntime.open(state, accepted, {binding, openScene, clock:() => accepted});
  close = () => resident.close();
  const room = await openStudio(resident);
  const append = async (action:string, ago:number, status="completed") => {
    const ticket = actorDigest("studio:"+crypto.randomUUID());
    accepted = now/1000 - ago;
    await room.onEvent({type:"record", action, status, ticket});
    expect(readEpisodes(state,binding,now)?.events).toContainEqual(expect.objectContaining({
      world:"room", id:"room:"+ticket, at:now-ago*1000, outcome:status,
    }));
  };
  await append("listen_with", 50, "cancelled");
  await append("read_with", 30);
  const snapshot = vi.fn((b:ActorBinding, at:number) => ({recorded:readEpisodes(state,b,at), body:body(resident,at/1000)}));
  const studio = (at=now) => assembleActorTurn(dir, project, "message", at, {root, snapshot});
  const clock = () => assembleActorTurn(dir, project, "clock", now, {root, snapshot});
  return {studio, clock, grant, append, source, snapshot, binding};
}

it("Studio prepends only granted receipts without replacing recent dialogue, scene or current input", async () => {
  const {studio, source} = await setup();
  const turn = studio()!;
  expect(turn.included).toEqual(["dialogue", "together", "continuous"]);
  expect(turn.memoryStats).toMatchObject({count:2, omitted:0, truncated:false});
  expect(turn.context).toMatch(/!join_listening[\s\S]*\+共join_reading/);
  expect(turn.context).not.toMatch(/room:|[a-f0-9]{64}|private-sentinel/);
  expect(turn.context).not.toContain(source);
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

it("fits the same receipts for observations and messages, without rereading between fits", async () => {
  const {clock, studio, snapshot} = await setup();
  const full = clock()!;
  const chat = studio()!;
  expect(full.context).toBe(chat.context);
  expect(full.episodeKey).toBe(chat.episodeKey);
  expect(full.included).toEqual(["dialogue", "together", "continuous"]);
  const bytes = Buffer.byteLength(full.context), base = Buffer.byteLength(full.recentContext!);
  expect(bytes - base).toBe(full.memoryStats!.bytes+1);
  expect(full.refit(bytes-1)?.memoryStats?.count).toBe(1);
  expect(full.refit(base)?.included).toEqual(["dialogue", "together"]);
  expect(full.refit(base)?.context).toBe(full.recentContext);
  expect(full.refit(bytes)?.context).toBe(full.context);
  expect(snapshot).toHaveBeenCalledTimes(2);
});

it("does not use a snapshot for another actor, space, source or time, or read after revocation", async () => {
  const {studio, clock, snapshot, binding, grant} = await setup();
  for (const patch of [{persona:"other"}, {space:"group"}, {source:"f".repeat(64)}, {at:now+1}]) {
    const {recorded} = snapshot({...binding,...patch}, patch.at ?? now);
    const other = {recorded, body:undefined};
    snapshot.mockReturnValueOnce(other).mockReturnValueOnce(other);
    const message = studio()!;
    expect(message.included).toEqual(["dialogue"]);
    expect(message.memoryStats).toBeUndefined();
    expect(clock()!.memoryStats).toBeUndefined();
  }
  unlinkSync(grant);
  snapshot.mockClear();
  expect(studio()).toBeUndefined();
  expect(clock()).toBeUndefined();
  expect(snapshot).not.toHaveBeenCalled();
});

it("refits one observation, checks revocation, and reads newer events only next turn", async () => {
  const {studio, append, grant} = await setup();
  const current = studio(now-2000)!;
  await append("game_with", 1);
  expect(current.refit(8200)?.context).toBe(current.context);
  expect(current.refit(8200)?.memoryStats?.count).toBe(2);
  const next = studio()!;
  expect(next.memoryStats?.count).toBe(3);
  expect(next.context).toContain("+共join_game");
  unlinkSync(grant);
  expect(current.refit(8200)).toBeUndefined();
});
