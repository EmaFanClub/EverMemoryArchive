import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, it, vi } from "vitest";
import { ensureEmaGlobalConfig, parseSessionTraceTurns } from "@prism-shadow/EverMemoryArchive";
import { createPersona } from "../src/services/persona-store.js";
import { closeAllBudgetLedgers } from "../src/services/budget-ledger.js";
import { runLifeActor } from "../src/services/life-actor.js";
import { dispatchWorldInputToAgentSession } from "../src/services/world-dispatch.js";
import { getPersonaChatState, prepareLifeDelivery, writeChatSessionAtomic } from "../src/services/chat-session.js";

const id = "resident", world = "qqbot", channel = "qqbot:group:example";
let home: string;
afterEach(() => {
  vi.unstubAllGlobals();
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
  const old = chat(), at = new Date().toISOString();
  old.worldRouteSessionId = "live";
  old.messages = [
    {id:"a",speaker:"player",role:"user",world,channel,at,text:"下次还叫我阿南好吗"},
    {id:"b",speaker:id,role:"companion",world,channel,at,text:"好，我记住了"},
    {id:"c",speaker:"player",role:"user",world,channel:"elsewhere",at,text:"other-audience"},
  ];
  writeChatSessionAtomic(role,old);
  writeFileSync(join(role,"cognitive-state.json"), JSON.stringify({memoryIndex:[
    {sceneId:"one",scope:channel,summary:"说好下次叫她阿南。"},
    {sceneId:"two",scope:"studio:chat",summary:"private-sentinel"},
    {sceneId:"old",scope:channel,summary:"outdated",rolledUpIntoEpochId:"past"},
  ]}));
  let stream!: ReadableStreamDefaultController<Uint8Array>, created = 0, mode = "allow-all";
  const tasks: {session:string; mode:string; text:string}[] = [];
  const emit = (data:unknown, state = false) => stream.enqueue(new TextEncoder().encode(
    (state?"event: server_event\n":"")+"data: "+JSON.stringify(data)+"\n\n"));
  const status = (state:string) => emit({type:"task_state",state},true);
  vi.stubGlobal("fetch", async (url:string, init:RequestInit) => {
    const path = new URL(url).pathname;
    const body = init.body && JSON.parse(String(init.body));
    if (path.endsWith("/agents/resident/sessions")) {
      created++; mode = body.approvalMode;
      return Response.json({session:{sessionId:"restored"}});
    }
    const [,session,op] = /^\/api\/sessions\/(live|restored)(\/\w+)?$/.exec(path)!;
    if (init.method === "PATCH") {
      mode = body.approvalMode ?? mode;
      return Response.json({});
    }
    if (op === "/stream") return new Response(new ReadableStream({start(c) {stream=c;status("idle");}}));
    if (op === "/tasks") {
      tasks.push({session,mode,text:body.input[0].text});
      status("running");
      emit({payload:{type:"text",role:"assistant",text:'{"action":"rest","seconds":600}'}});
      emit({payload:{type:"token_usage",request:{cache_write:47,cache_read:93,output:17}}});
      status("idle");
      return Response.json({});
    }
    if (missing && session === "live") return new Response("",{status:404});
    return Response.json({session:{sessionId:session,agentId:id,approvalMode:mode,status:"idle"}});
  });
  const owner = {role, dataRoot:home, configPath:cfg.configPath, model:{provider:"custom",model_id:"offline"},
    audience:()=>({world,channel,outgoing:true}),reserve:vi.fn()};
  const usage = vi.fn();
  const tick = () => runLifeActor(owner, run => run({outside:true,event:"clock",signal:new AbortController().signal,
    decision:{rules:"choose",view:"{}"},usage}));
  const inbound = () => dispatchWorldInputToAgentSession(id,[{id:"in",world,partId:channel,
    sender:{name:"Reader",id:"visitor"},content:"收到啦",timestamp:Date.now()}],dir,
    {globalCfg:cfg,runtime:{dataRoot:home},provider:"custom",modelId:"offline"});
  return {owner,usage,tick,inbound,tasks,chat,created:()=>created};
}

it.each([false,true])("resumes the Actor and carries only ACKs into the next real input; 404=%s", async missing => {
  const f = fixture(missing), session = missing ? "restored" : "live";
  await f.tick();
  expect(f.tasks).toHaveLength(1);
  expect(f.tasks[0]).toMatchObject({session, mode:"deny-all"});
  expect(f.tasks[0].text).toContain("说好下次叫她阿南。");
  expect(f.tasks[0].text.includes("下次还叫我阿南好吗")).toBe(missing);
  expect(f.tasks[0].text).not.toMatch(/other-audience|private-sentinel|outdated|<Input>/);
  expect(f.owner.reserve).toHaveBeenCalledOnce();
  expect(f.usage).toHaveBeenCalledExactlyOnceWith({cache_write:47,cache_read:93,output:17});
  expect(f.chat().messages).toHaveLength(3);
  const receipt = prepareLifeDelivery(f.owner.role,channel);
  receipt(false,Date.now(),"uncertain","unconfirmed");
  receipt(true,Date.now(),"ack","给你留了一杯茶。");
  receipt(true,Date.now(),"ack","给你留了一杯茶。");
  expect(f.chat().messages).toHaveLength(4);
  await f.inbound();
  expect(f.tasks).toHaveLength(2);
  expect(f.created()).toBe(Number(missing));
  expect(f.tasks[1]).toMatchObject({session,mode:"allow-all"});
  expect(f.tasks[1].text).toContain("给你留了一杯茶。");
  expect(f.tasks[1].text).not.toMatch(/unconfirmed|private-sentinel|other-audience/);
  const records = [f.tasks[0].text,'{"outsideLine":"unconfirmed"}'].map((text,i)=>JSON.stringify({
    type:"model_msg",payload:{type:"text",role:i?"assistant":"user",text}
  }));
  expect(parseSessionTraceTurns(records.join("\n"))).toEqual([]);
});

it("does not call or overwrite a busy Actor when a pending Life observation expires", async () => {
  const f = fixture(), abort = new AbortController();
  const lock = new DatabaseSync(join(f.owner.role,".actor-turn.sqlite"));
  lock.exec("BEGIN IMMEDIATE");
  try {
    const decide = vi.fn();
    const result = runLifeActor({...f.owner,signal:abort.signal},decide);
    await new Promise(resolve=>setTimeout(resolve,20));
    abort.abort();
    await expect(result).rejects.toThrow();
    expect(decide).not.toHaveBeenCalled();
    expect(f.tasks).toHaveLength(0);
  } finally { lock.close(); }
});
