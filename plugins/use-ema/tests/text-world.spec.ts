import { expect, it, vi } from "vitest";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { hash } from "node:crypto";
import { readRuntimeCheckpoint } from "@prism-shadow/ema-penguin/runtime-lease.js";
import { startActor } from "@prism-shadow/EverMemoryArchive/actors/actor-host";
import { actorBinding } from "@prism-shadow/EverMemoryArchive/actors/actor-binding";
import { hd0, mountedHD0 } from "./hd0.js";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, unlinkSync } from "node:fs";
import { ensureEmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import type { WorldState } from "@prism-shadow/ema-world/world-state.js";
import { createUseEmaRoutes } from "../src/routes.js";
import { getAgentStateDir } from "@prism-shadow/EverMemoryArchive/shared";
import { createPersona } from "@prism-shadow/EverMemoryArchive/personas/persona-store";
import { actorTools } from "./actor-tools.js";
import { buildCompanionChatPrompt } from "@prism-shadow/ema-actor/context.js";
import { sendPersonaChatMessage } from "@prism-shadow/EverMemoryArchive/actors/private-chat";
import { chatStore, type PersonaChatSession } from "@prism-shadow/EverMemoryArchive/actors/chat-session";
import { openTextWorld } from "@prism-shadow/EverMemoryArchive/actors/text-world";
import * as camera from "../../ema-world-room-hd0/src/private-lens.js";
import { roomView } from "../../ema-world-room-hd0/src/room-turn.js";

function workshop(dataRoot: string, id: string) {
  const globalCfg = ensureEmaGlobalConfig({ dataRoot });
  createPersona({ id, name: id, owner: "Visitor" }, globalCfg.personasDir, globalCfg);
  const file = join(getAgentStateDir(id, globalCfg), "system_config.yaml");
  writeFileSync(file, "tools: { builtin: [] }\n");
  const actors = { ...mountedHD0(), mcpUrl: (): string | undefined => "http://localhost:17001/api/ema/mcp" };
  const runtime = { actors, dataRoot, configPath: globalCfg.configPath, personasDir: globalCfg.personasDir };
  return { globalCfg, runtime, file };
}

it("only an ordinary private message can use the private text projection", () => {
  const privateWorld: WorldState = {
    world:"garden",at:1,revision:"a".repeat(64),v:1,
    self:{place:"暖房",activity:"整理花架"},objects:[],
  };
  function prompt(world="webui",partId="webui:chat",id="player") {
    return buildCompanionChatPrompt({charName:"A",history:[],privateWorld,
      currentBatch:[{id:"one",world,partId,sender:{id,name:"B"},timestamp:1,content:"hi"}]});
  }
  expect(prompt()).toContain("暖房");
  expect(prompt()).toContain("整理花架");
  // The scene describes facts. Authority comes from the live task, not this formatter.
  expect(prompt()).not.toMatch(/种下种子|seed=|^(choice|here): /m);
  for(const other of [prompt("qqbot","group"),prompt("web"),prompt("hd0","hd0:room"),prompt("webui","other"),prompt("webui","webui:chat","other")])
    expect(other).not.toMatch(/暖房|整理花架|种下种子/);
});

it("keeps identical WebUI and Room words distinct from input through commit", async () => {
  const root=mkdtempSync(join(tmpdir(),"ema-origins-"));
  vi.stubEnv("HOME",root);
  vi.stubEnv("USERPROFILE",root);
  try {
    const {runtime, file}=workshop(root,"demo");
    const prompts:string[]=[];
    const privateText="这只是本轮的最后文字。";
    const host={
      createSession:async()=>({sessionId:"offline"}),
      async run(sessionId:string, batch:{text:string}[]) {
        prompts.push(batch[0]!.text);
        const tools=actorTools(runtime.actors.mcp,sessionId,batch[0]!.text);
        if (prompts.length===1) await tools.post(["好。"]);
        if (prompts.length===2) {
          const remembered=await tools.recall("好。");
          expect(remembered).toContain("好。");
          expect(remembered).not.toContain(privateText);
          await tools.act("room","nod");
          await tools.post(["好。"]);
        }
        return {sessionId,queued:false};
      },
      sessionResult:async()=>({status:"completed" as const,text:privateText,error:null}),
    };
    const app=createUseEmaRoutes({...runtime,host});
    const room=roomView({v:2,seat:"sofa",fish:"desk",activity:"read",phase:"solo",actions:["nod"]})!;
    const request=async (turn?:{turnId:string;op:"send"|"status";room?:typeof room})=>{
      const res=await app.request(turn?"/persona/chat/receipt":"/persona/chat",{
        method:"POST",headers:{"content-type":"application/json"},
        body:JSON.stringify({id:"demo",projectId:"default_project",...(turn ?? {turnId:crypto.randomUUID()}),
          ...(turn?.op!=="status" && {message:"点点头"})}),
      });
      const body=await res.json();
      expect(res.status).toBe(200);
      expect(JSON.stringify(body)).not.toContain(privateText);
      return body;
    };
    const history=async ():Promise<PersonaChatSession>=>{
      const res=await app.request("/persona/chat?id=demo");
      expect(res.status).toBe(200);
      const {chat}=await res.json();
      expect(JSON.stringify(chat)).not.toContain(privateText);
      return chat;
    };
    const web=await request();
    const log=chatStore(join(runtime.personasDir,"demo"));
    const generation=log.head()?.actorSession?.id;
    expect(readFileSync(file,"utf8")).toContain(runtime.actors.mcpUrl());
    expect(web.reply.text).toBe("好。");
    expect(web.motion).toBeUndefined();
    const spoken=await request({turnId:crypto.randomUUID(),op:"send",room});
    expect(spoken).toMatchObject({state:"done",say:"好。",motion:{skill:"nod"},voiceId:expect.any(String)});
    expect(spoken).not.toHaveProperty("delivery");
    const chat=await history();
    expect(generation).toBeTruthy();
    expect(log.head()?.actorSession?.id).toBe(generation);
    for(const view of [web.chat,chat]) expect(view).not.toHaveProperty("actorSession");
    expect(chat.messages).toHaveLength(4);
    for (const [i,world,channel] of [[0,"webui","webui:chat"],[1,"hd0","hd0:room"]] as const) {
      const [input,reply]=chat.messages.slice(i*2);
      expect(input).toMatchObject({role:"user",senderId:"player",text:"点点头",world,channel});
      expect(reply).toMatchObject({role:"companion",speaker:"demo",text:"好。",world,channel,actorTurn:input!.actorTurn});
      expect(prompts[i]).toContain(`<World>${world}</World>`);
      expect(prompts[i]).toContain(`<Channel>${channel}</Channel>`);
      expect(prompts[i]).toContain(`id="${input!.id}"`);
    }
    expect(new Set(chat.messages.map(m=>m.id)).size).toBe(4);
    const turnId=crypto.randomUUID();
    const withoutScene=await request({turnId,op:"send"});
    expect(withoutScene).toEqual({version:1,turnId,state:"done",say:"",recovered:false});
    expect(prompts[2]).toContain("<Channel>hd0:room</Channel>");
    expect(prompts[2]).not.toContain("房间实况");
    expect(prompts[2]).toMatch(/^to: [\w-]+$/m);
    expect(prompts[2]).not.toMatch(/^choice: /m);
    // A later change to scene sharing cannot upgrade or replay an accepted turn.
    const recovered={...withoutScene,recovered:true};
    expect(await request({turnId,op:"status"})).toEqual(recovered);
    expect(await request({turnId,op:"send",room})).toEqual(recovered);
    expect(prompts).toHaveLength(3);
    const after=await history();
    expect(after.messages).toHaveLength(6);
    expect(after.messages.at(-1)).toMatchObject({channel:"hd0:room",text:""});
    runtime.actors.mcpUrl=()=>undefined;
    expect((await request()).reply.text).toBe("");
    expect(prompts[3]).not.toMatch(/^(to|from|here|choice): /m);
  } finally {vi.unstubAllEnvs();rmSync(root,{recursive:true,force:true});}
});

it("only an explicitly unmanaged Room can present its separate camera grant", async () => {
  const home=mkdtempSync(join(tmpdir(),"ema-lens-"));
  vi.stubEnv("HOME",home);
  vi.stubEnv("USERPROFILE",home);
  const lens=vi.spyOn(camera,"privateLens");
  try {
    const {runtime,globalCfg}=workshop(home,"demo");
    const room=roomView({v:2,seat:"sofa",activity:"read",fish:"away",phase:"solo",doing:"cook",
      actions:["nod","break_activity"],awareness:{activity:"working",near:"near"}})!;
    const host={createSession:async()=>({sessionId:"local"}),run:async (sessionId:string)=>({sessionId,queued:false}),
      sessionResult:async()=>({status:"completed" as const,text:"",error:null})};
    const viewChannel={turn:"one",channel:{},report:()=>{throw Error("no camera grant")}};
    for(const scene of [{...room,activity:"groom" as const},{...room,doing:"wash"}]) {
      expect(roomView(scene)).toBeDefined();
      await sendPersonaChatMessage("demo","hi",host,globalCfg.personasDir,{runtime,globalCfg,room:scene,viewChannel});
    }
    expect(lens).not.toHaveBeenCalled();
    for(const state of ["offline","paused","starting","online","unmanaged"] as const) {
      const actors={...runtime.actors,status:()=>({state}),
        managed:()=>state==="unmanaged"?undefined:{binding:undefined,offline:state!=="online"}};
      await sendPersonaChatMessage("demo","hi",host,globalCfg.personasDir,{runtime:{...runtime,actors},globalCfg,room,viewChannel});
      expect(lens).toHaveBeenCalledTimes(state==="unmanaged"?1:0);
    }
    expect(await lens.mock.results[0]!.value).toBeUndefined();
  } finally {lens.mockRestore();vi.unstubAllEnvs();rmSync(home,{recursive:true,force:true});}
});

it("inspects without acting, executes directly once, shares the receipt and respects revocation", async () => {
  const home=mkdtempSync(join(tmpdir(),"ema-t-"));
  vi.stubEnv("HOME",home);
  vi.stubEnv("USERPROFILE",home);
  let actor: Awaited<ReturnType<typeof startActor>> | undefined;
  try {
    const {globalCfg,runtime}=workshop(home,"offline");
    const personas=globalCfg.personasDir, dir=join(personas,"offline");
    const state=join(home,"state"), spaces=join(home,"spaces"), key=hash("sha256", dir);
    const space=join(spaces,key), grant=join(space,"grant.json");
    mkdirSync(state,{mode:0o700});
    mkdirSync(space,{mode:0o700,recursive:true});
    writeFileSync(grant,JSON.stringify({v:1,key,source:hash("sha256", state),actor:"offline",
      space:"studio:chat",project:"default_project"}),{mode:0o600});
    const binding=()=>actorBinding(dir,"default_project","studio:chat",spaces);
    let nextAt=0;
    actor=await startActor(state,{
      binding:binding()!, active:()=>!!binding(), residence:hd0, idleUntil:now=>now+600,
      async observe() { throw Error("unexpected observation"); },
      report(status) { nextAt=status.nextAt; },
      fail(reason) { throw Error(reason); },
    });
    const port=()=>binding()?actor:undefined;
    const {mcp,mcpUrl}=runtime.actors;
    const actors={mcp,mcpUrl,port,managed:()=>({binding:binding(),offline:false}),status:()=>({state:"online" as const})};
    const before=nextAt;
    const prompts:string[]=[];
    let response="可以说泡茶，但先不做。";
    const host={
      createSession:async()=>({sessionId:"offline"}),
      run:async (sessionId:string,m:{text:string}[])=>{
        prompts.push(m[0]!.text);
        const tools=actorTools(mcp,sessionId,m[0]!.text);
        if (prompts.length===1) {
          expect(await tools.act("room")).toMatchObject({description:expect.any(String),verbs:expect.any(Array)});
          expect(await tools.act("room","inspect")).toMatchObject({self:{activity:"休息"},
            objects:expect.arrayContaining([expect.objectContaining({id:"desk"})])});
          expect(await tools.act("room","inspect",{object:"tea"})).toMatchObject({id:"tea",verbs:expect.arrayContaining(["brew"])});
        }
        if (prompts.length===3) {
          const receipt=await tools.act("room","brew");
          expect(receipt).toMatchObject({stage:"started",id:"brew"});
          expect(await tools.act("room")).toMatchObject({description:expect.stringContaining("inspect"),verbs:[],receipt});
          expect(await tools.act("room","inspect")).toMatchObject({self:{activity:"泡茶"},receipt});
          expect(await tools.act("room","brew")).toMatchObject({stage:"rejected"});
        }
        if (prompts.length!==2)
          await tools.post([response]);
        return {sessionId,queued:false};
      },
      sessionResult:async()=>({status:"completed" as const,text:prompts.length===2 ? response : "没有说出口。",error:null}),
    };
    const send=()=>sendPersonaChatMessage("offline","我想听听你在做什么",host,personas,{runtime:{...runtime,actors},globalCfg});
    expect((await send()).reply.worldReceipt).toBeUndefined();
    expect(prompts[0]).toMatch(/^here: \S+/m);
    expect(prompts[0]).not.toMatch(/^choice: /m);
    expect(prompts[0]).not.toContain(hash("sha256", state));
    expect(actor.body()).toMatchObject({current:{activity:"resting"}});
    response='<Action intent="brew">不执行。</Action>';
    const silent=await send();
    expect(silent.reply.worldReceipt).toBeUndefined();
    expect(silent.reply.text).toBe("");
    expect(actor.body()).toMatchObject({current:{activity:"resting"}});
    const walk=await openTextWorld(dir,"default_project","walk",port);
    const lamp=()=>walk!.room("inspect",{object:"lamp"},()=>{});
    expect(await lamp()).toMatchObject({verbs:expect.arrayContaining(["lamp_dim"])});
    const moved=await walk!.room("move",{object:"shelf"},()=>{});
    expect(moved).toMatchObject({stage:"completed",id:"move.shelf"});
    expect(await lamp()).toMatchObject({id:"lamp",state:"亮",verbs:[],receipt:moved});
    expect(await walk!.room("lamp_dim",{},()=>{})).toMatchObject({stage:"rejected",reason:"expired"});
    response='我去泡壶茶。';
    const result=await send();
    expect(result.reply).toMatchObject({text:"我去泡壶茶。",
      worldReceipt:{stage:"started",id:"brew",label:"泡茶"}});
    expect(result.motion).toBeUndefined();
    expect(actor.body()).toMatchObject({current:{activity:"brew"}});
    expect(nextAt).toBe(before);
    response='还在泡呢。';
    await send();
    expect(prompts[3]).toContain("当前活动：泡茶");
    expect(prompts[3]).toContain("开始了，不代表完成");
    const pending=await openTextWorld(dir,"default_project","last",port);
    expect(pending?.frame.self.activity).toBe("泡茶");
    expect(await pending?.room(undefined,{},()=>{})).toMatchObject({verbs:["break_activity"]});
    unlinkSync(grant);
    expect(await pending?.room("break_activity",{},()=>{})).toMatchObject({reason:"permission"});
    expect(actor.body()).toBeUndefined();
    expect(await openTextWorld(dir,"default_project","again",port)).toBeUndefined();
    expect(prompts).toHaveLength(4);
    await actor.close();
    actor=undefined;
    expect(readRuntimeCheckpoint(state)).toMatchObject({
      dwelling:{current:{id:"brew"}}, worldState:{receipts:[{id:"move.shelf"},{id:"brew"}]}, next:before,
    });
  } finally {
    await actor?.close();
    vi.unstubAllEnvs();
    rmSync(home,{recursive:true,force:true});
  }
},15000);
