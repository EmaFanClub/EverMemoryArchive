import {test} from "node:test";
import assert from "node:assert/strict";
import {resolveIdentity} from "../server/identity.mjs";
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
    'assert(cmd.includes("ema-aoi-rei-life.service")&&!cmd.includes("sakana"));',
    'assert.equal(who.id,"aoi_rei");',
    'const {data}=await compile(); const boot=data.get("boot.mjs").toString();',
    'assert(boot.includes("苍星怜")&&!boot.includes("跟鱼鱼说话"));',
  ].join("\n")],{cwd:new URL("../",import.meta.url),env:{...process.env,EMA_ROOM_ACTOR:"aoi_rei"},encoding:"utf8"});
  assert.equal(v.status,0,v.stderr);
});
test("model pack from a different identity is refused before allocation",()=>{
  const a=Buffer.from(JSON.stringify({actor:"wrong",format:"ema.partner.v1",bones:[],meshes:[]}));
  const b=Buffer.alloc(4+a.length);b.writeUInt32LE(a.length);a.copy(b,4);
  assert.throws(()=>decodePartner(b.buffer,"aoi_rei"),/binding/);
});
