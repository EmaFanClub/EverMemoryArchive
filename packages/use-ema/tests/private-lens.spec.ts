import { expect, it, vi } from "vitest";
import fs from "node:fs";
import net from "node:net";
import { randomBytes } from "node:crypto";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { actorDigest } from "@prism-shadow/EverMemoryArchive";
import { assemble } from "../../ema/runtime/build-life.mjs";
import { CNY, Energy, HOLD } from "../../ema/runtime/life/energy.mjs";
import { privateLens } from "../src/services/private-lens.js";
import { finishWithSight } from "../src/services/turn-sight.js";

it("an attached meter cannot bootstrap a missing or empty allowance",()=>{
  const home=fs.mkdtempSync(join(tmpdir(),"ema-sight-empty-"));
  const file=join(home,"energy.sqlite");
  try {
    expect(()=>new Energy(home,{existing:true})).toThrow();
    expect(fs.existsSync(file)).toBe(false);
    fs.writeFileSync(file,"");
    expect(()=>new Energy(home,{existing:true})).toThrow();
    expect(fs.statSync(file).size).toBe(0);
  } finally { fs.rmSync(home,{recursive:true,force:true}); }
});

// The sender is normally a POSIX process. On Windows provide just the POSIX
// metadata of this fixture and map its socket to a real local named pipe.
function windowsPipe(home:string,channel:string,pipe:string) {
  const stat=fs.lstatSync,connect=net.createConnection,uid=stat(home).uid;
  Object.defineProperty(process,"getuid",{value:()=>uid,configurable:true});
  vi.spyOn(fs,"lstatSync").mockImplementation(((file:string,...args:[])=>{
    if(file===channel)return {uid,mode:0o700,isDirectory:()=>true};
    if(file===join(channel,"frame"))return {uid,isSocket:()=>true};
    const info=stat(file,...args);
    if(info&&typeof file==="string"&&file.startsWith(home))info.mode&=~0o077;
    return info;
  }) as typeof fs.lstatSync);
  vi.spyOn(net,"createConnection").mockImplementation(((file:string)=>{
    if(file!==join(channel,"frame"))throw Error("unexpected destination");
    return connect(pipe);
  }) as typeof net.createConnection);
  syncBuiltinESMExports();
}

it("the installed standalone lens proves the live grant and accounts once in the resident's meter",async()=>{
  const home=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),"ema-sight-")));
  const actorId="fixture",service="ema-fixture-life",project="default_project";
  const root=join(home,".local/share",service),state=join(root,"state");
  const directory=join(home,".penguin/data/projects",project,"agents/system_agent/app/data/ema/fixtures",actorId);
  const key=actorDigest(directory),space=join(home,".local/share/ema/actor-spaces",key);
  const lib=join(home,".penguin/lib/node_modules/@prismshadow/penguin-core/dist");
  const nonce=randomBytes(16).toString("hex"),channel="/tmp/ema-turn-"+nonce;
  const win=process.platform==="win32";
  const pipe=win?"\\\\.\\pipe\\ema-turn-"+nonce:join(channel,"frame");
  const now=1797696200,aim={action:"observe"};
  const opts={channel:{service,nonce},directory,actorId,turn:"test",project,
    actor:{identity:"fixture",context:"only this reply"},question:"hello",actions:[],context:{}};
  const jpeg="data:image/jpeg;base64,"+Buffer.concat([
    Buffer.from("ffd8ffc00011080240038003","hex"),Buffer.alloc(97560),Buffer.from("ffd9","hex"),
  ]).toString("base64");
  let image=jpeg,marks:unknown[]=[],shots=0;
  const server=net.createServer(peer=>{
    let text="";
    peer.on("data",part=>{
      text+=part;
      if(!text.endsWith("\n"))return;
      const request=JSON.parse(text);
      if(request.actor!==actorId||request.turn!==opts.turn||request.choice.action!==aim.action)return peer.destroy();
      shots++;
      peer.end(JSON.stringify({image,marks}));
    });
  });
  let energy:Energy|undefined;
  try {
    for(const folder of [state,directory,space,lib])fs.mkdirSync(folder,{recursive:true,mode:0o700});
    const imageRoot=await assemble(join(root,"current"),join(import.meta.dirname,"../life"));
    const life=join(imageRoot,"life"),eyes=join(life,"eye-actor");
    expect(fs.readFileSync(join(life,"lens.mjs"),"utf8")).not.toContain("import.meta.main");
    const {screen}=await import(pathToFileURL(join(life,"screen.mjs")).href);
    const request=vi.fn();
    expect(await screen({request},{id:actorId,via:"phone",begin:now*1000})).toEqual({ok:false});
    expect(request).not.toHaveBeenCalled();
    const grant=join(space,"grant.json");
    const setGrant=(source:string)=>fs.writeFileSync(grant,JSON.stringify({v:1,actor:actorId,key,project,space:"studio:chat",source}),{mode:0o600});
    setGrant(actorDigest(state));
    fs.writeFileSync(join(life,"installed-resident"),actorId);
    fs.writeFileSync(join(life,"identities.json"),JSON.stringify({[actorId]:{root:"fixtures/"+actorId,service}}));
    // No installed SDK or model. Observe only invocation count and shape.
    const model=join(lib,"index.js"),config=join(home,".penguin/data/test.toml");
    fs.writeFileSync(join(lib,"package.json"),'{"type":"module"}');
    fs.writeFileSync(model,[
      'export const calls=[],controls={};',
      'export const projectConfigPath=root=>root+"/test.toml", mapThinkingLevel=x=>x, usageToTokenCounts=x=>x;',
      'export const projectConfigFromTable=(_,config)=>({...config,models:[{provider:"custom",model_id:"gpt-6.3-astra",',
      'pricing:{unit:"usd_per_mtok",cache_read:.04/7,cache_write:.8/7,output:config.mode==="price"?0:4/7}}]});',
      'export async function* streamProjectModel({config:{mode},messages},finish){',
      '  calls.push(messages[0].content_items.map(x=>x.type));',
      '  if(mode==="lost") return;',
      '  finish({status:"completed",usage:{cache_write:11,cache_read:7,output:mode==="bad-usage"?-1:3}});',
      '  if(mode==="interrupted")throw Error("partial");',
      '  if(mode==="revoked")controls.revoke();',
      '  yield {event_type:"message",content_items:[{type:"text.done",text:"<Action>seen</Action>"}]};',
      '  yield {event_type:"stop",finish_reason:"stop"};',
      '}',
    ].join("\n"));
    const {calls,controls}=await import(pathToFileURL(model).href);
    controls.revoke=()=>fs.unlinkSync(eyes);
    const mode=(name:string)=>fs.writeFileSync(config,'mode="'+name+'"');
    vi.stubEnv("HOME",home);vi.stubEnv("USERPROFILE",home);vi.stubEnv("PATH","");
    vi.spyOn(Date,"now").mockReturnValue(now*1000);
    if(win)windowsPipe(home,channel,pipe);
    else fs.mkdirSync(channel,{mode:0o700});
    await new Promise<void>((ok,fail)=>server.once("error",fail).listen(pipe,ok));
    expect(await privateLens(opts)).toBeUndefined();
    fs.writeFileSync(eyes,actorId);
    expect(await privateLens(opts)).toBeUndefined();
    expect(fs.existsSync(join(state,"energy.sqlite"))).toBe(false);
    energy=new Energy(state);
    fs.chmodSync(join(state,"energy.sqlite"),0o600);
    expect(await privateLens({...opts,directory:home})).toBeUndefined();
    expect(await privateLens({...opts,actorId:"other"})).toBeUndefined();
    setGrant(actorDigest(home));
    expect(await privateLens(opts)).toBeUndefined();
    setGrant(actorDigest(state));
    const expired=await privateLens(opts);
    expect(expired).toBeDefined();
    fs.unlinkSync(eyes);
    expect(await expired!.inspect(aim)).toBeUndefined();
    expect(shots).toBe(0);
    fs.writeFileSync(eyes,actorId);
    const reply=async(name:string)=>{
      mode(name);
      const lens=await privateLens(opts);
      expect(lens).toBeDefined();
      const result=await finishWithSight('<Action sight="observe">fallback</Action>',lens);
      expect(await lens!.inspect(aim)).toBeUndefined();
      return result;
    };
    image="data:image/jpeg;base64,"+"A".repeat(1200);
    expect((await reply("bad-header")).eyes?.phase).toBe("failed");
    image=jpeg;marks=[{id:"unknown",view:"A",box:[0,0,5,5]}];
    expect((await reply("bad-marks")).eyes?.phase).toBe("failed");
    marks=[];
    expect((await reply("price")).eyes?.phase).toBe("failed");
    expect(calls).toHaveLength(0);
    expect(energy.meter(now).calls).toBe(0);
    expect(await reply("valid")).toMatchObject({raw:"<Action>seen</Action>",eyes:{phase:"used",proof:expect.stringMatching(/^[a-f0-9]{64}$/)}});
    expect(energy.meter(now)).toMatchObject({calls:1,held:0,spent:2108/CNY});
    expect(await reply("interrupted")).toMatchObject({raw:"<Action>fallback</Action>",eyes:{phase:"failed"}});
    expect(energy.meter(now)).toMatchObject({calls:2,held:0,spent:4216/CNY});
    expect(await reply("revoked")).toMatchObject({raw:"<Action>fallback</Action>",eyes:{phase:"failed"}});
    expect(energy.meter(now)).toMatchObject({calls:3,held:0,spent:6324/CNY});
    fs.writeFileSync(eyes,actorId);
    expect((await reply("lost")).eyes?.phase).toBe("failed");
    expect(energy.meter(now)).toMatchObject({calls:4,held:HOLD/CNY,spent:6324/CNY});
    expect((await reply("bad-usage")).eyes?.phase).toBe("failed");
    expect(energy.meter(now)).toMatchObject({calls:5,held:2*HOLD/CNY,spent:6324/CNY});
    energy.db.prepare("UPDATE meals SET cost=? WHERE confirmed=0").run(energy.cap);
    expect((await reply("over-budget")).eyes?.phase).toBe("failed");
    expect(calls).toEqual(Array(5).fill(["text.done","image_url.done"]));
    expect(energy.meter(now).calls).toBe(5);
    expect(shots).toBe(9);
    expect(fs.existsSync(join(state,"writer.sqlite"))).toBe(false);
  } finally {
    energy?.close();
    if(server.listening)await new Promise<void>(ok=>server.close(()=>ok()));
    vi.restoreAllMocks();vi.unstubAllEnvs();
    if(win){Reflect.deleteProperty(process,"getuid");syncBuiltinESMExports();}
    else if(fs.existsSync(channel))fs.rmdirSync(channel);
    fs.rmSync(home,{recursive:true,force:true});
  }
},20000);
