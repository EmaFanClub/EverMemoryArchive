import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {readTrajectory} from "../server/trajectory.mjs";
import {explain} from "../client/trajectory.mjs";
import {captureOffer} from "../../../../packages/use-ema/life/private-route.mjs";
const life=fileURLToPath(new URL("../../../../packages/ema/runtime/life/",import.meta.url));
const run=src=>JSON.parse(execFileSync(process.platform==="win32"?"python":"python3",["-B","-X","utf8","-c",src],{cwd:life,encoding:"utf8",timeout:20000}));
test("room evidence: not a shared activity until the broker confirms the pair actually joined",()=>{
 const together=run("from types import SimpleNamespace as S\nfrom continuity import snapshot\nimport json\nl=S(habitat={'at':'sofa'},activity='resting',history=[],memo=None,retrospect={'events':[dict(at=80+i,status=s,source=o,action=a) for i,(s,o,a) in enumerate([('applied','life','read'),('completed','room','invite'),('rejected','room','read_with'),('completed','room','read_with'),('completed','room','listen_with'),('unconfirmed','room','game_with')])]})\nprint(json.dumps(snapshot(l,100000,[])['events']))");
 assert.deepEqual(together.map(x=>[x.kind,x.at]),[["together",83000],["together",84000]]);
});
test("confirmed private route only annotates an already accepted World post, never duplicates it",()=>{
 const cfg={world:{qqbot:{app_id:9,observer_groups:[800],observer_user_map:{official:7}}}};
 const captured=[],fake={actorBinding:()=>({persona:"demo"}),sharedWorldTurn(b,p,t){
   assert.deepEqual(p.people,["official","obs:7"]);
   assert.equal(p.account,JSON.stringify(["9","800"]));assert.deepEqual(t.inputs,[]);
   return {commit(mark,ok){if(ok)captured.push(mark);}};
 }};
 const run=ok=>captureOffer(fake,"/tmp","demo",cfg,{channel:"public"},1000,{activity:"read",when:"tonight"})(ok,2000);
 run(false);assert.equal(captured.length,0);
 run(true);assert.deepEqual(captured,[{move:"offer",activity:"read",when:"tonight"}]);
 cfg.world.qqbot.observer_user_map.other=8;
 assert.equal(captureOffer(fake,"/tmp","demo",cfg,{channel:"public"},1000,{activity:"read"}),undefined);
});
test("trajectory distinguishes offered vs earlier assent; only delivered, bounded structure is visible",()=>{
 const rec=run("import json\nfrom trajectory import Journal\nj=object.__new__(Journal);j.data={'step':'done'}\nj.context(dict(included=['shared','together'],shared=[dict(ref=3,state='accepted',period='during',member='private',raw='private',activity='private'),dict(ref=1,state='spoof',period='past')]))\nprint(json.dumps(j.data))");
 assert.deepEqual(rec.shared,[{ref:3,state:"accepted",period:"during"}]);
 const row={...rec,id:22,start:1,end:2,due:60,next:90,status:"ok",trigger:"visit",before:{at:"desk",hand:null,activity:"resting",revision:1,page:null},sense:{at:"desk",hand:null,near:[],changes:[],actions:[],items:0,lines:0,previous:false,page:null,row:null,contact:"arrival"},recall:[],plan:null,after:null,reason:null};
 const wire=readTrajectory({v:1,more:false,rows:[{...row,source:"private",shared:[{...row.shared[0],nickname:"private"}]}]});
 assert.ok(wire);const info=explain(wire.rows[0]);
 assert.match(info.recall.join(),/当时答应/);
 assert.ok(!JSON.stringify([wire,info]).includes("private"));
});
