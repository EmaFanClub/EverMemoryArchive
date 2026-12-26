import { expect, it, vi } from "vitest";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, unlinkSync } from "node:fs";
import { actorDigest, ensureEmaGlobalConfig, type WorldState } from "@prism-shadow/EverMemoryArchive";
import { createUseEmaRoutes } from "../src/routes.js";
import { getAgentStateDir } from "../src/shared.js";
import { createPersona } from "../src/services/persona-store.js";
import { actorTools } from "./actor-tools.js";
import { buildCompanionChatPrompt, sendPersonaChatMessage } from "../src/studio-chat.js";
import { ActorActions } from "../src/services/actor-actions.js";
import type { PersonaChatSession } from "../src/services/chat-session.js";
import { openTextWorld } from "../src/services/text-world.js";
import { roomView } from "../src/services/room-turn.js";

function workshop(dataRoot: string, id: string, personasDir?: string) {
  const globalCfg = ensureEmaGlobalConfig({ dataRoot, personasDir });
  createPersona({ id, name: id, owner: "Visitor" }, globalCfg.personasDir, globalCfg);
  const file = join(getAgentStateDir(id, globalCfg), "system_config.yaml");
  writeFileSync(file, "tools: { builtin: [] }\n");
  const actions = new ActorActions();
  actions.mcpUrl = () => "http://localhost:17001/api/ema/mcp";
  const actors = { actions, port: () => undefined, ownsClock: () => false,
    space: () => undefined, status: () => ({ state: "unmanaged" as const }) };
  const runtime = { actors, dataRoot, configPath: globalCfg.configPath, personasDir: globalCfg.personasDir };
  return { globalCfg, runtime, actions, file };
}

it("only an ordinary private message can use the private text projection", () => {
  const privateWorld: WorldState = {
    world:"garden",at:1,revision:"a".repeat(64),v:1,
    self:{place:"暖房",activity:"整理花架"},objects:[],offers:[{id:"seed",label:"种下种子"}],
  };
  function prompt(world="webui",partId="webui:chat",id="player") {
    return buildCompanionChatPrompt({charName:"A",history:[],privateWorld,
      currentBatch:[{id:"one",world,partId,sender:{id,name:"B"},timestamp:1,content:"hi"}]});
  }
  expect(prompt()).toContain("暖房");
  expect(prompt()).toContain("整理花架");
  // The scene describes facts. Action references come from the live task, not this formatter.
  expect(prompt()).not.toMatch(/种下种子|seed=|^choice: /m);
  for(const other of [prompt("qqbot","group"),prompt("web"),prompt("hd0","hd0:room"),prompt("webui","other"),prompt("webui","webui:chat","other")])
    expect(other).not.toMatch(/暖房|整理花架|种下种子/);
});

it("keeps identical WebUI and Room words distinct from input through commit", async () => {
  const root=mkdtempSync(join(tmpdir(),"ema-origins-"));
  vi.stubEnv("HOME",root);
  vi.stubEnv("USERPROFILE",root);
  try {
    const {actions, runtime, file}=workshop(root,"demo");
    const prompts:string[]=[];
    const privateText="这只是本轮的最后文字。";
    const host={
      createSession:async()=>({sessionId:"offline"}),
      async run(sessionId:string, batch:{text:string}[]) {
        prompts.push(batch[0]!.text);
        const tools=actorTools(actions,sessionId,batch[0]!.text);
        if (prompts.length===1) await tools.post(["好。"]);
        if (prompts.length===2) {
          const remembered=await tools.recall("好。");
          expect(remembered).toContain("好。");
          expect(remembered).not.toContain(privateText);
          await tools.act(tools.choice("点头"));
          await tools.post(["好。"], { delivery: "joy.soft" });
        }
        return {sessionId,queued:false};
      },
      sessionResult:async()=>({status:"completed" as const,text:privateText,error:null}),
    };
    const app=createUseEmaRoutes({...runtime,host});
    const room=roomView({v:2,seat:"sofa",fish:"desk",activity:"read",phase:"solo",actions:["nod"]})!;
    const send=async (receipt=false,scene?:typeof room)=>{
      const res=await app.request(receipt?"/persona/chat/receipt":"/persona/chat",{
        method:"POST",headers:{"content-type":"application/json"},
        body:JSON.stringify({id:"demo",projectId:"default_project",turnId:crypto.randomUUID(),
          message:"点点头",...(receipt && {op:"send",room:scene})}),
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
    const web=await send();
    expect(readFileSync(file,"utf8")).toContain(actions.mcpUrl!());
    expect(web.reply.text).toBe("好。");
    expect(web.motion).toBeUndefined();
    expect(await send(true,room)).toMatchObject({state:"done",say:"好。",motion:{skill:"nod"},delivery:"joy.soft"});
    const chat=await history();
    expect(web.chat.actorSession.id).toBeTruthy();
    expect(chat.actorSession?.id).toBe(web.chat.actorSession.id);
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
    const withoutScene=await send(true);
    expect(withoutScene).toMatchObject({state:"done",say:""});
    expect(withoutScene.motion).toBeUndefined();
    expect(prompts[2]).toMatch(/^to: [\w-]+$/m);
    expect(prompts[2]).not.toMatch(/^choice: [\w-]+ 点头$/m);
    expect((await history()).messages.at(-1)).toMatchObject({channel:"hd0:room",text:""});
    actions.mcpUrl=()=>undefined;
    expect((await send()).reply.text).toBe("");
    expect(prompts[3]).not.toMatch(/^(to|from|choice): /m);
  } finally {vi.unstubAllEnvs();rmSync(root,{recursive:true,force:true});}
});

// Real text handler -> existing private UNIX writer -> persisted world -> next
// conversation turn. A synthetic actor and book, no UI or network model.
it.skipIf(process.platform !== "linux")("commits a real text choice once, shares it with the next turn, respects revocation", async () => {
  const home=mkdtempSync("/tmp/ema-t-");
  vi.stubEnv("HOME",home);
  const personas=join(home,".penguin/data/projects/default_project/agents/system_agent/app/data/ema/fixtures");
  const dir=join(personas,"offline");
  const state=join(home,".local/share/ema-offline-life/state");
  const key=actorDigest(dir);
  const space=join(home,".local/share/ema/actor-spaces",key);
  const grant=join(space,"grant.json");
  const {actions,globalCfg,runtime}=workshop(join(home,".penguin/data"),"offline",personas);
  mkdirSync(space,{mode:0o700,recursive:true});
  writeFileSync(grant,JSON.stringify({v:1,key,source:actorDigest(state),actor:"offline",
      space:"studio:chat",project:"default_project"}),{mode:0o600});
  writeFileSync(join(dir,"trained-checkpoint.json"),JSON.stringify({personality:{
    name:"A",coreIdentity:"A",version:"1",speechStyleRules:[],cognitiveOSPatterns:[],
    emotionalDynamics:[],behavioralHabits:[],antiOocConstraints:[]}}));
  const proc=spawn(process.execPath, ["--no-warnings", "--import", "../tests/resolve.mjs", "../tests/writer.mjs"],{
    cwd:fileURLToPath(new URL("../../ema/runtime/actor/",import.meta.url)),
    env: { HOME: home }});
  const exit=once(proc,"exit");
  let errors="";
  proc.stderr.on("data",data=>{errors+=data});
  try {
    await Promise.race([once(proc.stdout,"data"),exit.then(()=>{throw Error(errors)})]);
    const snapshot=()=>JSON.parse(readFileSync(join(state,"resume.json"),"utf8"));
    const before=snapshot();
    const prompts:string[]=[];
    let response="可以说泡茶，但先不做。";
    const host={
      createSession:async()=>({sessionId:"offline"}),
      run:async (sessionId:string,m:{text:string}[])=>{
        prompts.push(m[0]!.text);
        const tools=actorTools(actions,sessionId,m[0]!.text);
        if (prompts.length===3)
          expect(await tools.act(tools.choice("泡茶"))).toMatchObject({stage:"started"});
        if (prompts.length!==2)
          await tools.post([response],prompts.length===3 ? {delivery:"joy.soft"} : {});
        return {sessionId,queued:false};
      },
      sessionResult:async()=>({status:"completed" as const,text:prompts.length===2 ? response : "没有说出口。",error:null}),
    };
    const send=()=>sendPersonaChatMessage("offline","我想听听你在做什么",host,personas,{runtime,globalCfg});
    expect((await send()).reply.worldReceipt).toBeUndefined();
    expect(prompts[0]).toMatch(/^choice: [\w-]+ 泡茶$/m);
    expect(prompts[0]).not.toContain("Never copy this.");
    expect(snapshot().dwelling.current).toBeNull();
    response='<Action intent="brew">不执行。</Action>';
    const silent=await send();
    expect(silent.reply.worldReceipt).toBeUndefined();
    expect(silent.reply.text).toBe("");
    expect(snapshot().dwelling.current).toBeNull();
    response='我去泡壶茶。';
    const result=await send();
    expect(result.reply).toMatchObject({text:"我去泡壶茶。",delivery:"joy.soft",
      worldReceipt:{stage:"started",id:"brew",label:"泡茶"}});
    expect(result.motion).toBeUndefined();
    expect(snapshot().dwelling.current.id).toBe("brew");
    expect(snapshot().next).toBe(before.next);
    response='还在泡呢。';
    await send();
    expect(prompts[3]).toContain("当前活动：泡茶");
    expect(prompts[3]).toContain("开始了，不代表完成");
    expect(snapshot().worldState.receipts).toHaveLength(1);
    const pending=await openTextWorld(dir,"default_project","last");
    expect(pending?.frame.offers.map(k=>k.id)).toEqual(["break_activity"]);
    unlinkSync(grant);
    expect((await pending?.choose("break_activity"))?.reason).toBe("permission");
    expect(snapshot().dwelling.current.id).toBe("brew");
    expect(await openTextWorld(dir,"default_project","again")).toBeUndefined();
    expect(prompts).toHaveLength(4);
  } finally {
    proc.kill();
    await exit;
    vi.unstubAllEnvs();
    rmSync(home,{recursive:true,force:true});
  }
},15000);
