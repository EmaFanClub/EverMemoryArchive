import {test} from "node:test";
import assert from "node:assert/strict";
import {residentNode, residentIdentity, resolveIdentity} from "../server/identity.mjs";
import {residentCommand} from "../server/resident.mjs";
import {EventEmitter} from "node:events";
import {runInNewContext} from "node:vm";
import {stopWords} from "../scene/affection-policy.mjs";
import {decodePartner} from "../rig/partner.ts";
import {spawnSync} from "node:child_process";
test("only trusted launcher can choose a pinned identity",()=>{
  for (const x of ["", "unknown", "__proto__", "../aoi_rei", "aoi_rei;echo", {}])assert.throws(()=>resolveIdentity(x));
  assert.equal(resolveIdentity().id,"sakana-kawaii");
  assert.equal(resolveIdentity("aoi_rei").service,"ema-aoi-rei-life");
  assert.equal(stopWords("怜，停一下"),true);
  assert.equal(stopWords("苍星怜，停"),true);
  assert.equal(stopWords("鱼鱼，停"),true);
});
test("a pinned actor selects both the browser label and home feed",()=>{
  const v=spawnSync(process.execPath,["--input-type=module","-e",[
    'import assert from "node:assert/strict";',
    'import {residentIdentity as who} from "./server/identity.mjs";',
    'import {residentCommand} from "./server/resident.mjs";',
    'import {compile} from "./server/build.mjs";',
    'const cmd=residentCommand("localhost").at(-1);',
    'assert(cmd.includes("EMA_EXPECTED_SERVICE=ema-aoi-rei-life ")&&!cmd.includes("sakana"));',
    'assert.equal(who.id,"aoi_rei");',
    'const {data}=await compile(); const boot=data.get("boot.mjs").toString();',
    'assert(boot.includes("苍星怜")&&!boot.includes("跟鱼鱼说话"));',
  ].join("\n")],{cwd:new URL("../",import.meta.url),env:{...process.env,EMA_ROOM_ACTOR:"aoi_rei"},encoding:"utf8"});
  assert.equal(v.status,0,v.stderr);
});
test("the paired writer must answer book-v1 without receiving an operation",()=>{
  const [,probe]=residentNode(true).match(/node --no-warnings -e '([^']+)' &&/);
  const service=residentIdentity.service;
  const home="/fixture/.local/share/"+service+"/state", path=home+"/books.sock";
  function check(parts,overrides={}) {
    const peer=new EventEmitter(); // deliberately has no write()
    const fs={realpathSync:p=>p,lstatSync:p=>p===home?{uid:5,mode:0o700,isDirectory:()=>true}:
      {uid:5,mode:0o600,isSocket:()=>p===path,...overrides}};
    const net={createConnection:p=>{assert.equal(p,path);return peer}};
    const process={argv:["node"],env:{HOME:"/fixture",EMA_EXPECTED_SERVICE:service},getuid:()=>5,exit:code=>{throw code}};
    let expire;
    try {
      runInNewContext(probe,{process,require:id=>({"node:fs":fs,"node:net":net})[id],
        setTimeout:fn=>{expire=fn}});
      if(!parts) peer.emit("error",Error("refused"));
      else for(const part of parts)peer.emit("data",Buffer.from(part));
      expire();
    }catch(code){if(code===0||code===1)return code;throw code}
  }
  assert.equal(check(["book-","v1\n"]),0);
  for (const parts of [null,[],["book-v1"],["book-v2\n"],["book-v1\nextra"]])assert.equal(check(parts),1);
  for (const stat of [{uid:6},{mode:0o666},{isSocket:()=>false}])assert.equal(check(["book-v1\n"],stat),1);
});
test("SSH binds the selected installation, subscribes after book-v1 and never reuses a switched home",()=>{
  const {service,id}=residentIdentity;
  const home="/fixture/.local/share/"+service+"/state";
  for(const monitor of [false,true]){
    const command=residentCommand("fixture",{monitor}).at(-1);
    const [,code,args]=command.match(/node --no-warnings -e '([^']+)' (.+)$/);
    const writes=[],frames=[];
    const peer=new EventEmitter();
    peer.write=line=>writes.push(JSON.parse(line));
    let current=home,marker=id;
    const fs={realpathSync:()=>current,lstatSync:p=>p===home?{uid:5,mode:0o700,isDirectory:()=>true}:
      p===home+"/books.sock"?{uid:5,mode:0o600,isSocket:()=>true}:{isFile:()=>true,nlink:1,size:50},
      readFileSync:p=>p.endsWith("/installed-resident")?marker:JSON.stringify({[id]:{root:"fixtures/"+id,service}})};
    const net={createConnection:p=>{assert.equal(p,home+"/books.sock");return peer}};
    const process={argv:["node",...args.split(" ")],env:{HOME:"/fixture",EMA_EXPECTED_SERVICE:service},
      getuid:()=>5,exit:code=>{throw Error("exit "+code)},stdout:{write:b=>{frames.push(b);return true}}};
    const start=()=>runInNewContext(code,{process,require:key=>({"node:fs":fs,"node:net":net})[key],
      setTimeout:()=>0,clearTimeout(){}});
    marker="other";
    assert.throws(start,/exit 1/);
    marker=id;
    start();
    peer.emit("data","book-");
    assert.deepEqual(writes,[]);
    peer.emit("data","v1\n");
    assert.deepEqual(writes,[{op:"watch",monitor}]);
    peer.emit("data","{}\n");
    current="/fixture/alternate";
    assert.throws(()=>peer.emit("data","{}\n"),/exit 1/);
    assert.deepEqual(frames,["{}\n"]);
  }
});
test("model pack from a different identity is refused before allocation",()=>{
  const a=Buffer.from(JSON.stringify({actor:"wrong",format:"ema.partner.v1",bones:[],meshes:[]}));
  const b=Buffer.alloc(4+a.length);b.writeUInt32LE(a.length);a.copy(b,4);
  assert.throws(()=>decodePartner(b.buffer,"aoi_rei"),/binding/);
});
