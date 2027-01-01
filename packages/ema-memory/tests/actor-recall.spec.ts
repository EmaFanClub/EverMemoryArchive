import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ActorStore } from "@prism-shadow/ema-transcript/store.js";
import { type ActorStoreChat } from "@prism-shadow/ema-transcript/reader.js";
import { actorEvidence, committedActorTurns } from "@prism-shadow/ema-cognition/evidence.js";
import { actorHistory } from "../src/cognition/dialogue.js";
import { runActorSession } from "@prism-shadow/ema-actor";
import { echoesPrivate } from "@prism-shadow/ema-action/private-quote.js";
import { appendColdArchiveRecord, archivePosition, archiveState } from "../src/archive/store.js";
import { actorProjection } from "../src/cognition/projection.js";
import { recallMemory } from "../src/cognition/recall.js";
import { turnsToMemoryItems } from "../src/episodes.js";
import type { MemoryItem } from "../src/records.js";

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

it("keeps original words, display names and changes of source without exposing identifiers",()=>{
  const here={world:"qqbot",channel:"qqbot:group:quiet"};
  function hear(text:string,senderId?:string,senderName="小禾",channel=here.channel) {
    const actorTurn=chat.messages.length+1;
    chat.messages.push({...here,channel,actorTurn,id:"m"+actorTurn,at,role:"user",speaker:"player",senderId,senderName,text});
  }
  hear("周六在西桥等。","source-A");
  hear("周六不去西桥，改到东门。","source-A","禾苗");
  hear("听说周六还是西桥。","source-B");
  hear("周日再去西桥。","source-A","小禾","qqbot:group:other");
  hear("上次说的西桥在哪？");
  const source=actorEvidence(chat,"river",Date.parse(at),here);
  const dialogue=actorHistory(source,"river",source.now,here);
  const wire=actorProjection({actor:"river",dialogue,experience:[],scenes:[]},"message").context;
  const past=recallMemory(directory,source,"西桥等");
  expect(wire).toMatch(/小禾.*周六在西桥等。.*禾苗.*周六不去西桥，改到东门。.*小禾.*听说周六还是西桥。/s);
  expect(wire).toMatch(/别处:qqbot.*小禾.*周日再去西桥。.*qqbot.*上次说的西桥在哪？/s);
  expect(past).toContain("「周六在西桥等。」");
  expect(wire+past).not.toMatch(/source-|qqbot:group:/);
});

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
  expect(echoesPrivate("先说好，不用  \n Emoji。", [...view.privateWords,reply])).toBe(true);
  expect(echoesPrivate("我们再看看。", [...view.privateWords,reply])).toBe(false);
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
      items:[item,{...item,turnId:sceneId+"-2",turnIndexInScene:2,origin:"training",inputText:"练习内容"},
        {...item,turnId:sceneId+"-3",turnIndexInScene:3,inputText:"["+at+" | qqbot:group:hidden | 甲] 乙] 歧义",gtActionText:"想想\n明天"},
        {...item,turnId:sceneId+"-4",turnIndexInScene:4,inputText:"["+at+" | qqbot:group:other | 甲] 错组"},
        {...item,turnId:sceneId+"-5",turnIndexInScene:5,inputText:"["+at+" | qqbot:group:hidden | 多人] 甲：混合"}]});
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
  for (const q of ["不该出现","无主记忆","猜测","想法","练习内容","内心","hidden","歧义","错组","混合","想想明天"]) {
    expect(recallMemory(directory,chat,q)).toBe(missing);
  }
  expect(snapshot()).toEqual(before);
  writeFileSync(index,JSON.stringify({...state,agentId:"other"}));
  expect(recallMemory(directory,chat,"海棠")).toBe(missing);

  // Only a state commit adopts the archive. The old file is no longer authority.
  writeFileSync(index,JSON.stringify(state));
  const archive = archiveState();
  archive.saveCognitiveState(index, {
    schemaVersion: "1.0.0", agentId: "river", updatedAt: at, dreamedSceneIds: [],
    ...archivePosition(archive.readCognitiveState(index)),
  });
  writeFileSync(index,JSON.stringify({...state,agentId:"other"}));
  const adopted = snapshot();
  expect(recallMemory(directory,chat,"海棠")).toBe(raw);
  expect(recallMemory(directory,chat,"行程")).toContain("之前的行程");
  expect(recallMemory(directory,chat,"错组")).toBe(missing);
  expect(snapshot()).toEqual(adopted);
});

it("rejects a replayed batch both beside the original and after a saved cursor", () => {
  const base = {world:"qqbot",channel:"qqbot:group:friends",at,actorTurn:1};
  const ask = {...base,role:"user" as const,speaker:"player",text:"question"};
  const reply = {...base,role:"companion" as const,speaker:chat.personaId,text:"reply"};
  const batch = [ask,ask,reply,reply];
  chat.messages = [...batch,...batch,{...ask,actorTurn:9},ask,reply].map((m,i)=>({...m,id:"m"+i}));
  chat.actorSession = {id:"s",start:0,transport:"penguin",binding:"local",seen:chat.messages.length};
  const store = new ActorStore(directory);
  store.update(chat,()=>true);
  expect(committedActorTurns(store,{}).turns.map(t=>t.turnIndex)).toEqual([4,9]);
  expect(committedActorTurns(store,{s:9}).turns).toEqual([]);
});

it("stops at a different channel and discards a scan spanning a reset", () => {
  chat.actorSession = {id:"old",start:0,transport:"penguin",binding:"local",seen:3};
  chat.messages = ["one","two","three"].map((text,i)=>({
    role:"companion",speaker:chat.personaId,world:"group",channel:i===1?"group:y":"group:x",at,id:text,text,
  }));
  const store = new ActorStore(directory);
  store.update(chat,()=>true);
  expect(committedActorTurns(store,{}).turns.map(t=>t.turnIndex)).toEqual([1]);
  expect(committedActorTurns(store,{old:1}).turns.map(t=>t.turnIndex)).toEqual([2]);
  const head = store.head()!;
  store.reset({...chat,resetId:"reset",actorSession:{...chat.actorSession,id:"new"}});
  vi.spyOn(store,"head").mockReturnValueOnce(head);
  expect(committedActorTurns(store,{})).toEqual({sessionId:"",turns:[]});
});

it("does not repeat a matched QQ bubble as the archive's joined reply to the same turn", () => {
  chat.actorSession = {id:"example", start:0, transport:"penguin", binding:"local", seen:3};
  const base = {world:"qqbot",channel:"qqbot:group:friends",at,actorTurn:1};
  chat.messages.push(
    {...base,id:"question",role:"user",speaker:"guest",text:"吃什么？"},
    {...base,id:"first",role:"companion",speaker:"river",text:"我先想想"},
    {...base,actorTurn:3,actorPost:1,id:"second",role:"companion",speaker:"river",text:"或者去散散步"},
  );
  const store = new ActorStore(directory);
  store.update(chat,()=>true);
  const before = recallMemory(directory,chat,"先想想");
  expect(before).toContain("我先想想");
  const {turns} = committedActorTurns(store,{});
  expect(turns.map(t => t.turnId)).toEqual(["example#3"]);
  // A scan that had already consumed the first ACK must still see the next one.
  expect(committedActorTurns(store,{example:2}).turns.map(t => t.actionText)).toEqual(["或者去散散步"]);
  const sceneId = "live_example_3";
  appendColdArchiveRecord(join(directory,"cold-archive.sqlite"), {archiveId:"first",sceneId,title:"",setting:"",
    items:turnsToMemoryItems(sceneId,turns)});
  writeFileSync(join(directory,"cognitive-state.json"), JSON.stringify({agentId:"river",memoryIndex:[
    {sceneId,scope:base.channel,chapter:"live_runtime",summary:"商量去哪里"},
  ]}));
  expect(recallMemory(directory,chat,"先想想")).toBe(before);

  // D0 has already archived #3 when another bubble and an independent ACK arrive.
  const sent = {world:base.world,channel:base.channel,at,role:"companion" as const,speaker:"river"};
  chat = store.update(chat, log => {
    log.messages.push(
      {...sent,id:"third",actorTurn:4,actorPost:1,text:"晚一点"},
      {...sent,id:"device",text:"我先想想"},
      {...sent,id:"fourth",actorTurn:6,actorPost:1,text:"等雨停了"},
    );
    return true;
  });
  expect(committedActorTurns(store,{example:3}).turns.map(t=>t.turnIndex)).toEqual([4,5,6]);
  expect(recallMemory(directory,chat,"先想想")).toBe(before+"\n"+before);
});

it("searches each speaker's actual message, not the envelope or adjacent bubbles, even with only a cold copy", () => {
  const base={world:"qqbot",channel:"qqbot:group:8400012",at};
  const heard=(id:string,actorTurn:number,senderName:string,text:string)=>
    ({...base,id,actorTurn,role:"user" as const,speaker:"player",senderName,text});
  const sent=(id:string,text:string)=>({...base,id,actorTurn:3,role:"companion" as const,speaker:"river",text});
  chat.messages.push(
    heard("a",1,"[主持]蓝桥","下次赏银杏。"),
    heard("b",2,"[主持] 蓝桥","好久不见"),
    heard("c",3,"甲","我会去。"),heard("d",3,"乙","我不会去。"),
    sent("e","我先想想"),sent("f","明天再说"),
    heard("g",7,"丙","[时间 | 来源 | 署名] 这是实际文字"),
    ...Array.from({length:5},(_,i)=>({...heard("h"+i,8,"丁","约定"+i),at:i<4?at:"2025-01-02T13:23:00Z"})),
    {...sent("k","确认约定"),actorTurn:8,at:"2025-01-02T13:23:00Z"},
  );
  chat.actorSession={id:"example",start:0,transport:"penguin",binding:"local",seen:chat.messages.length};
  const store=new ActorStore(directory);
  store.update(chat,()=>true);
  const first=recallMemory(directory,chat,"我不会");
  expect(first).toContain("乙");
  expect(first).not.toContain("甲");
  const latest=recallMemory(directory,chat,"约定");
  expect(latest).toMatch(/确认约定.*约定4.*约定3.*约定2/s);
  const sceneId="live_example_7";
  appendColdArchiveRecord(join(directory,"cold-archive.sqlite"),{sceneId,archiveId:"one",title:"",setting:"",
    items:turnsToMemoryItems(sceneId,committedActorTurns(store,{}).turns)});
  writeFileSync(join(directory,"cognitive-state.json"),JSON.stringify({agentId:"river",memoryIndex:[
    {sceneId,scope:base.channel,chapter:"live_runtime",summary:"谈起了出行"},
  ]}));
  const next={...chat,actorSession:undefined,messages:[],resetId:"next"};
  store.reset(next);
  for (const q of ["主持","蓝桥","8400012","甲：","想想明天","会去。乙"]) {
    expect(recallMemory(directory,next,q)).toBe(missing);
  }
  expect(recallMemory(directory,next,"我不会")).toBe(first);
  expect(recallMemory(directory,next,"约定")).toBe(latest);
  expect(recallMemory(directory,next,"银杏")).toContain("收到的原话：「下次赏银杏。」");
  expect(recallMemory(directory,next,"先想想")).not.toContain("明天再说");
  expect(recallMemory(directory,next,"署名")).toContain("「[时间 | 来源 | 署名] 这是实际文字」");
});

it("uses only the current actor and supplied experience", () => {
  const events = [{kind:"activity" as const, text:"摘了几颗蓝莓", at:Date.now()}];
  expect(recallMemory(directory,chat,"蓝莓",events)).toContain("摘了几颗蓝莓");
  expect(recallMemory(directory,{...chat,personaId:"other"},"蓝莓",events)).toBe(missing);
});

it("links adjacent senders by committed batch, not message offsets or display names", async () => {
  const route = { world:"group", channel:"group:x", scope:"friends", transport:"penguin" as const,
    project:"home", identity:"actor:model" };
  const line = (text: string) => ({ role:"companion" as const, speaker:chat.personaId, at:"2026-01-01", text,
    world:route.world, channel:route.channel });
  const log = { ...chat, messages: [line("first")] };
  const run = await runActorSession(log, route, async () => ({sessionId:"one"}));
  run.commit(log);
  const user = (actorTurn: number, senderId?: string) =>
    ({...line("hello"), actorTurn, role:"user" as const, senderId, senderName:"same name"});
  const messages = [...log.messages, user(2,"first-id"), {...line("yes"),actorTurn:2},
    user(4,"first-id"), {...line("ok"),actorTurn:4}, user(6,"other-id"), user(7), user(8)];
  const store = new ActorStore(directory);
  store.update({...log, messages: messages.map((message, i) => ({...message, id:"m"+i}))}, () => true);
  const {turns} = committedActorTurns(store, {});
  expect(turns.map(t => t.turnIndex)).toEqual([3,5,6,7,8]);
  const items = turnsToMemoryItems("one", turns);
  expect(items.map(t => !!t.sameSourceAsPrevious)).toEqual([false,true,false,false,false]);
  expect(JSON.stringify({turns,items})).not.toMatch(/first-id|other-id/);
});
