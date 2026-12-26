import { expect, it, vi } from "vitest";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, unlinkSync } from "node:fs";
import { actorDigest, type WorldState } from "@prism-shadow/EverMemoryArchive";
import { buildCompanionChatPrompt, sendPersonaChatMessage } from "../src/studio-chat.js";
import { ActorActions } from "../src/services/actor-actions.js";
import { openTextWorld } from "../src/services/text-world.js";
import { roomView } from "../src/services/room-turn.js";

it("only an ordinary private message can use the private text projection", () => {
  const privateWorld: WorldState = {
    world:"garden",at:1,revision:"a".repeat(64),v:1,
    self:{place:"暖房",activity:"整理花架"},objects:[],offers:[{id:"seed",label:"种下种子"}],
  };
  function prompt(world="webui",partId="webui:chat",id="player") {
    return buildCompanionChatPrompt({charName:"A",history:[],privateWorld,
      currentBatch:[{id:"one",world,partId,sender:{id,name:"B"},timestamp:1,content:"hi"}]});
  }
  expect(prompt()).toContain("种下种子");
  for(const other of [prompt("qqbot","group"),prompt("web"),prompt("hd0","hd0:room"),prompt("webui","other"),prompt("webui","webui:chat","other")])
    expect(other).not.toContain("种下种子");
});

it("keeps identical WebUI and Room words distinct from input through commit", async () => {
  const root=mkdtempSync(join(tmpdir(),"ema-origins-")), dir=join(root,"demo");
  try {
    mkdirSync(dir);
    writeFileSync(join(dir,"persona.toml"),'[persona]\nid="demo"\n');
    const prompts:string[]=[], actions=new ActorActions();
    const host={
      createSession:async()=>({sessionId:"offline"}),
      async run(sessionId:string, batch:{text:string}[]) {
        prompts.push(batch[0]!.text);
        await actions.invoke({userId:"test",isAdmin:false,projectId:"default_project",agentId:"demo",sessionId},"room.nod");
        return {sessionId,queued:false};
      },
      sessionResult:async()=>({status:"completed" as const,text:"好。",error:null}),
    };
    const actors={actions,port:()=>undefined,ownsClock:()=>true,space:()=>root,status:()=>({state:"online" as const})};
    const runtime={actors};
    const room=roomView({v:2,seat:"sofa",fish:"desk",activity:"read",phase:"solo",actions:["nod"]})!;
    const send=(scene?:typeof room,fromRoom=false)=>sendPersonaChatMessage("demo","点点头",host,root,{runtime,room:scene,fromRoom});
    const web=await send();
    const {chat,motion}=await send(room);
    expect(web.motion).toBeUndefined();
    expect(motion).toEqual({skill:"nod"});
    expect(chat.actorSession?.id).toBe(web.chat.actorSession?.id);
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
    const withoutScene=await send(undefined,true);
    expect(withoutScene.reply.channel).toBe("hd0:room");
    expect(withoutScene.motion).toBeUndefined();
  } finally {rmSync(root,{recursive:true,force:true});}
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
  mkdirSync(dir,{recursive:true});
  mkdirSync(space,{mode:0o700,recursive:true});
  writeFileSync(grant,JSON.stringify({v:1,key,source:actorDigest(state),actor:"offline",
      space:"studio:chat",project:"default_project"}),{mode:0o600});
  writeFileSync(join(dir,"persona.toml"),'[persona]\nname="offline"\n');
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
    const actions=new ActorActions();
    const actors={actions,port:()=>undefined,ownsClock:()=>false,space:()=>undefined,status:()=>({state:"unmanaged" as const})};
    let response="可以说泡茶，但先不做。";
    const host={
      createSession:async()=>({sessionId:"offline"}),
      run:async (sessionId:string,m:{text:string}[])=>{
        prompts.push(m[0]!.text);
        if (prompts.length===3) {
          const who={userId:"test",isAdmin:false,projectId:"default_project",agentId:"offline",sessionId};
          expect(await actions.invoke(who,"brew")).toMatchObject({stage:"started"});
          await actions.invoke(who,"cue.joy.soft");
        }
      },
      sessionResult:async()=>({status:"completed",text:response}),
    } as unknown as NonNullable<Parameters<typeof sendPersonaChatMessage>[2]>;
    const send=()=>sendPersonaChatMessage("offline","我想听听你在做什么",host,personas,{runtime:{actors}});
    expect((await send()).reply.worldReceipt).toBeUndefined();
    expect(prompts[0]).toContain("brew=泡茶");
    expect(prompts[0]).not.toContain("Never copy this.");
    expect(snapshot().dwelling.current).toBeNull();
    response='<Action intent="brew">不执行。</Action>';
    expect((await send()).reply.worldReceipt).toBeUndefined();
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
