import { afterEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { createUseEmaRoutes } from "../src/routes.js";
import type { WorkbenchHost } from "../src/shared.js";
import { actorDigest, publicSpeech, splitActorText } from "@prism-shadow/EverMemoryArchive";
import { prepareQQDelivery, prepareWorldDelivery } from "../src/module.js";
import { chatStore, enqueueCompanionTurn, getPersonaChatState, resetPersonaChatState } from "../src/services/chat-session.js";
import { turnKey } from "../src/services/turn-receipts.js";

const narrate=vi.hoisted(()=>vi.fn());
const renderReceipt=vi.hoisted(()=>vi.fn());
vi.mock("../studio/view.js",()=>({studioView:{renderReceipt}}));
vi.mock("../studio/sound-stage.js",()=>({
  beginStudioReply:()=>narrate, showStudioComment:vi.fn(), leaveStage:vi.fn(),
}));
vi.mock("../studio/budget.js",()=>({refreshCurrentSpending:vi.fn()}));

const roots:string[]=[];
afterEach(()=>{for(const dir of roots.splice(0))rmSync(dir,{recursive:true,force:true});});
function fixture(host?:WorkbenchHost){
  const root=mkdtempSync(join(tmpdir(),"ema-archive-"));
  roots.push(root);
  const id="sample", personasDir=join(root,"personas"), dir=join(personasDir,id);
  mkdirSync(dir,{recursive:true});
  writeFileSync(join(dir,"persona.toml"),'[persona]\nid="sample"\n');
  const app=createUseEmaRoutes({host,appDataDir:root,configPath:join(root,"config.toml"),personasDir});
  const url="/api/plugins/@penguinharness/use-ema/persona/chat";
  const get=()=>app.request(url+"?id="+id);
  const post=(patch:object,suffix="")=>app.request(url+suffix,{method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({id,...patch})});
  return {id,dir,get,post,personasDir,store:chatStore(dir),file:join(dir,"chat-session.json"), read:()=>getPersonaChatState(id,personasDir)};
}
describe("archive safety",()=>{
  it("binds a device receipt to the original World, channel and chat generation",()=>{
    const f=fixture(), at=Date.now(), channel="web:chatroom:sample", route={world:"web",channel};
    const finish=prepareWorldDelivery(f.dir,route);
    route.world="changed";
    route.channel="changed";
    finish(false,at,"ignored","not confirmed");
    finish(true,at,"r","first");
    finish(true,at,"r","duplicate");
    prepareQQDelivery(f.dir,channel)(true,at,"r","second");
    expect(f.read().messages.map(m=>[m.world,m.channel,m.text])).toEqual([
      ["web",channel,"first"],["qqbot",channel,"second"],
    ]);
    const reset=resetPersonaChatState(f.id,f.personasDir);
    expect(()=>finish(true,at,"late","stale")).toThrow();
    expect(f.read()).toEqual(reset);
  });
  it("recognizes a legacy QQ receipt key only for QQ",()=>{
    const f=fixture(), log=f.read(), channel="qqbot:group:sample", at=Date.now();
    log.messages=[{id:"msg_c_life_"+actorDigest(JSON.stringify([channel,"r"])),role:"companion",
      speaker:f.id,world:"qqbot",channel,at:new Date(at).toISOString(),text:"old"}];
    writeFileSync(f.file,JSON.stringify(log));
    prepareQQDelivery(f.dir,channel)(true,at,"r","duplicate");
    prepareWorldDelivery(f.dir,{world:"other",channel})(true,at,"r","other");
    expect(f.read().messages.map(m=>[m.world,m.text])).toEqual([["qqbot","old"],["other","other"]]);
  });
  it("accepts each private send once, not each HTTP request or distinct text",async()=>{
    let calls=0;
    const f=fixture({
      async createSession(){return {sessionId:"local"};},
      async run(sessionId){calls++;return {sessionId,queued:true};},
      async sessionResult(){return {status:"completed",text:"",error:null};},
    });
    const message="调暗些",projectId="default_project",turnId=randomUUID();
    const request={message,projectId,turnId,op:"send",world:"webui",channel:"webui:chat"};
    const web={message,projectId,turnId,world:"hd0",channel:"hd0:room",fromRoom:true};
    const first=await (await f.post(web)).json();
    expect(first).toMatchObject({success:true,reply:{world:"webui",channel:"webui:chat",text:""}});
    expect(f.store.receipt(turnKey("webui:"+projectId,turnId))?.phase).toBe("done");
    expect(f.read().actorSession?.seen).toBe(first.chat.messages.length);
    expect(existsSync(f.file)).toBe(false);
    expect(existsSync(join(f.dir,".turns"))).toBe(false);
    expect(first.reply.id).toBe("msg_c_"+turnKey("webui:"+projectId,turnId));
    expect(await (await f.post(web)).json()).toMatchObject({success:true,recovered:true,reply:first.reply,chat:first.chat});
    expect((await f.post({...web,message:"改词"})).status).toBe(409);
    expect(await (await f.post(request,"/receipt")).json()).toMatchObject({state:"done",recovered:false,say:""});
    expect(await (await f.post(request,"/receipt")).json()).toEqual({state:"done",recovered:true,say:"",turnId,version:1});
    const rows=f.read().messages.filter(m=>m.id!=="msg_greeting_1");
    expect(rows.map(m=>[m.world,m.channel])).toEqual([
      ["webui","webui:chat"],["webui","webui:chat"],["hd0","hd0:room"],["hd0","hd0:room"],
    ]);
    expect(calls).toBe(2);
    expect((await f.post({...web,turnId:randomUUID()})).status).toBe(200);
    expect((await f.post({message,projectId})).status).toBe(200);
    expect(calls).toBe(4);
    await f.post({reset:true});
    expect((await f.post(web)).status).toBe(409);
    expect(f.read().messages).toHaveLength(1);
    expect(calls).toBe(4);
  });
  it("does not queue a concurrent WebUI retry, even if the first request later fails",async()=>{
    let release!:()=>void, started!:()=>void, calls=0;
    const running=new Promise<void>(resolve=>{started=resolve;});
    const gate=new Promise<void>(resolve=>{release=resolve;});
    const f=fixture({
      async createSession(){return {sessionId:"local"};},
      async run(sessionId){calls++;started();await gate;return {sessionId,queued:true};},
      async sessionResult(){return {status:"failed",text:"",error:"fixture"};},
    });
    const request={message:"test",projectId:"default_project",turnId:randomUUID()};
    const initial=f.post(request);
    await running;
    try {
      expect(await (await f.post(request)).json()).toMatchObject({state:"working"});
    } finally {release();}
    expect((await initial).ok).toBe(false);
    expect(await (await f.post(request)).json()).toMatchObject({state:"failed"});
    expect(calls).toBe(1);
    expect(f.read().messages).toHaveLength(1);
  });
  it("never interprets an invalid WebUI key or a supplied Room as an unnumbered send",async()=>{
    const f=fixture(), message="hello", projectId="default_project";
    for (const patch of [{turnId:""}, {turnId:42}, {turnId:randomUUID(),room:{}}]) {
      expect((await f.post({message,projectId,...patch})).status).toBe(400);
    }
    expect(existsSync(f.file)).toBe(false);
    expect(existsSync(f.store.file)).toBe(false);
    expect(existsSync(join(f.dir,".turns"))).toBe(false);
  });
  it("recovers only matching Room or legacy pairs under the original key, without executing a turn",async()=>{
    const f=fixture(),projectId="default_project",turnId=randomUUID();
    const key=turnKey("studio:"+projectId,turnId),message="调暗些";
    const room={world:"hd0",channel:"hd0:room"},old={world:"studio",channel:"studio:chat"};
    const web={world:"webui",channel:"webui:chat"},qq={world:"qqbot",channel:"qqbot:group"};
    const receipt=async(op:string)=>(await f.post({...room,projectId,turnId,op,message},"/receipt")).json();
    for(const [input,reply,say] of [[room,room,""],[old,old,"旧答复"],[web,web],[qq,qq],[room,old],[old,room]] as const){
      const raw=JSON.stringify({personaId:f.id,messages:[
        {...qq,id:"msg_u_"+key,role:"user",text:"unrelated"},
        {...input,id:"msg_u_"+key,role:"user",speaker:"player",senderId:"player",text:message},
        {...reply,id:"msg_c_"+key,role:"companion",speaker:f.id,text:say??"private",os:"private"},
      ]});
      writeFileSync(f.file,raw);
      const result=await receipt("status");
      if(say!==undefined){
        expect(result).toEqual({state:"done",say,recovered:true,turnId,version:1});
        expect(await receipt("send")).toEqual(result);
      }else expect(result).toMatchObject({state:"missing"});
      expect(readFileSync(f.file,"utf8")).toBe(raw);
      expect(existsSync(f.store.file)).toBe(false);
      expect(existsSync(join(f.dir,".turns"))).toBe(false);
    }
  });
  it("keeps incomplete and quoted private annotations out of speech and memory", () => {
    expect(publicSpeech("<OS>private")).toBe("");
    expect(publicSpeech("<Action>嗯</Action><OS>quote</OS>")).toBe("嗯");
    expect(publicSpeech("<OS>想想</OS><Action>（招手）「晚上好」</Action>")).toBe("（招手）「晚上好」");
    expect(publicSpeech("请看 <Action> 或 <oscar>，2 < 4。")).toBe("请看 <Action> 或 <oscar>，2 < 4。");
    expect(splitActorText("<OS>想想</OS><Action>有 &amp; 号</Action>")).toEqual({
      latentOS:"想想", speech:"有 & 号", paired:true,
    });
    expect(splitActorText("<Action>嗯</Action><OS>quote</OS>").latentOS).toBe("");
    expect(publicSpeech("<!DOCTYPE x><OS>private</OS>")).toBe("");
  });
  it("reads the greeting without creating a store; concurrent changes use the latest chat",async()=>{
    const f=fixture();
    writeFileSync(join(f.dir, "training-sessions.json"), "{invalid gallery");
    expect((await f.get()).status).toBe(200);
    const first=f.read(), competing=f.read();
    expect(first.messages[0].id).toBe("msg_greeting_1");
    expect(existsSync(f.file)).toBe(false);
    expect(existsSync(f.store.file)).toBe(false);
    f.store.update(first,latest=>{latest.title="new";return true;});
    f.store.update(competing,latest=>{
      expect(latest.title).toBe("new");
      latest.messages.push({...first.messages[0],id:"msg_c_more",text:"later"});
      return true;
    });
    expect(f.read().title).toBe("new");
    expect(f.read().messages.map(m=>m.id)).toEqual(["msg_greeting_1","msg_c_more"]);
    expect(readdirSync(f.dir).some(n=>n.endsWith(".tmp"))).toBe(false);
    expect(resetPersonaChatState(f.id,f.personasDir).messages).toHaveLength(1);
  });
  it.each(['{"messages":["secret"', '{"personaId":"sample","messages":"secret"}',
           '{"personaId":"other","messages":[]}', '{"personaId":"sample","messages":[null]}'])(
    "GET, send and reset fail closed without echoing or overwriting damaged history (%#)",async raw=>{
      const f=fixture();
      writeFileSync(f.file,raw);
      for(const res of [await f.get(),await f.post({message:"fixture"}),await f.post({reset:true})]){
        expect(res.status).toBe(409);
        expect(await res.text()).not.toContain("secret");
        expect(readFileSync(f.file,"utf8")).toBe(raw);
      }
    });
  it("rejects a reply from before a reset even when the persona directory did not change",async()=>{
    const f=fixture({
      async createSession(){return {sessionId:"local"};},
      async run(sessionId){return {sessionId,queued:true};},
      async sessionResult(){
        resetPersonaChatState(f.id,f.personasDir);
        return {status:"completed",text:"late",error:null};
      },
    });
    for (let i=0;i<2;i++) {
      expect((await f.post({message:"before reset"})).status).toBe(409);
      expect(f.read().messages).toHaveLength(1);
      expect(f.read().actorSession).toBeUndefined();
    }
  });
  it("does not start a claimed request behind a queued reset",async()=>{
    const run=vi.fn(),f=fixture({async createSession(){return {sessionId:"local"};},run});
    const projectId="default_project",turnId=randomUUID(),key=turnKey("webui:"+projectId,turnId);
    let release!:()=>void;
    const gate=new Promise<void>(done=>{release=done;});
    const reset=enqueueCompanionTurn(f.id,async()=>{
      await gate;
      resetPersonaChatState(f.id,f.personasDir);
    },f.personasDir);
    const pending=f.post({projectId,turnId,message:"before reset"});
    try {await vi.waitFor(()=>expect(f.store.receipt(key)?.phase).toBe("claimed"));}
    finally {release();}
    await reset;
    expect(await (await pending).json()).toMatchObject({state:"failed"});
    expect(run).not.toHaveBeenCalled();
    expect(f.read().messages).toHaveLength(1);
  });
  it("rolls back a silent pair and its cursor if the receipt cannot commit",async()=>{
    let calls=0, armed=false;
    const f=fixture({
      async createSession(){return {sessionId:"local"};},
      async run(sessionId){calls++;return {sessionId,queued:true};},
      async sessionResult(){
        const db=new DatabaseSync(f.store.file);
        try {
          db.exec("CREATE TRIGGER reject_done BEFORE UPDATE OF phase ON receipts WHEN NEW.phase='done' BEGIN SELECT RAISE(ABORT,'fixture'); END");
          armed=true;
        } finally {db.close();}
        return {status:"completed",text:"",error:null};
      },
    });
    const request={projectId:"default_project",turnId:randomUUID(),message:"silent"};
    for (let i=0;i<2;i++) expect(await (await f.post(request)).json()).toMatchObject({state:"failed"});
    expect(armed).toBe(true);
    expect(calls).toBe(1);
    expect(f.read().actorSession).toBeUndefined();
    expect(f.read().messages.map(m=>m.id)).toEqual(["msg_greeting_1"]);
    expect(f.store.receipt(turnKey("webui:default_project",request.turnId))?.phase).toBe("failed");
  });
  it("does not treat unavailable storage as first use",async()=>{
    const f=fixture();mkdirSync(f.file);
    expect((await f.get()).status).toBe(503);
    expect(()=>f.read()).toThrow();
    expect(readdirSync(f.file)).toEqual([]);
  });
});

it("keeps a lost send separate from a new draft, a new Actor and a reset",async()=>{
  const input={value:""};
  let retry: HTMLButtonElement|undefined;
  const send={before:(button:HTMLButtonElement)=>{retry=button;}};
  vi.stubGlobal("window",{location:{pathname:"/projects/test"}});
  vi.stubGlobal("crypto",{getRandomValues:crypto.getRandomValues.bind(crypto)});
  vi.stubGlobal("document",{
    getElementById:(id:string)=>id==="btn-use-send"?send:id==="use-chat-input"?input:id==="btn-use-retry"?retry:null,
    createElement:()=>({remove(){retry=undefined;}}),
  });
  const sent: {message:string;turnId:string}[]=[];
  const reply={id:"reply",role:"companion",speaker:"sample",text:"ok"};
  const chat={messages:[reply]};
  let outcome="lost";
  vi.stubGlobal("fetch",async (_:string,init?:RequestInit)=>{
    if(!init)return Response.json({chat});
    const req=JSON.parse(String(init.body));
    if(req.reset)return Response.json({chat:{messages:[]}});
    sent.push(req);
    if(outcome==="lost")throw Error("connection lost");
    if(outcome==="failed")return Response.json({state:outcome},{status:500});
    if(outcome==="invalid")return Response.json({state:outcome},{status:400});
    return Response.json({success:true,chat,reply,recovered:outcome==="recovered"});
  });
  try {
    const {state}=await import("../studio/state.js");
    const {sendChatMessage,switchComposer,resetChatSession}=await import("../studio/chat.js");
    const select=(id:string)=>{switchComposer(id);state.currentId=id;};
    state.step="use";select("sample");
    renderReceipt.mockClear();
    await sendChatMessage("hello");
    expect(input.value).toBe("");
    expect(sent).toHaveLength(1);
    expect(sent[0].turnId).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    expect(retry).toBeDefined();
    select("other");expect(retry).toBeUndefined();
    select("sample");input.value="draft";
    expect(renderReceipt.mock.calls).toEqual([[],[]]);
    outcome="recovered";
    retry!.onclick!.call(retry!, {} as MouseEvent);
    await vi.waitFor(()=>expect(state.chatSending).toBe(false));
    expect(sent[1]).toEqual(sent[0]);
    expect(input.value).toBe("draft");
    expect(narrate).not.toHaveBeenCalledWith(reply);
    expect(retry).toBeUndefined();
    outcome="done";
    await sendChatMessage("hello");
    expect(sent[2].turnId).not.toBe(sent[0].turnId);
    expect(narrate).toHaveBeenCalledWith(reply);
    outcome="failed";
    await sendChatMessage("failed");
    expect(state.chatSending).toBe(false);
    expect(retry).toBeUndefined();
    outcome="lost";
    await sendChatMessage("lost");
    expect(retry).toBeDefined();
    await resetChatSession();
    expect(retry).toBeUndefined();
    expect(renderReceipt.mock.calls).toEqual([[],[],[]]);
    outcome="invalid";
    await sendChatMessage("rejected");
    expect(input.value).toBe("draft");
    input.value="";
    await sendChatMessage("rejected");
    expect(input.value).toBe("rejected");
    input.value="";
    vi.stubGlobal("crypto",undefined);
    await sendChatMessage("unavailable");
    expect(input.value).toBe("unavailable");
    expect(sent.at(-1)?.message).toBe("rejected");
  } finally {vi.unstubAllGlobals();}
});

it("follows the actor's model until an explicit Studio choice for that actor and project, including after reload",async()=>{
  const model={provider:"custom",modelId:"other"};
  const legacy="ema.selectedModel";
  const saved=new Map([[legacy,"custom::other"]]), clicks=new Map<string,()=>void>();
  const label={textContent:""}, trigger={classList:{remove(){}},setAttribute(){}};
  const list={innerHTML:"",querySelectorAll(){
    return Array.from(this.innerHTML.matchAll(/data-model-key="([^"]*)"/g),([,key])=>({
      getAttribute:()=>key,addEventListener:(_:string,click:()=>void)=>clicks.set(key,click),
    }));
  }};
  vi.stubGlobal("document",{getElementById:(id:string)=>id==="model-trigger"?trigger:
    id==="model-trigger-label"?label:id==="model-dropdown-list"?list:null});
  vi.stubGlobal("localStorage",{getItem:saved.get.bind(saved),setItem:saved.set.bind(saved),removeItem:saved.delete.bind(saved)});
  const sent:Record<string,unknown>[]=[];
  vi.stubGlobal("fetch",async (_:string,init?:RequestInit)=>{
    if(!init)return Response.json({models:[model],recommended:model});
    sent.push(JSON.parse(String(init.body)));
    return Response.json({success:true,chat:{messages:[]}});
  });
  const open=async(project:string)=>{
    vi.resetModules();
    vi.stubGlobal("window",{location:{pathname:"/projects/"+project}});
    const {state}=await import("../studio/state.js");
    const {loadAvailableModels,renderModelSelector}=await import("../studio/models.js");
    const {sendChatMessage}=await import("../studio/chat.js");
    state.currentId="sample";state.step="use";
    await loadAvailableModels();
    return {state,renderModelSelector,sendChatMessage};
  };
  try {
    const {state,renderModelSelector,sendChatMessage}=await open("test");
    expect(label.textContent).toBe("跟随角色");
    await sendChatMessage("default");
    state.step="teacher";
    renderModelSelector();
    clicks.get("custom::other")!();
    expect(state.step).toBe("teacher");
    expect(sent).toHaveLength(1);
    state.step="use";
    state.currentId="second";
    renderModelSelector();
    expect(label.textContent).toBe("跟随角色");
    await sendChatMessage("other actor");
    state.currentId="sample";
    renderModelSelector();
    await sendChatMessage("manual");
    await (await open("another")).sendChatMessage("other project");
    const reloaded=await open("test");
    await reloaded.sendChatMessage("reloaded");
    clicks.get("")!();
    expect(saved).toEqual(new Map([[legacy,"custom::other"]]));
    await reloaded.sendChatMessage("follow");
    expect(sent).toHaveLength(6);
    expect(sent[1]).toMatchObject({id:"second",projectId:"test"});
    expect(sent[3]).toMatchObject({id:"sample",projectId:"another"});
    for(const i of [0,1,3,5]) {
      expect(sent[i]).not.toHaveProperty("provider");
      expect(sent[i]).not.toHaveProperty("modelId");
    }
    for(const i of [2,4])expect(sent[i]).toMatchObject({id:"sample",projectId:"test",...model});
  } finally {vi.unstubAllGlobals();}
});

it("follows the current project's model without making chat depend on a price",async()=>{
  const {projectConfigPath}=await import("@prismshadow/penguin-core");
  const {stringify}=await import("smol-toml");
  const {resolveActorContext}=await import("../src/services/actor-context.js");
  const {pricedModel}=await import("../src/services/budget-ledger.js");
  const {resolveEmaConfig}=await import("../src/shared.js");
  const {id,personasDir}=fixture(), runtime={dataRoot:dirname(personasDir)};
  const globalCfg=resolveEmaConfig(runtime);
  const catalog=vi.fn(async()=>Response.json({models:[{provider:"custom",modelId:"catalog"}]}));
  vi.stubGlobal("fetch",catalog);
  try {
    const chat=(projectId:string)=>resolveActorContext(id,personasDir,{runtime,globalCfg,projectId,registered:true});
    for(const projectId of ["default_project","another_project"]){
      const file=projectConfigPath(runtime.dataRoot,projectId);
      const model={provider:"custom",model_id:projectId+"-default"};
      mkdirSync(dirname(file),{recursive:true});
      writeFileSync(file,stringify({default_model:model,models:[model]}));
      expect(await chat(projectId)).toMatchObject({provider:model.provider,modelId:model.model_id});
    }
    await expect(pricedModel(runtime.dataRoot,globalCfg,id)).rejects.toThrow("pricing_missing");
    expect(catalog).not.toHaveBeenCalled();
    expect(await chat("empty_project")).toMatchObject({modelId:"catalog"});
  } finally {vi.unstubAllGlobals();}
});
