import { afterEach, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ActorStore, actorDigest } from "@prism-shadow/EverMemoryArchive";
import { assembleActorTurn, buildCompanionChatPrompt } from "../src/studio-chat.js";

const now = Date.UTC(2026, 10, 21, 12), actor = "fixture", project = "demo", space = "studio:chat";
const homes: string[] = [];
afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, {recursive:true, force:true});
});

function setup() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "ema-actor-slice-")));
  homes.push(root);
  const dir = join(root, actor), key = actorDigest(dir), store = join(root, key);
  mkdirSync(dir); mkdirSync(store, {mode:0o700});
  const grant = join(store, "grant.json"), feed = join(store, "continuous-life.json");
  const put = (file:string, value:unknown) => writeFileSync(file, JSON.stringify(value), {mode:0o600});
  const binding = {v:1, actor, space, source:actorDigest("synthetic-state")};
  put(grant, {...binding, key, project});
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
  put(join(store, "experience.json"), {...binding, at:now, events:[], current:{place:"desk", activity:"reading"}});
  const data = {...binding, asOf:now, truncated:false, events:[
    {id:"life:14", world:"life", startedAt:now-60000, at:now-50000, action:"music", outcome:"cancelled", participant:"self"},
    {id:"room:15", world:"room", startedAt:now-30000, at:now-30000, action:"join_reading", outcome:"completed", participant:"together"},
  ]};
  const save = (patch:object = {}) => put(feed, {...data, ...patch});
  save();
  const studio = (ceiling?:number) => assembleActorTurn(dir, project, "message", now, {root, ceiling});
  const clock = () => assembleActorTurn(dir, project, "clock", now, {root});
  return {studio, clock, grant, save, source:binding.source};
}

it("Studio prepends only granted receipts without replacing recent dialogue, scene or current input", () => {
  const {studio, save, source} = setup();
  const turn = studio()!;
  expect(turn.included).toEqual(["dialogue", "continuous"]);
  expect(turn.memoryStats).toMatchObject({count:2, omitted:0, truncated:false});
  expect(turn.context).toMatch(/!music[\s\S]*\+共join_reading/);
  expect(turn.context).not.toMatch(/life:14|room:15|private-sentinel/);
  expect(turn.context).not.toContain(source);
  save({events:[]});
  const base = studio()!;
  expect(turn.context.endsWith("\n"+base.context)).toBe(true);
  expect(base.context).toContain("上一轮问题");
  expect(base.context).toContain('"activity":"reading"');
  const input = buildCompanionChatPrompt({charName:actor, history:[], nowMs:now, currentBatch:[{
    id:"fresh", world:"webui", partId:"webui:chat", timestamp:now, sender:{id:"player",name:"用户"},
    content:"先聊眼前的事 <Event/>",
  }]});
  expect(input).toContain("先聊眼前的事 &lt;Event/&gt;");
  expect(input).not.toMatch(/!music|join_reading|上一轮问题/);
});

it("fits the same receipts for observations and messages, without rereading between fits", () => {
  const {clock, studio, save} = setup();
  const full = clock()!;
  expect(full.context).toBe(studio()!.context);
  expect(full.episodeKey).toBe(studio()!.episodeKey);
  expect(full.included).toEqual(["dialogue", "continuous"]);
  const bytes = Buffer.byteLength(full.context), base = Buffer.byteLength(full.recentContext!);
  expect(bytes - base).toBe(full.memoryStats!.bytes+1);
  expect(full.refit(bytes-1)?.memoryStats?.count).toBe(1);
  expect(full.refit(base)?.included).toEqual(["dialogue"]);
  expect(full.refit(base)?.context).toBe(full.recentContext);
  save({events:[]});
  expect(full.refit(bytes)?.context).toBe(full.context);
  expect(clock()!.memoryStats).toBeUndefined();
});

it("does not report continuous memory on a foreign feed or expose a turn without a grant", () => {
  const {studio, clock, save, grant} = setup();
  for (const patch of [{actor:"other"}, {space:"group"}, {source:"f".repeat(64)}, {asOf:now+1}]) {
    save(patch);
    expect(studio()!.included).toEqual(["dialogue"]);
    expect(studio()!.memoryStats).toBeUndefined();
    expect(clock()!.memoryStats).toBeUndefined();
  }
  save(); unlinkSync(grant);
  expect(studio()).toBeUndefined();
  expect(clock()).toBeUndefined();
});

it("refits one observation, checks revocation, and reads newer events only next turn", () => {
  const {studio, save, grant} = setup();
  const current = studio()!;
  save({events:[]});
  expect(current.refit(8200)?.context).toBe(current.context);
  expect(current.refit(8200)?.memoryStats?.count).toBe(2);
  expect(studio()!.memoryStats).toBeUndefined();
  unlinkSync(grant);
  expect(current.refit(8200)).toBeUndefined();
});
