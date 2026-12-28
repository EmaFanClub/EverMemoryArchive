import test from "node:test";
import assert from "node:assert/strict";
import "../../../../packages/ema/runtime/tests/resolve.mjs";
import {readTrajectory} from "../server/trajectory.mjs";
import {explain} from "../client/trajectory.mjs";
const {Journal,continuity}=await import("../../../../packages/ema/runtime/actor/memory.mjs");
test("room evidence: not a shared activity until the broker confirms the pair actually joined",()=>{
 const events=[["applied","life","read"],["completed","room","invite"],["rejected","room","read_with"],
   ["completed","room","read_with"],["completed","room","listen_with"],["unconfirmed","room","game_with"]]
   .map(([status,source,action],i)=>({status,source,action,at:80+i}));
 const l={habitat:{at:"sofaWindow"},activity:"resting",history:[],memo:null,retrospect:{events}};
 const together=continuity.snapshot(l,100000,[]).events;
 assert.deepEqual(together.map(x=>[x.kind,x.at]),[["together",83000],["together",84000]]);
});
test("trajectory distinguishes offered vs earlier assent; only delivered, bounded structure is visible",()=>{
 const j=Object.create(Journal.prototype);
 const rec={step:"done"};
 j.steps=[{key:22,data:rec}];
 j.context({included:["shared","together"],shared:[
   {ref:3,state:"accepted",period:"during",member:"private",raw:"private",activity:"private"},
   {ref:1,state:"spoof",period:"past"}]});
 assert.deepEqual(rec.shared,[{ref:3,state:"accepted",period:"during"}]);
 const row={...rec,id:22,start:1,end:2,due:60,next:90,status:"ok",trigger:"visit",before:{at:"desk",hand:null,activity:"resting",revision:1,page:null},sense:{at:"desk",hand:null,near:[],changes:[],actions:[],items:0,lines:0,previous:false,page:null,row:null,contact:"arrival"},recall:[],plan:null,after:null,reason:null};
 const wire=readTrajectory({v:1,more:false,rows:[{...row,source:"private",shared:[{...row.shared[0],nickname:"private"}]}]});
 assert.ok(wire);const info=explain(wire.rows[0]);
 assert.match(info.recall.join(),/当时答应/);
 assert.ok(!JSON.stringify([wire,info]).includes("private"));
});
