import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, realpathSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { Hono } from "hono";
import { spawnSync } from "node:child_process";
import { buildHost } from "../tools/build-host.mjs";
import { encode } from "../runtime/contracts/assets.mjs";

// Exercise the same routes as the plugin, including a real subprocess. The
// synthetic host has no renderer, account, SSH command or resident access.
async function load(path) {
  const compiled = await build({
    entryPoints: [fileURLToPath(new URL(path, import.meta.url))],
    write: false, platform: "node", target: "node24", format: "esm", bundle: true,
  });
  return import("data:text/javascript;base64," + Buffer.from(compiled.outputFiles[0].contents).toString("base64"));
}
const { EmaRoomPlugin } = await load("../src/index.ts");
const { launchPlan } = await load("../src/launcher.ts");
const { RoomProcess } = await load("../../../packages/ema/src/world/children.ts");
const fixture = String.raw`
import { createServer } from 'node:http';
import { readFileSync, appendFileSync } from 'node:fs';
import { createHmac, randomBytes } from 'node:crypto';
const endpoint=process.env.EMA_ROOM_VISIT_FILE;
const pair=JSON.parse(readFileSync(endpoint+'.workbench'));
const {port}=JSON.parse(readFileSync(endpoint));
const args=process.argv.slice(2);
appendFileSync(endpoint+'.starts','1');
if (process.env.EMA_ROOM_ACTOR!==pair.actor || process.env.PATH ||
    process.env.ProgramData!==process.env.LOCALAPPDATA ||
    process.env.EMA_ROOM_ASSETS || process.env.NODE_OPTIONS ||
    process.env.ELECTRON_RUN_AS_NODE!=='1' || !process.send ||
    JSON.stringify(args)!==JSON.stringify(['--host','sample-host','--together','--studio-chat'])) process.exit(21);
const sign=s=>createHmac('sha256',pair.proof).update(s).digest('hex');
const server=createServer((req,res)=>{
 const msg=req.headers['x-ema-visit'];
 if(!process.connected){res.writeHead(503).end();return;}
 if(req.url!=='/workbench'||req.headers['x-ema-proof']!==sign('open|'+msg)){
   res.writeHead(403).end();return;
 }
 const id=randomBytes(24).toString('hex');
 res.end(JSON.stringify({id,signature:sign('frame|'+msg+'|'+id)}));
});
server.listen(port,'127.0.0.1',()=>process.send({type:'ema-room-ready',port}));
process.once("disconnect",()=>{server.close();server.closeAllConnections();appendFileSync(endpoint+'.stops','1');});
setTimeout(()=>server.close(),12000).unref();
`;
const hash=b=>createHash("sha256").update(b).digest("hex");
const origin="http://localhost:55000";
const headers={"x-ema-project":"sample","sec-fetch-site":"same-origin",origin,"x-ema-room":"1","content-length":"0"};

async function room(t,actor,auth) {
  const dir=mkdtempSync(join(realpathSync(tmpdir()),"ema-cold-"));
  const env={...process.env};
  const home=join(dir,"EMA","HD0-Visit","slot");
  const endpoint=join(home,"room.json");
  const entry=join(home,"room-code","example","plugins","ema-world-room","runtime","start.mjs");
  const trap=createServer(()=>assert.fail("no request to a room outside UseEma"));
  trap.listen(0,"127.0.0.1");
  await once(trap,"listening");
  const port=trap.address().port;
  const descriptor={v:1,project:"sample",actor:"example",visit:"slot"};
  const pair={v:1,actor:descriptor.actor,project:descriptor.project,label:"Example",proof:randomBytes(32).toString("hex"),
    launcher:{runtime:"penguin-v1",path:entry,hash:hash(fixture),host:"sample-host"}};
  const save=()=>writeFileSync(endpoint+".workbench", JSON.stringify(pair));
  const starts=()=>existsSync(endpoint+".starts")?readFileSync(endpoint+".starts","utf8").length:0;
  const plugin=new EmaRoomPlugin(), owner=new RoomProcess({residence:"hd0",bindRoom:(_child,reality,bound)=>{
    assert.equal(reality,undefined);
    assert.ok(actor && actor===bound);
  }},id=>id===descriptor.actor?actor:undefined);
  if(auth){
    plugin.machines=auth.machines;
    plugin.access=auth.access;
  }
  plugin.setup();
  const release=plugin.host(owner.start);
  const app=auth ? new Hono().use(async(c,next)=>{
    c.set("user",auth.user); c.set("sessionVia",auth.via);
    await next();
  }).route("/",plugin.routes) : plugin.routes;
  const call=(action="open",extra={})=>app.request(origin+"/"+action,{method:"POST",headers:{...headers,...extra}});
  t.after(async()=>{
    if(trap.listening) await new Promise(r=>trap.close(r));
    release();
    await owner.dispose();
    for(const key of Object.keys(process.env)) if(!(key in env)) delete process.env[key];
    Object.assign(process.env,env);
    assert.equal(dirname(realpathSync(dir)),realpathSync(tmpdir()));
    assert.equal(realpathSync(dir),dir);
    // Windows releases a child's working directory asynchronously on exit.
    await rm(dir,{recursive:true,maxRetries:10,retryDelay:65});
  });
  mkdirSync(dirname(entry),{recursive:true});
  mkdirSync(join(dir,"EMA","Rooms"));
  writeFileSync(join(dir,"EMA","Rooms","device.json"),JSON.stringify(descriptor));
  writeFileSync(entry,fixture);
  writeFileSync(endpoint,JSON.stringify({port,key:randomBytes(21).toString("hex")}));
  save();
  process.env.LOCALAPPDATA=dir;
  // Win32 OpenSSH exits 255 before resolving a host without ProgramData.
  process.env.ProgramData=dir;
  process.env.PATH="";
  process.env.EMA_ROOM_ASSETS="not-authorized";
  process.env.NODE_OPTIONS="--no-warnings";
  return {call,pair,save,starts,entry,port,endpoint,owner,release,offline:()=>new Promise(r=>trap.close(r))};
}

function previousPair(h,...layout) {
  const entry=join(dirname(h.endpoint),"room-code","previous",...layout,"start.mjs");
  mkdirSync(dirname(entry),{recursive:true});
  writeFileSync(entry,fixture);
  h.pair.launcher.path=entry;
  h.save();
  return entry;
}

test("a Studio visit rechecks project access, actor and the exact managed machine before opening",async t=>{
  let member=true, checks=0;
  const peer={machineId:"remote",alias:"sample-host",api:{}};
  const auth={
    user:{userId:"owner",isAdmin:true},via:"desktop",
    access:{find:(user,project)=>member && user==="owner" && project==="sample"?{role:"owner"}:null},
    machines:{list:project=>project==="sample"?[{...peer,local:false,installed:{version:"1",at:""}}]:[],projectApis:async project=>{
      checks++;
      assert.equal(project,"sample");
      return [peer,{machineId:"same_actor",alias:"other-host",api:{}}];
    }},
  };
  const h=await room(t,undefined,auth);
  await h.offline();
  const source=()=>h.call("status",{"x-ema-room":"2"});
  const target={"x-ema-room":"2","x-ema-actor":"example","x-ema-machine":"remote"};
  const reject=async (headers,stage)=>{
    const result=await h.call("open",headers);
    assert.equal(result.ok,false);
    const data=await result.json();
    assert.equal(data.stage,stage);
    assert.doesNotMatch(JSON.stringify(data),/sample-host|other-host|\.workbench/);
    assert.equal(h.starts(),0);
  };
  auth.user.isAdmin=false;
  await reject(target,"access");
  auth.user.isAdmin=true;auth.via="remote";
  await reject(target,"access");
  auth.via="desktop";member=false;
  await reject(target,"access");
  assert.equal((await source()).status,403);
  member=true;
  assert.deepEqual(await (await source()).json(),{machineId:"remote"});
  await reject({...target,"x-ema-actor":"other"},"pairing");
  await reject({"x-ema-room":"2","x-ema-actor":"example"},"pairing");
  assert.equal(checks,0);
  await reject({...target,"x-ema-machine":"same_actor"},"pairing");
  peer.api=null;
  await reject(target,"machine");
  peer.api={};
  assert.equal((await h.call("status",target)).status,200);
  assert.equal(h.starts(),0);
  peer.alias="other-host";
  assert.deepEqual(await (await source()).json(),{machineId:null});
  await reject(target,"pairing");
  peer.alias="sample-host";
  assert.equal((await h.call("open",target)).status,200);
  assert.equal(h.starts(),1);
  h.release();
  for (const action of ["status","open"]) {
    const unavailable=await h.call(action,target);
    assert.equal(unavailable.status,503);
    assert.equal((await unavailable.json()).stage,"service");
  }
  assert.equal((await h.call("status")).status,200);
  assert.equal((await (await h.call()).json()).stage,"startup");
  assert.equal(h.starts(),1);
});

test("Penguin opens a previously paired cold room without a system runtime, exactly once",async t=>{
  const home=await room(t);
  previousPair(home,"scripts","expression","room");
  await assert.rejects(launchPlan(home.pair.launcher,home.endpoint,home.pair.actor),/room host/);
  await home.offline();
  const status=await home.call("status");
  assert.equal(status.status,200);
  assert.equal((await status.json()).host,"embedded");
  assert.equal((await home.call("open",{"x-ema-project":"other"})).status,200);
  assert.equal((await home.call("open",{origin:"https://example.org"})).status,403);
  assert.equal(home.starts(),0);
  const opens=await Promise.all([home.call(),home.call(),home.call()]);
  opens.push(await home.call());
  const urls=new Set();
  for (const response of opens){
    assert.equal(response.status,200);
    const body=await response.json();
    assert.equal(body.paired,true);
    assert.equal(new URL(body.url).port,String(home.port));
    assert.match(new URL(body.url).pathname,/^\/[a-f0-9]{48}\/$/);
    urls.add(body.url);
  }
  assert.equal(urls.size,4);
  assert.equal(home.starts(),1);
  assert.equal(existsSync(home.endpoint+".stops"),false);
  home.release();
  await home.owner.dispose();
  assert.equal(readFileSync(home.endpoint+".stops","utf8"),"1");
  assert.equal((await home.call()).status,503);
  assert.equal(home.starts(),1);
});

test("only an explicit local pair selects the bound actor, with no SSH fallback",async t=>{
  const home=await room(t);
  const {launcher,actor}=home.pair;
  const plan=await launchPlan({...launcher,host:"@actor"},home.endpoint,actor);
  assert.equal(plan.residence,"hd0");
  assert.deepEqual(plan.args.slice(1,3),["--host","@actor"]);
  assert.equal(plan.env.EMA_ROOM_LOCAL,"1");
  assert.equal(plan.env.EMA_ROOM_ACTOR,actor);
  assert.equal((await launchPlan(launcher,home.endpoint,actor)).env.EMA_ROOM_LOCAL,undefined);
  await assert.rejects(home.owner.start(plan,home.port),/offline/);
  assert.equal(home.starts(),0);
});

test("an answering stranger, a stale grant or tampered host never triggers a launcher",async t=>{
  const h=await room(t);
  assert.deepEqual(await (await h.call()).json(),{error:"home",stage:"startup"});
  await h.offline();
  const valid=h.pair.launcher;
  const wrong=join(dirname(h.entry),"..","other","start.mjs");
  mkdirSync(dirname(wrong));
  writeFileSync(wrong,fixture);
  for(const launcher of [undefined,{...valid,runtime:"other"},{...valid,host:"--bad"},{...valid,args:["--open"]},
                         {...valid,path:wrong},{...valid,hash:"0".repeat(64)},{...valid,features:["invented"]},
                         {...valid,residence:"loft"},
                         {...valid,features:["world-attention"]},{...valid,features:["share-life"]},
                         {...valid,features:["notice-visit","world-actions","world-attention","share-sky"]}]){
    h.pair.launcher=launcher;
    h.save();
    const response=await h.call();
    assert.equal(response.status,503);
    const stage=launcher?.runtime!=="penguin-v1"?"upgrade":"installation";
    assert.deepEqual(await response.json(),{error:"home",stage});
    assert.equal(h.starts(),0);
  }
  h.pair.launcher=valid;
  h.save();
  writeFileSync(h.entry,fixture+"\n// changed");
  const failure=await h.call();
  assert.equal(failure.status,503);
  assert.deepEqual(await failure.json(),{error:"home",stage:"installation"});
  assert.equal(h.starts(),0);
});

test("a child cannot acknowledge another port or poison the next open",async t=>{
  const h=await room(t);
  await h.offline();
  const wrong=fixture.replace("type:'ema-room-ready',port}","type:'ema-room-ready',port:1}");
  writeFileSync(h.entry,wrong);
  h.pair.launcher.hash=hash(wrong);
  h.save();
  assert.equal((await h.call()).status,503);
  assert.equal(h.starts(),1);
  writeFileSync(h.entry,fixture);
  h.pair.launcher.hash=hash(fixture);
  h.save();
  assert.equal((await h.call()).status,200);
  assert.equal(h.starts(),2);
});

test("a replacement @actor launcher opens the paired room without a remote shelf or SSH",async t=>{
  const h=await room(t,{},{
    user:{userId:"owner",isAdmin:true},via:"desktop",
    access:{find:()=>({role:"owner"})},
    machines:{projectApis:()=>assert.fail("a local actor must not look up a remote machine")},
  });
  const folder=dirname(h.endpoint);
  const entry=await buildHost(join(folder,"room-code","replacement"));
  const installed=join(folder,"installed");
  mkdirSync(installed);
  const data=(obj,padding=0)=>{
    const buf=Buffer.from(JSON.stringify(obj));
    const bin=Buffer.alloc(4+4*Math.ceil(buf.length/4)+padding);
    bin.writeUInt32LE(buf.length);
    buf.copy(bin,4);
    return bin;
  };
  const scene=data({models:60,objects:[{name:"floor",fixture:"floor",start:0,count:24}]},96);
  const model=data({format:"ema.partner.v1",actor:"example",meshes:[1],joints:{Hips:1,Head:2,HandL:3,HandR:4}});
  const world=await encode("room","hd0-v1","test",new Map([["room.bin",scene]]));
  const avatar=await encode("avatar","ema.partner.v1","example",new Map([["model.bin",model]]));
  for (const [key,file,blob] of [["world","world.ema-room",world],["avatar","resident.ema-avatar",avatar]]){
    const bytes=new Uint8Array(await blob.arrayBuffer());
    writeFileSync(join(installed,file),bytes);
    h.pair[key]=hash(bytes);
  }
  const assets=join(folder,"sample-assets");
  mkdirSync(assets);
  Object.assign(h.pair.launcher,{host:"@actor",assets,features:["notice-visit","world-actions","world-attention","share-life"]});
  const previous=previousPair(h,"packages","ema-world-room","runtime");
  const pair=() => JSON.parse(readFileSync(h.endpoint+".workbench"));
  const update=(launcher,...args)=>spawnSync(process.execPath,[
    fileURLToPath(new URL("../tools/pair.mjs",import.meta.url)),
    "--project","sample","--actor","example","--update-launcher","--launcher",launcher,...args,
  ],{encoding:"utf8",timeout:15000,windowsHide:true});
  assert.equal(update(previous).status,1);
  assert.equal(update(entry,"--host","other-host").status,1);
  assert.equal(update(entry,"--features","affection").status,1);
  assert.deepEqual(pair(),h.pair);
  const updated=update(entry);
  assert.equal(updated.status,0,updated.stderr);
  const after=pair();
  assert.deepEqual(after,{...h.pair,launcher:{...h.pair.launcher,path:entry,hash:hash(readFileSync(entry))}});
  assert.equal(existsSync(h.endpoint+".library"),false);
  await h.offline();
  const local={"x-ema-room":"2","x-ema-actor":"example"};
  assert.equal((await h.call("open",{...local,"x-ema-machine":"remote"})).status,409);
  const opened=await h.call("open",local);
  assert.equal(opened.status,200);
  assert.equal(new URL((await opened.json()).url).port,String(h.port));
  await h.owner.dispose();
  assert.equal(update(h.entry,"--visit","slot","--host","@actor").status,0);
  const restored={...h.pair,launcher:{...h.pair.launcher,path:h.entry}};
  assert.deepEqual(pair(),restored);
  writeFileSync(join(installed,"world.ema-room"),"changed");
  assert.equal(update(entry).status,1);
  assert.deepEqual(pair(),restored);
  assert.equal(h.starts(),0);
});
