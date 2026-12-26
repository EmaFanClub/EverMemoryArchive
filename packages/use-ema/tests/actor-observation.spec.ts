import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { sendPersonaChatMessage } from "../src/studio-chat.js";
import {
  actorDigest, emptyMetrics, ensureEmaGlobalConfig, loadOrCreateCognitiveState,
  parseSessionTraceTurns, PenguinServerLLMClient, sceneWindow,
} from "@prism-shadow/EverMemoryArchive";
import { createPersona } from "../src/services/persona-store.js";
import { createCompanionMicroDreamCoordinator } from "../src/services/companion-lifecycle.js";
import { roomView } from "../src/services/room-turn.js";
import { closeAllBudgetLedgers } from "../src/services/budget-ledger.js";
import { runObservation } from "../src/services/actor-runner.js";
import { dispatchWorldInputToAgentSession } from "../src/services/world-dispatch.js";
import { getPersonaChatState, prepareQQDelivery, writeChatSessionAtomic } from "../src/services/chat-session.js";

const id = "resident", world = "qqbot", channel = "qqbot:group:example";
let home: string;
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  closeAllBudgetLedgers();
  rmSync(home,{recursive:true,force:true});
});

// Only the Penguin HTTP boundary is fake. Both paths use the real session
// resolver, task submission, usage events, archive and next-turn projection.
function fixture(missing = false) {
  home = realpathSync(mkdtempSync(join(tmpdir(),"ema-foreground-")));
  const cfg = ensureEmaGlobalConfig({dataRoot:home}), dir = cfg.personasDir, role = join(dir,id);
  createPersona({id,name:"Reader",summary:"test",owner:"Reader"},dir,cfg);
  const agent = join(cfg.appDataDir,"agents",id,"agent_state");
  mkdirSync(agent,{recursive:true});
  writeFileSync(join(agent,"system_config.yaml"),"{}");
  const chat = () => getPersonaChatState(id,dir);
  const old = { ...chat(), worldRouteSessionId: "unscoped-old-handle" }, at = new Date().toISOString();
  old.messages = [
    {id:"a",speaker:"player",role:"user",world,channel,at,text:"下次还叫我阿南好吗"},
    {id:"b",speaker:id,role:"companion",world,channel,at,text:"好，我记住了"},
    {id:"c",speaker:"player",role:"user",world,channel:"elsewhere",at,text:"other-audience"},
  ];
  writeChatSessionAtomic(role,old);
  writeFileSync(join(role,"cognitive-state.json"), JSON.stringify({memoryIndex:[
    {sceneId:"one",scope:channel,summary:"聊过称呼。",keyFacts:["说好下次叫她阿南。"]},
    {sceneId:"two",scope:"studio:chat",summary:"private-sentinel"},
    {sceneId:"old",scope:channel,summary:"outdated",rolledUpIntoEpochId:"past"},
  ]}));
  let stream!: ReadableStreamDefaultController<Uint8Array>, created = 0, mode = "allow-all";
  const events: unknown[] = [];
  const tasks: {session:string; mode:string; text:string}[] = [];
  const emit = (data:unknown, state = false) => stream.enqueue(new TextEncoder().encode(
    (state?"event: server_event\n":"")+"data: "+JSON.stringify(data)+"\n\n"));
  const status = (state:string) => emit({type:"task_state",state},true);
  vi.stubGlobal("fetch", async (url:string, init:RequestInit) => {
    const path = new URL(url).pathname;
    const body = init.body && JSON.parse(String(init.body));
    if (path.endsWith("/agents/resident/sessions")) {
      created++; mode = body.approvalMode;
      return Response.json({session:{sessionId:created === 1 ? "live" : "restored" + created}});
    }
    const [,session,op] = /^\/api\/sessions\/(live|restored\d+)(\/\w+)?$/.exec(path)!;
    if (init.method === "PATCH") {
      mode = body.approvalMode ?? mode;
      return Response.json({});
    }
    if (op === "/stream") return new Response(new ReadableStream({start(c) {stream=c;status("idle");}}));
    if (op === "/tasks") {
      tasks.push({session,mode,text:body.input[0].text});
      status("running");
      for (const payload of events.splice(0)) emit({payload});
      const text = mode === "deny-all" ? '<Action intent="rest"></Action>' : "<Action>收到。</Action>";
      emit({payload:{type:"text",role:"assistant",text}});
      emit({payload:{type:"token_usage",request:{cache_write:47,cache_read:93,output:17}}});
      status("idle");
      return Response.json({});
    }
    if (missing && session === "live") return new Response("",{status:404});
    return Response.json({session:{sessionId:session,agentId:id,approvalMode:mode,status:"idle"}});
  });
  const usage = vi.fn();
  const key=actorDigest(role), space=join(home,key), source=actorDigest("home");
  const grant={v:1,actor:id,key,source,space:"studio:chat",project:"default_project"};
  mkdirSync(space,{mode:0o700});
  writeFileSync(join(space,"grant.json"),JSON.stringify(grant),{mode:0o600});
  const owner = {role, root:home, dataRoot:home, configPath:cfg.configPath, model:{provider:"custom",model_id:"offline"},
    audience:()=>({world,channel,outgoing:true}),signal:new AbortController().signal,reserve:vi.fn(),settle:usage};
  const tick = () => runObservation(owner,{outgoing:true,event:"clock",offers:[{id:"rest",label:"休息"}]});
  const inbound = (partId = channel, content = "收到啦") => dispatchWorldInputToAgentSession(id,[{id:"in"+tasks.length,world,partId,
    sender:{name:"Reader",id:"visitor"},content,timestamp:Date.now()}],dir,
    {globalCfg:cfg,runtime:{dataRoot:home},provider:"custom",modelId:"offline"});
  const studio = () => sendPersonaChatMessage(id, "private-recent", undefined, dir,
    {globalCfg:cfg,runtime:{dataRoot:home},provider:"custom",modelId:"offline"});
  return {owner,usage,tick,inbound,studio,tasks,chat,dir,cfg,events,mode:()=>mode,created:()=>created};
}

it("settles usage but does not commit a stale audience after the model has answered", async () => {
  const f=fixture();
  const cursor=f.chat().actorSession;
  f.owner.settle.mockImplementationOnce(()=>{ f.owner.audience=()=>({world,channel:"other",outgoing:true}); });
  await expect(f.tick()).rejects.toThrow("stale");
  expect(f.tasks).toHaveLength(1);
  expect(f.usage).toHaveBeenCalledOnce();
  expect(f.chat().actorSession).toEqual(cursor);
});

it("returns a fresh or resumed decision transport to its actual session policy", async () => {
  const f = fixture();
  const client = new PenguinServerLLMClient({baseUrl:"http://fixture.invalid"});
  const {sessionId} = await client.runInPersistentSession("choose", {
    agentId:id, approvalMode:"read-only", noTools:true,
  });
  expect(f.mode()).toBe("read-only");
  await client.runInPersistentSession("choose again", {agentId:id, sessionId, noTools:true});
  expect(f.tasks.map(t => t.mode)).toEqual(["deny-all","deny-all"]);
  expect(f.mode()).toBe("read-only");
  await expect(client.runInPersistentSession("no budget", {agentId:id, sessionId, noTools:true,
    beforeSubmit(){throw Error("budget");},
  })).rejects.toThrow("budget");
  expect(f.tasks).toHaveLength(2);
  expect(f.mode()).toBe("read-only");
});

function dreamFixture(fact: string, scope?: string) {
  const f = fixture();
  if (scope) f.cfg.activities = {personas:{[id]:{world, channelId:channel, scope}}};
  const state = loadOrCreateCognitiveState({statePath:join(home,"fresh.json"),agentId:id,companionName:"Reader"});
  writeFileSync(join(f.owner.role,"cognitive-state.json"), JSON.stringify(state));
  const complete = vi.spyOn(PenguinServerLLMClient.prototype,"complete").mockResolvedValue({
    sessionId:"worker",thinking:"",metrics:emptyMetrics(),text:JSON.stringify({summary:"聊过了。",keyFacts:[fact]}),
  });
  const coordinator = createCompanionMicroDreamCoordinator({
    personaId:id,personasDir:f.dir,globalCfg:f.cfg,runtime:{dataRoot:home},
  });
  onTestFinished(() => coordinator.dispose());
  return {...f, coordinator, complete};
}

it("takes a new World promise through its receipt, real D0 coordinator and the next actor decision", async () => {
  const input = "下次可以叫我小桥吗", answer = "好呀，小桥。", fact = "我答应以后叫她小桥。";
  const f = dreamFixture(fact);
  f.events.push(
    {type:"tool_call",tool_call_id:"one",name:"exec_command",arguments:{
      command:'ema world post /world/qqbot/actions/message.post --channel '+channel+' --message "'+answer+'"',
    }},
    {type:"tool_call_output",tool_call_id:"one",status:"completed",output:'{"ok":true,"messageId":"sent"}'},
  );
  const {sessionId, actorSessionId} = await f.inbound(channel,input);
  expect(f.chat().messages.slice(-2).map(m => m.text)).toEqual([input, answer]);
  expect(await f.coordinator.triggerD0(actorSessionId)).toMatchObject({
    status:"committed",routeSessionId:f.chat().actorSession!.id,archivedTurnsCount:1,
  });
  expect(f.coordinator.getStatus().routeSessionId).toBe(f.chat().actorSession!.id);
  expect(f.complete).toHaveBeenCalledOnce();
  const evidence = f.complete.mock.calls[0][0];
  expect(evidence).toContain(input);
  expect(evidence).toContain(answer);
  expect(evidence).not.toMatch(/收到。|阿南|other-audience/);
  await f.tick();
  expect(f.tasks[1].session).toBe(sessionId);
  expect(f.tasks[1].text).toContain(fact);
  expect(f.tasks[1].text).not.toContain(input);
});

it("drains distinct groups without a legacy trace read or an idle identity rewrite", async () => {
  const f = dreamFixture("group-only");
  const trace = vi.spyOn(PenguinServerLLMClient.prototype, "readRouteSessionTurns")
    .mockResolvedValue({sessionId:"old",turns:[],tracePaths:[]});
  expect((await f.coordinator.triggerD0("unscoped-old-handle"))?.status).toBe("no_work");
  expect(trace).not.toHaveBeenCalled();
  const batches = await Promise.all(["one","two","two","three"].map((group,i) =>
    f.inbound("qqbot:" + group, "letter-" + i)));
  const prefix = join(f.cfg.appDataDir,"agents",id,"agent_state","AGENTS.md");
  writeFileSync(prefix, "authored");
  for (const {actorSessionId} of batches) f.coordinator.notifyBatchProcessed(actorSessionId);
  await f.coordinator.flushOnIdle();
  expect(f.complete.mock.calls.map(([prompt]) => prompt.match(/letter-\d/g)))
    .toEqual([["letter-0"],["letter-1","letter-2"],["letter-3"]]);
  expect(readFileSync(prefix, "utf8")).toBe("authored");
});

it.each([false,true])("resumes the Actor and carries only ACKs into the next real input; 404=%s", async missing => {
  const f = fixture(missing), session = missing ? "restored2" : "live";
  await f.inbound();
  const logical = f.chat().actorSession!.id;
  expect(f.chat()).not.toHaveProperty("worldRouteSessionId");
  expect(f.tasks.shift()!.text).toContain("下次还叫我阿南好吗");
  await f.tick();
  expect(f.tasks).toHaveLength(1);
  expect(f.tasks[0]).toMatchObject({session, mode:"deny-all"});
  expect(f.tasks[0].text).toContain("说好下次叫她阿南。");
  expect(f.tasks[0].text.includes("下次还叫我阿南好吗")).toBe(missing);
  expect(f.tasks[0].text).not.toMatch(/other-audience|private-sentinel|outdated|<Input>/);
  expect(f.owner.reserve).toHaveBeenCalledOnce();
  expect(f.usage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({promptTokens:47,cachedTokens:93,responseTokens:17}));
  expect(f.chat().messages).toHaveLength(4);
  const receipt = prepareQQDelivery(f.owner.role,channel);
  receipt(false,Date.now(),"uncertain","unconfirmed");
  receipt(true,Date.now(),"ack","给你留了一杯茶。");
  receipt(true,Date.now(),"ack","给你留了一杯茶。");
  expect(f.chat().messages).toHaveLength(5);
  await f.inbound();
  expect(f.tasks).toHaveLength(2);
  expect(f.created()).toBe(1 + Number(missing));
  expect(f.chat().actorSession).toMatchObject({id:logical, handle:session});
  expect(f.tasks[1]).toMatchObject({session,mode:"allow-all"});
  expect(f.tasks[1].text).toContain("给你留了一杯茶。");
  expect(f.tasks[1].text).not.toMatch(/unconfirmed|private-sentinel|other-audience/);
  await f.tick();
  expect(f.tasks[2].text).not.toContain("给你留了一杯茶。");
  const records = [f.tasks[0].text,'<Action intent="qq.phone">unconfirmed</Action>'].map((text,i)=>JSON.stringify({
    type:"model_msg",payload:{type:"text",role:i?"assistant":"user",text}
  }));
  expect(parseSessionTraceTurns(records.join("\n"))).toEqual([]);
});

it("preserves the same actor across a private visit, a different group and a device decision", async () => {
  const f = fixture();
  await f.inbound();
  const logical = f.chat().actorSession!.id;
  await f.studio();
  expect(f.tasks[1].text).toContain("private-recent");
  expect(f.tasks[1].text).not.toMatch(/阿南|other-audience/);
  await f.inbound("elsewhere");
  expect(f.tasks[2].text).toContain("other-audience");
  expect(f.tasks[2].text).not.toMatch(/阿南|private-/);
  await f.tick();
  expect(f.tasks[3].text).toContain("说好下次叫她阿南。");
  expect(f.tasks[3].text).not.toMatch(/private-|other-audience/);
  expect(new Set(f.tasks.map(t => t.session)).size).toBe(4);
  expect(f.chat().actorSession?.id).toBe(logical);
});

it("keeps the Workbench host and actor usable without reading training UI data", async () => {
  const f = fixture();
  writeFileSync(join(f.owner.role,"training-sessions.json"), "not a valid gallery");
  await f.tick();
  const logical = f.chat().actorSession!.id;
  const prompts: string[] = [];
  const host = {
    createSession:vi.fn(async () => ({sessionId:"workbench"})),
    async run(sessionId:string, inputs:{text:string}[]) {
      prompts.push(inputs[0].text);
      return {sessionId,queued:false};
    },
    async sessionResult() { return {status:"completed" as const,text:"<Action>说好啦。</Action>",error:null}; },
  };
  const send = (text:string) => sendPersonaChatMessage(id,text,host,f.dir,{globalCfg:f.cfg});
  await send("private-first");
  await send("private-next");
  expect(host.createSession).toHaveBeenCalledOnce();
  expect(prompts[1]).toContain("private-next");
  expect(prompts.join("")).not.toMatch(/阿南|other-audience/);
  expect(f.chat().actorSession).toMatchObject({id:logical,transport:"host",handle:"workbench"});
  await f.tick();
  expect(f.tasks).toHaveLength(2);
  expect(f.tasks[1].text).not.toMatch(/private-|说好啦/);
  expect(f.chat().actorSession).toMatchObject({id:logical,transport:"penguin"});
});

it("serializes Room, private actor and World input, carrying a real local receipt but never exporting the room", async () => {
  const f = fixture();
  const { role } = f.owner;
  const key = actorDigest(role), space = join(home,key), source = actorDigest("home");
  const grant = {v:1,actor:id,key,source,space:"studio:chat",project:"default_project"};
  const actors = {port:()=>undefined, ownsClock:()=>true, space:() => home, status:() => ({state:"online" as const})};
  const room = roomView({v:2,seat:"sofa",fish:"desk",activity:"read",phase:"solo",actions:["nod"]});
  await sendPersonaChatMessage(id,"private-room",undefined,f.dir,{room, fromRoom:true, globalCfg:f.cfg,
    runtime:{dataRoot:home,actors},provider:"custom",modelId:"offline"});
  const logical = f.chat().actorSession!.id;
  const at = Date.now();
  writeFileSync(join(space,"experience.json"),JSON.stringify({...grant,at,
    events:[{at,kind:"together",text:"private-tea"}]}),{mode:0o600});
  const clock = runObservation(f.owner, {event:"clock",offers:[{id:"rest",label:"休息"}]});
  await Promise.all([clock, f.inbound()]);
  expect(f.tasks.map(t => t.session)).toEqual(["live","live","restored2"]);
  expect(f.tasks[0].text).toContain("HD0");
  expect(f.tasks[1].text).toContain("private-room");
  expect(f.tasks[1].text).toContain("private-tea");
  expect(f.tasks[1].text.match(/<Event kind="clock"\/>/g)).toHaveLength(1);
  expect(f.tasks[1].text).not.toContain("<Input>");
  expect(f.tasks[2].text).not.toMatch(/private-|HD0/);
  expect(f.chat().actorSession?.id).toBe(logical);
});

it("consolidates an actual device reply once, independently of the current transport", async () => {
  const f = dreamFixture("下次一起喝茶。", "friends");
  await f.inbound();
  await f.tick();
  const receipt = prepareQQDelivery(f.owner.role, channel);
  receipt(false,Date.now(),"missing","never-sent");
  receipt(true,Date.now(),"ack","下次还是一起喝茶吧。");
  await f.studio();
  const d0 = () => f.coordinator.triggerD0(f.chat().actorSession!.id);
  expect(await d0()).toMatchObject({status:"committed",archivedTurnsCount:2});
  expect(await d0()).toMatchObject({status:"no_work"});
  expect(f.complete).toHaveBeenCalledOnce();
  const prompt = f.complete.mock.calls[0][0];
  expect(prompt).toContain("下次还是一起喝茶吧。");
  expect(prompt).not.toMatch(/private-|never-sent|outsideLine|阿南|other-audience/);
  expect(sceneWindow({directory:f.owner.role,space:"friends"})[0]?.keyFacts).toEqual(["下次一起喝茶。"]);
  expect(sceneWindow({directory:f.owner.role,space:channel})).toEqual([]);
});

it("does not call or overwrite a busy Actor when a pending actor observation expires", async () => {
  const f = fixture(), abort = new AbortController();
  const lock = new DatabaseSync(join(f.owner.role,".actor-turn.sqlite"));
  lock.exec("BEGIN IMMEDIATE");
  try {
    const result = runObservation({...f.owner,signal:abort.signal},{event:"clock",offers:[]});
    await new Promise(resolve=>setTimeout(resolve,20));
    abort.abort();
    await expect(result).rejects.toThrow();
    expect(f.owner.reserve).not.toHaveBeenCalled();
    expect(f.tasks).toHaveLength(0);
  } finally { lock.close(); }
});
