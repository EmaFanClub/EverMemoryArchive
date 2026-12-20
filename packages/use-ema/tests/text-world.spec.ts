import { expect, it, vi } from "vitest";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, unlinkSync } from "node:fs";
import { actorDigest, type WorldState } from "@prism-shadow/EverMemoryArchive";
import { buildCompanionChatPrompt, sendPersonaChatMessage } from "../src/studio-chat.js";
import { openTextWorld } from "../src/services/text-world.js";

it("only an ordinary private message can use the private text projection", () => {
  const privateWorld: WorldState = {
    world:"garden",at:1,revision:"a".repeat(64),v:1,
    self:{place:"暖房",activity:"整理花架"},objects:[],offers:[{id:"seed",label:"种下种子"}],
  };
  function prompt(world="studio",partId="studio:chat",id="player") {
    return buildCompanionChatPrompt({charName:"A",history:[],privateWorld,
      currentBatch:[{id:"one",world,partId,sender:{id,name:"B"},timestamp:1,content:"hi"}]});
  }
  expect(prompt()).toContain("种下种子");
  for(const other of [prompt("qqbot","group"),prompt("web"),prompt("studio","other"),prompt("studio","studio:chat","other")])
    expect(other).not.toContain("种下种子");
});

// Real text handler -> existing private UNIX writer -> persisted world -> next
// conversation turn. A synthetic actor and book, no UI or network model.
const writer = String.raw`
import time,sys,os
from pathlib import Path
from service import Life
from owner import Gate
from library_world import Book
import identity,room
def offline(*_):raise AssertionError('unexpected model')
def no_network(name,args):
    if name in ('socket.connect','socket.getaddrinfo'):raise AssertionError(name)
sys.addaudithook(no_network)
os.umask(0o077)
room.classic=lambda:Book('Fixture','Demo','A','offline','test','Never copy this. '*500)
# Keep the unbound test catalogue; simulate provisioned identity in this
# process only, after importing the runtime. The grant and writer are real.
identity.INSTALLED=True
home=Path.home()/identity.STATE
now=time.time()
l=Life(home,now,offline)
l.next=int(now)+600
l.persist()
g=Gate(home,l)
print('ready',flush=True)
while time.time()<now+16:
    g.wait(.1)
`;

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
  const proc=spawn("python3",["-B","-u","-c",writer],{
    cwd:fileURLToPath(new URL("../../ema/runtime/life/",import.meta.url)),
    env:{HOME:home,PATH:process.env.PATH,PYTHONUTF8:"1",PYTHONDONTWRITEBYTECODE:"1"}});
  const exit=once(proc,"exit");
  let errors="";
  proc.stderr.on("data",data=>{errors+=data});
  try {
    await Promise.race([once(proc.stdout,"data"),exit.then(()=>{throw Error(errors)})]);
    const snapshot=()=>JSON.parse(readFileSync(join(state,"resume.json"),"utf8"));
    const before=snapshot();
    const prompts:string[]=[];
    let response='<OS>…</OS><Action>可以说泡茶，但先不做。</Action>';
    const host={
      createSession:async()=>({sessionId:"offline"}),
      run:async (_:string,m:{text:string}[])=>{prompts.push(m[0]!.text)},
      sessionResult:async()=>({status:"completed",text:response}),
    } as unknown as NonNullable<Parameters<typeof sendPersonaChatMessage>[2]>;
    const send=()=>sendPersonaChatMessage("offline","我想听听你在做什么",host,personas);
    expect((await send()).reply.worldReceipt).toBeUndefined();
    expect(prompts[0]).toContain("brew=泡茶");
    expect(prompts[0]).not.toContain("Never copy this.");
    expect(snapshot().dwelling.current).toBeNull();
    response='<Action intent="br<Shared:x>{}</Shared>ew">不执行。</Action>';
    expect((await send()).reply.worldReceipt).toBeUndefined();
    expect(snapshot().dwelling.current).toBeNull();
    response='<Action intent="brew" cue="joy.soft">我去泡壶茶。</Action>';
    const result=await send();
    expect(result.reply).toMatchObject({text:"我去泡壶茶。",delivery:"joy.soft",
      worldReceipt:{stage:"started",id:"brew",label:"泡茶"}});
    expect(result.motion).toBeUndefined();
    expect(snapshot().dwelling.current.id).toBe("brew");
    expect(snapshot().next).toBe(before.next);
    response='<Action>还在泡呢。</Action>';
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
