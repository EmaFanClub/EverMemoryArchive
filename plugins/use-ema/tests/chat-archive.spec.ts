import { afterEach, describe, expect, it, vi } from "vitest";
import { hash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { mountedHD0 } from "./hd0.js";
import { createUseEmaRoutes } from "../src/routes.js";
import type { WorkbenchHost } from "../src/module.js";
import { publicSpeech, splitActorText } from "@prism-shadow/ema-action/public-speech.js";
import { prepareQQDelivery, prepareWorldDelivery } from "../src/module.js";
import { chatStore, enqueueCompanionTurn, getPersonaChatState, resetPersonaChatState } from "@prism-shadow/ema-actor/chat.js";
import { turnKey } from "@prism-shadow/ema-transcript/turn-receipts.js";

const roots:string[]=[];
afterEach(()=>{for(const dir of roots.splice(0))rmSync(dir,{recursive:true,force:true});});
function fixture(host?:WorkbenchHost,actors?:ReturnType<typeof mountedHD0>){
  const root=mkdtempSync(join(tmpdir(),"ema-archive-"));
  roots.push(root);
  const id="sample", personasDir=join(root,"personas"), dir=join(personasDir,id);
  mkdirSync(dir,{recursive:true});
  writeFileSync(join(dir,"persona.toml"),'[persona]\nid="sample"\n');
  const app=createUseEmaRoutes({host,actors,appDataDir:root,configPath:join(root,"config.toml"),personasDir});
  const path="/api/plugins/@penguinharness/use-ema/personas/"+id, url=path+"/messages";
  const get=(tag?:string)=>app.request(url,{headers:tag?{"If-None-Match":tag}:{}});
  const reset=()=>app.request(url,{method:"DELETE"});
  const headers={"content-type":"application/json"};
  const post=(body:object)=>app.request(url,{method:"POST",headers,body:JSON.stringify(body)});
  const put=(turnId:string,body:object)=>app.request(path+"/turns/"+turnId,{method:"PUT",headers,body:JSON.stringify(body)});
  const receipt=(turnId:string,projectId:string)=>app.request(path+"/turns/"+turnId+"?projectId="+projectId);
  return {id,dir,get,post,reset,put,receipt,personasDir,store:chatStore(dir),file:join(dir,"chat-session.json"), read:()=>getPersonaChatState(id,personasDir)};
}
describe("archive safety",()=>{
  it("cancels queued work without overtaking the owner or blocking a namesake in another archive", async () => {
    const { id, personasDir } = fixture(), other = fixture();
    const entered = Promise.withResolvers<void>(), gate = Promise.withResolvers<void>();
    const active = new AbortController(), queued = new AbortController();
    const calls: string[] = [];
    const first = enqueueCompanionTurn(id, async () => {
      entered.resolve();
      await gate.promise;
      calls.push("finished");
    }, personasDir, active.signal).then(() => calls.push("returned"), () => calls.push("abandoned"));
    await entered.promise;
    const second = enqueueCompanionTurn(id, async () => calls.push("started"), personasDir, queued.signal)
      .catch(reason => calls.push(reason.message));
    queued.abort(Error("paused"));
    active.abort();
    const third = enqueueCompanionTurn(id, async () => calls.push("next"), personasDir);
    const independent = enqueueCompanionTurn(other.id, async () => "ready", other.personasDir);
    try {
      expect(await Promise.race([independent, new Promise(resolve => setImmediate(resolve))])).toBe("ready");
      expect(calls).toEqual(["paused"]);
    } finally {
      gate.resolve();
      await Promise.all([first, second, third, independent]);
    }
    expect(calls).toEqual(["paused", "finished", "returned", "next"]);
  });

  it("enqueueCompanionTurn propagates caller rejection without leaking an unhandled rejection on the tracked chain", async () => {
    const { id, personasDir } = fixture();
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      await expect(
        enqueueCompanionTurn(id, async () => {
          throw new Error("HTTP 503: penguin-server is starting");
        }, personasDir),
      ).rejects.toThrow(/penguin-server is starting/);
      await new Promise((r) => setTimeout(r, 25));
      expect(unhandled).toHaveLength(0);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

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
    log.messages=[{id:"msg_c_life_"+hash("sha256", JSON.stringify([channel,"r"])),role:"companion",
      speaker:f.id,world:"qqbot",channel,at:new Date(at).toISOString(),text:"old"}];
    writeFileSync(f.file,JSON.stringify(log));
    prepareQQDelivery(f.dir,channel)(true,at,"r","duplicate");
    prepareWorldDelivery(f.dir,{world:"other",channel})(true,at,"r","other");
    expect(f.read().messages.map(m=>[m.world,m.text])).toEqual([["qqbot","old"],["other","other"]]);
  });
  it("accepts each private send once, not each HTTP request or distinct text",async()=>{
    let calls=0;
    const actors=mountedHD0();
    const f=fixture({
      async createSession(){return {sessionId:"local"};},
      async run(sessionId){calls++;return {sessionId,queued:true};},
      async sessionResult(){return {status:"completed",text:"",error:null};},
    }, actors);
    const message="调暗些",projectId="default_project",turnId=randomUUID();
    const request={message,projectId,world:"webui",channel:"webui:chat"};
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
    expect(await (await f.put(turnId,request)).json()).toMatchObject({state:"done",recovered:false,say:""});
    actors.mounted=()=>false;
    expect(await (await f.put(turnId,request)).json()).toEqual({state:"done",recovered:true,say:"",turnId,version:1});
    const fresh=async()=>(await f.put(randomUUID(),request)).json();
    expect(await fresh()).toMatchObject({state:"failed"});
    actors.residence={...actors.residence,id:"garden"};
    actors.mounted=()=>true;
    expect(await fresh()).toMatchObject({state:"failed"});
    const rows=f.read().messages;
    expect(rows.map(m=>[m.world,m.channel])).toEqual([
      ["webui","webui:chat"],["webui","webui:chat"],["hd0","hd0:room"],["hd0","hd0:room"],
    ]);
    expect(calls).toBe(2);
    expect((await f.post({...web,turnId:randomUUID()})).status).toBe(200);
    expect((await f.post({message,projectId})).status).toBe(200);
    expect(calls).toBe(4);
    await f.reset();
    expect((await f.post(web)).status).toBe(409);
    expect(f.read().messages).toHaveLength(0);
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
    expect(f.read().messages).toHaveLength(0);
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
    for(const [input,reply,say] of [[room,room,""],[old,old,"旧答复"],[web,web],[qq,qq],[room,old],[old,room]] as const){
      const raw=JSON.stringify({personaId:f.id,messages:[
        {...qq,id:"msg_u_"+key,role:"user",text:"unrelated"},
        {...input,id:"msg_u_"+key,role:"user",speaker:"player",senderId:"player",text:message},
        {...reply,id:"msg_c_"+key,role:"companion",speaker:f.id,text:say??"private",os:"private"},
      ]});
      writeFileSync(f.file,raw);
      const result=await (await f.receipt(turnId,projectId)).json();
      if(say!==undefined){
        expect(result).toEqual({state:"done",say,recovered:true,turnId,version:1});
        expect(await (await f.put(turnId,{projectId,message})).json()).toEqual(result);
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
  it("reads the empty conversation without creating a store; concurrent changes use the latest chat",async()=>{
    const f=fixture();
    writeFileSync(join(f.dir, "training-sessions.json"), "{invalid gallery");
    expect((await f.get()).status).toBe(200);
    const first=f.read(), competing=f.read();
    expect(first.messages).toEqual([]);
    expect(existsSync(f.file)).toBe(false);
    expect(existsSync(f.store.file)).toBe(false);
    f.store.update(first,latest=>{latest.title="new";return "write";});
    f.store.update(competing,latest=>{
      expect(latest.title).toBe("new");
      latest.messages.push({id:"msg_c_more",role:"companion",speaker:f.id,text:"later",at:first.updatedAt});
      return "write";
    });
    expect(f.read().title).toBe("new");
    expect(f.read().messages.map(m=>m.id)).toEqual(["msg_c_more"]);
    expect(readdirSync(f.dir).some(n=>n.endsWith(".tmp"))).toBe(false);
    expect(resetPersonaChatState(f.id,f.personasDir).messages).toHaveLength(0);
  });
  it.each(['{"messages":["secret"', '{"personaId":"sample","messages":"secret"}',
           '{"personaId":"other","messages":[]}', '{"personaId":"sample","messages":[null]}'])(
    "GET, send and reset fail closed without echoing or overwriting damaged history (%#)",async raw=>{
      const f=fixture();
      writeFileSync(f.file,raw);
      for(const res of [await f.get(),await f.post({message:"fixture"}),await f.reset()]){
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
      expect(f.read().messages).toHaveLength(0);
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
    expect(f.read().messages).toHaveLength(0);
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
    expect(f.read().messages).toEqual([]);
    expect(f.store.receipt(turnKey("webui:default_project",request.turnId))?.phase).toBe("failed");
  });
  it("does not treat unavailable storage as first use",async()=>{
    const f=fixture();mkdirSync(f.file);
    expect((await f.get()).status).toBe(503);
    expect(()=>f.read()).toThrow();
    expect(readdirSync(f.file)).toEqual([]);
  });
});

it("scopes model receipts and chat overrides to the signed-in Studio account and companion",async()=>{
  const {studioApp,studioPath,studioWrite}=await import("./studio.js");
  const {id,dir,personasDir,read}=fixture();
  const runtime={dataRoot:dirname(personasDir),personasDir};
  const catalogue=await import("@prism-shadow/ema-penguin/model-catalog.js"), chat=await import("@prism-shadow/ema-actor/private-chat.js");
  const model={provider:"custom",modelId:"other"}, projectId="default_project", scope={userId:"first",projectId,isAdmin:true};
  const models=vi.spyOn(catalogue,"listAvailableChatModels").mockResolvedValue({models:[{...model,displayName:"Other",configured:true}],recommended:null});
  const session=read();
  const send=vi.spyOn(chat,"privateTurn").mockResolvedValue({result:{chat:session,reply:session.messages[0]}});
  vi.stubGlobal("fetch",vi.fn(()=>{throw Error("unexpected external call");}));
  const app=studioApp(runtime,scope), write=studioWrite(app);
  const path=(target=id,project=projectId)=>`/studio/personas/${target}/model?projectId=${project}`;
  const setting=async(target=id)=>(await app.request(studioPath+path(target))).json();
  const put=(body:object,project=projectId)=>write("PUT",path(id,project),body,{requestId:randomUUID()});
  const talk=async(values:object={})=>{
    expect((await write("POST",`/personas/${id}/messages`,{projectId,message:"hi",...values})).status).toBe(200);
    return send.mock.calls.at(-1)?.[4];
  };
  const profile=readFileSync(join(dir,"persona.toml"));
  try{
    expect((await put(model,"other")).status).toBe(403);
    expect(await setting()).toMatchObject({model:null});
    expect((await put({...model,modelId:"missing"})).status).toBe(400);
    const saved=await put(model);
    expect(await saved.json()).toMatchObject({ok:true,id,changed:true,model});
    expect(JSON.parse(decodeURIComponent(saved.headers.get("X-Ema-Edit")!))).toMatchObject({state:"saved"});
    expect(models).toHaveBeenCalledWith({dataRoot:runtime.dataRoot},projectId);
    expect((await put(model)).headers.has("X-Ema-Edit")).toBe(false);
    expect(await setting()).toMatchObject({model});
    expect(await talk()).toMatchObject(model);
    const manual={provider:"explicit",modelId:"another"};
    expect(await talk(manual)).toMatchObject(manual);
    expect(await talk({room:{}})).toMatchObject({fromRoom:true,provider:undefined,modelId:undefined});
    scope.userId="second";
    expect(await talk()).toMatchObject({provider:undefined,modelId:undefined});
    scope.userId="first";
    mkdirSync(join(personasDir,"second"));
    writeFileSync(join(personasDir,"second","persona.toml"),'[persona]\nid="second"\n');
    expect(await setting("second")).toMatchObject({model:null});
    expect((await app.request(studioPath+path(id,"other"))).status).toBe(403);
    const cleared=await write("DELETE",path(),undefined,{requestId:randomUUID()});
    expect(await cleared.json()).toMatchObject({changed:true,model:null});
    expect(await setting()).toMatchObject({model:null});
    await put(model);
    writeFileSync(join(dir,".creation.json"),JSON.stringify({registered:true,syncResult:{personaId:id},instance:randomUUID()}));
    expect(await setting()).toMatchObject({model:null});
    expect(readFileSync(join(dir,"persona.toml"))).toEqual(profile);
    expect(fetch).not.toHaveBeenCalled();
  }finally{vi.restoreAllMocks();vi.unstubAllGlobals();}
});

it("follows the current project's model without making chat depend on a price",async()=>{
  const {projectConfigPath}=await import("@prismshadow/penguin-core");
  const {stringify}=await import("smol-toml");
  const {resolveActorContext}=await import("@prism-shadow/ema-actor/connection.js");
  const {pricedModel}=await import("@prism-shadow/ema-penguin/meter.js");
  const {resolveEmaConfig}=await import("@prism-shadow/ema-penguin/project.js");
  const {id,personasDir}=fixture(), runtime={dataRoot:dirname(personasDir)};
  const globalCfg=resolveEmaConfig(runtime);
  const catalog=vi.fn(async()=>Response.json({models:[{provider:"custom",modelId:"catalog"}]}));
  vi.stubGlobal("fetch",catalog);
  try {
    const chat=(projectId:string)=>resolveActorContext(id,personasDir,{runtime,globalCfg,projectId});
    for(const projectId of ["default_project","another_project"]){
      const file=projectConfigPath(runtime.dataRoot,projectId);
      const model={provider:"custom",model_id:projectId+"-default"};
      mkdirSync(dirname(file),{recursive:true});
      writeFileSync(file,stringify({default_model:model,models:[model]}));
      expect((await chat(projectId)).model).toMatchObject({provider:model.provider,modelId:model.model_id});
    }
    await expect(pricedModel(runtime.dataRoot,globalCfg,id)).rejects.toThrow("pricing_missing");
    expect(catalog).not.toHaveBeenCalled();
    expect((await chat("empty_project")).model).toMatchObject({modelId:"catalog"});
  } finally {vi.unstubAllGlobals();}
});

describe("Studio chat refresh",()=>{
  it("keeps a stable empty conversation without creating an archive; detects a replacement legacy log",async()=>{
    const f=fixture(), first=await f.get(), tag=first.headers.get("etag")!;
    expect(first.status).toBe(200);
    expect(tag).toMatch(/^W\/"[a-f0-9]{64}"$/);
    expect((await f.get(tag)).status).toBe(304);
    expect(existsSync(f.store.file)).toBe(false);
    const log=f.read();
    log.messages.push({id:"legacy",role:"companion",speaker:f.id,text:"before",at:log.updatedAt});
    writeFileSync(f.file,JSON.stringify(log));
    const legacy=await f.get(tag), previous=legacy.headers.get("etag")!;
    expect(legacy.status).toBe(200);
    expect((await f.get(previous)).status).toBe(304);
    log.messages[0].text="after!";
    writeFileSync(f.file,JSON.stringify(log));
    expect(await (await f.get(previous)).json()).toMatchObject({chat:log});
    expect(existsSync(f.store.file)).toBe(false);
  });

  it("skips message reads on 304 but detects equal-time ACKs and same-size resets",async()=>{
    const f=fixture(), at=Date.now(), post=prepareQQDelivery(f.dir,"qqbot:group:sample");
    post(true,at,"a","first");
    const tag=(await f.get()).headers.get("etag")!;
    const sql=vi.spyOn(DatabaseSync.prototype,"prepare");
    try {
      const response=await f.get(tag);
      expect(response.status).toBe(304);
      expect(response.headers.get("etag")).toBe(tag);
      expect(await response.text()).toBe("");
      expect(sql.mock.calls.flat().join(" ")).not.toMatch(/group_concat|select seq,body/i);
    } finally {sql.mockRestore();}
    post(true,at,"b","second");
    const changed=await f.get(tag), latest=changed.headers.get("etag")!;
    expect(await changed.json()).toMatchObject({chat:{messages:[
      {text:"first"},{text:"second",destination:"QQ 群聊"},
    ]}});
    const log=f.read();
    expect(log.messages[1]).not.toHaveProperty("destination");
    f.store.reset({...log,resetId:randomUUID()});
    const reset=await f.get(latest);
    expect(reset.status).toBe(200);
    f.store.turn(hash("sha256", "key"),"pair",{fp:hash("sha256", "fp")});
    expect((await f.get(reset.headers.get("etag")!)).status).toBe(304);
  });

  it("labels outside speakers and destinations on read, send and retry, never in the saved log",async()=>{
    const f=fixture({
      async createSession(){return {sessionId:"local"};},
      async run(sessionId){return {sessionId,queued:true};},
      async sessionResult(){return {status:"completed",text:"",error:null};},
    });
    const log=f.read();
    const visitor={role:"user" as const,speaker:"player",text:"test",at:log.updatedAt};
    const own={role:"companion" as const,speaker:f.id,text:"reply",at:log.updatedAt};
    log.messages=[
      {...visitor,id:"1",world:"qqbot",channel:"qqbot:group:x",senderId:"123",senderName:"小北"},
      {...visitor,id:"2",world:"qqbot",channel:"qqbot:c2c:y",senderId:"obs:456",senderName:"456"},
      {...visitor,id:"3",world:"qqbot",senderName:"obs:123456"},
      {...visitor,id:"nickname",world:"qqbot",senderId:"123",senderName:" 520 "},
      {...visitor,id:"name-only",world:"web",senderName:"007"},
      {...visitor,id:"id-only",world:"qqbot",senderId:"789",senderName:"789"},
      {...visitor,id:"4",world:"hd0",channel:"hd0:room",senderId:"player"},
      {...visitor,id:"5",world:"studio",channel:"studio:chat",senderId:"player"},
      {...own,id:"old"},
      {...own,id:"mixed",world:"studio",channel:"studio:chat"},
      {...own,id:"room",world:"hd0",channel:"hd0:room"},
      {...own,id:"direct",world:"qqbot",channel:"qqbot:c2c:hidden"},
      {...own,id:"web",world:"web",channel:"web:chatroom:hidden"},
    ];
    writeFileSync(f.file,JSON.stringify(log));
    const request={message:"你好",turnId:randomUUID(),projectId:"default_project"};
    for(const response of [await f.get(),await f.post(request),await f.post(request)]){
      expect(response.status).toBe(200);
      const {chat}=await response.json();
      expect(chat).not.toHaveProperty("actorSession");
      expect(chat.messages[0].byline).toEqual({name:"小北",source:"QQ 群聊"});
      expect(chat.messages[1].byline).toEqual({name:expect.stringMatching(/^访客·[a-f0-9]{8}$/),source:"QQ 私聊"});
      expect(chat.messages[2].byline).toEqual({name:"对方",source:"QQ"});
      expect(chat.messages[3].byline.name).toBe("520");
      expect(chat.messages[4].byline.name).toBe("007");
      expect(chat.messages[5].byline.name).toMatch(/^访客·[a-f0-9]{8}$/);
      for(const line of chat.messages.slice(6))expect(line).not.toHaveProperty("byline");
      expect(chat.messages.filter((m:{destination?:string})=>m.destination)).toMatchObject([
        {id:"direct",destination:"QQ 私聊"},{id:"web",destination:"网页"},
      ]);
    }
    expect(f.read().messages.slice(0,log.messages.length)).toEqual(log.messages);
  });
});
