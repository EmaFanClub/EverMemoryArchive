import { afterEach, beforeEach, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ActorStore, actorProjection, appendColdArchiveRecord, committedActorTurns, recallMemory,
  turnsToMemoryItems, type ActorStoreChat, type MemoryItem,
} from "../src/index.js";

const at = "2025-01-01T13:23:00Z";
const missing = "没有找到相关经历。";
let root:string, directory:string, chat:ActorStoreChat;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "ema-recall-"));
  directory = join(root, "river");
  mkdirSync(directory);
  chat = {personaId:"river", agentId:"river", title:"", updatedAt:at, messages:[]};
});
afterEach(() => rmSync(root, {force:true, recursive:true}));

it("finds the speaker's words past the foreground budget but not drafts, stale batches or private thoughts", () => {
  const pair = (text:string, actorTurn = chat.messages.length+1) => {
    const source = {world:"webui", channel:"webui:chat", at, actorTurn};
    chat.messages.push(
      {...source, id:"u"+actorTurn, role:"user", speaker:"player", senderId:"player", text},
      {...source, id:"c"+actorTurn, role:"companion", speaker:"river", text:"", os:"未说出口"},
    );
  };
  pair("先说好，不用  \n Emoji。");
  pair("旧批次", 1);
  pair("页".repeat(9000)+"书签还在");
  const issued = {world:"qqbot",channel:"qqbot:group:hidden",at,role:"companion" as const};
  chat.messages.push({...issued,id:"ack",speaker:"river",text:"下回去灯塔"},
    {...issued,id:"other",speaker:"another",text:"别人的话"});
  for (let i=0;i<80;i++) pair("字".repeat(80));
  chat.messages.push({world:"hd0",channel:"hd0:room",at,id:"orphan",role:"user",speaker:"player",senderId:"player",text:"没有提交"});
  const reply = recallMemory(directory, chat, "不用emoji");
  expect(reply).toContain("收到的原话");
  expect(reply).toContain("先说好，不用  \n Emoji。");
  expect(recallMemory(directory,chat,"灯塔")).toContain("自己说过：「下回去灯塔」");
  const view = actorProjection({actor:"river", dialogue:[], experience:[], scenes:[]}, "message");
  expect(view.allowsUtterance("先说好，不用  \n Emoji。", [reply])).toBe(false);
  expect(view.allowsUtterance("我们再看看。", [reply])).toBe(true);
  const fragment = recallMemory(directory,chat,"书签");
  expect(fragment).toContain("书签还在");
  expect(fragment.length).toBeLessThan(200);
  for (const q of ["未说出口","没有提交","旧批次","别人的话","../river"," "]) {
    expect(recallMemory(directory, chat, q)).toBe(missing);
  }
  expect(readdirSync(directory)).toEqual([]);
});

it("checks older originals even if a later summary used different words; ignores uncommitted and non-live material", () => {
  const live = {scope:"qqbot:group:hidden", chapter:"live_runtime"};
  const state = {agentId:"river", memoryIndex:[
    {...live, sceneId:"first", summary:"曾经一起旅行", rolledUpIntoEpochId:"earlier"},
    {sceneId:"anonymous", summary:"无主记忆"},
    ...Array.from({length:40},(_,i)=>({...live,sceneId:"new"+i,summary:"后来".repeat(60)})),
  ], l1MemoryIndex:[{epochId:"earlier",sourceSceneIds:["first"],summary:"之前的行程"}]};
  const index = join(directory, "cognitive-state.json");
  writeFileSync(index,JSON.stringify(state));
  for (const sceneId of ["first","unpublished","anonymous"]) {
    const item:MemoryItem = {sceneId,turnIndexInScene:1,turnId:sceneId+"-1",origin:"live",
      inputText:"["+at+" | qqbot:group:hidden | sender] "+(sceneId==="first" ? "到海棠湾去吧" : "不该出现"),
      gtActionText:"海边集合",predictedAction:"猜测",predictedOS:"想法",committedOS:"内心",
      actionScore:null,osConsistent:null,osScore:null,combinedScore:null,diagnostic:""};
    appendColdArchiveRecord(join(directory,"cold-archive.sqlite"), {sceneId,archiveId:"a"+sceneId,title:"",setting:"",
      items:[item,{...item,turnId:sceneId+"-2",turnIndexInScene:2,origin:"training",inputText:"练习内容"}]});
  }
  // A read-only SQLite connection may acquire -shm/-wal for its read lock.
  const snapshot = () => readdirSync(directory).filter(name => !/^cold-archive\.sqlite-(?:wal|shm)$/.test(name))
    .map(name => [name, readFileSync(join(directory,name))]);
  const before = snapshot();
  const raw = recallMemory(directory,chat,"海棠");
  expect(raw).toContain("到海棠湾去吧");
  expect(raw).not.toMatch(/hidden|qqbot|sender|first|epoch|scene|sqlite|D[01]/i);
  expect(recallMemory(directory,chat,"海边集合")).toContain("自己说过");
  expect(recallMemory(directory,chat,"旅行")).toContain("曾经一起旅行");
  expect(recallMemory(directory,chat,"行程")).toContain("之前的行程");
  for (const q of ["不该出现","无主记忆","猜测","想法","练习内容","内心","hidden"]) {
    expect(recallMemory(directory,chat,q)).toBe(missing);
  }
  expect(snapshot()).toEqual(before);
  writeFileSync(index,JSON.stringify({...state,agentId:"other"}));
  expect(recallMemory(directory,chat,"海棠")).toBe(missing);
});

it("does not repeat a matched QQ bubble as the archive's joined reply to the same turn", () => {
  chat.actorSession = {id:"example", start:0, transport:"penguin", binding:"local", seen:3};
  const base = {world:"qqbot",channel:"qqbot:group:friends",at,actorTurn:1};
  chat.messages.push(
    {...base,id:"question",role:"user",speaker:"guest",text:"吃什么？"},
    {...base,id:"first",role:"companion",speaker:"river",text:"我先想想"},
    {...base,id:"second",role:"companion",speaker:"river",text:"或者去散散步"},
  );
  const store = new ActorStore(directory);
  store.update(chat,()=>true);
  const before = recallMemory(directory,chat,"先想想");
  expect(before).toContain("我先想想");
  const {turns} = committedActorTurns(store,{});
  expect(turns.map(t => t.turnId)).toEqual(["example#3"]);
  const sceneId = "live_example_3";
  appendColdArchiveRecord(join(directory,"cold-archive.sqlite"), {archiveId:"first",sceneId,title:"",setting:"",
    items:turnsToMemoryItems(sceneId,turns)});
  writeFileSync(join(directory,"cognitive-state.json"), JSON.stringify({agentId:"river",memoryIndex:[
    {sceneId,scope:base.channel,chapter:"live_runtime",summary:"商量去哪里"},
  ]}));
  expect(recallMemory(directory,chat,"先想想")).toBe(before);
});

it("uses only the current actor and supplied experience and stops on a conversation reset", () => {
  const events = [{kind:"activity" as const, text:"摘了几颗蓝莓", at:Date.now()}];
  expect(recallMemory(directory,chat,"蓝莓",events)).toContain("摘了几颗蓝莓");
  expect(recallMemory(directory,{...chat,personaId:"other"},"蓝莓",events)).toBe(missing);
  new ActorStore(directory).reset({...chat,resetId:"next"});
  expect(recallMemory(directory,chat,"蓝莓",events)).toBe(missing);
});
