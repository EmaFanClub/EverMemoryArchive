import {test} from "node:test";
import assert from "node:assert/strict";
import {residentNode, residentIdentity, resolveIdentity} from "../server/identity.mjs";
import {residentCommand} from "../server/resident.mjs";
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
    'assert(cmd.includes("EMA_EXPECTED_SERVICE=ema-aoi-rei-life ")&&cmd.includes("EMA_EXPECTED_ACTOR=aoi_rei ")&&!cmd.includes("sakana"));',
    'assert.equal(who.id,"aoi_rei");',
    'const {data}=await compile(); const boot=data.get("boot.mjs").toString();',
    'assert(boot.includes("苍星怜")&&!boot.includes("跟鱼鱼说话"));',
  ].join("\n")],{cwd:new URL("../",import.meta.url),env:{...process.env,EMA_ROOM_ACTOR:"aoi_rei"},encoding:"utf8"});
  assert.equal(v.status,0,v.stderr);
});
test("viewers and paired pages use the pinned owner with exactly one fixed mode",()=>{
  const command=residentNode();
  assert(command.includes("EMA_EXPECTED_SERVICE="+residentIdentity.service+" "));
  assert(command.includes("EMA_EXPECTED_ACTOR="+residentIdentity.id+" "));
  assert.match(command,/node-v24\.\*\/bin/);
  assert.match(command,/\$HOME\/\.local\/bin:\$HOME\/\.penguin\/data\/bin:\$PATH/);
  assert.doesNotMatch(command,/systemctl|node --no-warnings -e |now\.json/);
  assert.throws(()=>residentCommand("fixture",{monitor:true,encounter:true}));
  for(const [options,mode] of [[{},"--watch"],[{monitor:true},"--watch --monitor"],[{encounter:true},"--encounter"]]){
    const args=residentCommand("fixture",options);
    assert.deepEqual(args.slice(-2),["fixture",command+"owner.mjs "+mode]);
    for(const bad of ["-oProxyCommand=other","some user","host;run","../host",""])
      assert.throws(()=>residentCommand(bad,options));
  }
});
test("model pack from a different identity is refused before allocation",()=>{
  const a=Buffer.from(JSON.stringify({actor:"wrong",format:"ema.partner.v1",bones:[],meshes:[]}));
  const b=Buffer.alloc(4+a.length);b.writeUInt32LE(a.length);a.copy(b,4);
  assert.throws(()=>decodePartner(b.buffer,"aoi_rei"),/binding/);
});
