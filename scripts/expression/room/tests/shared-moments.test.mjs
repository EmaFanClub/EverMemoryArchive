import test from "node:test";
import assert from "node:assert/strict";
import {usage,withRoom} from "../../../../packages/ema/runtime/tests/presence-fixture.mjs";
import {digest} from "../../../../packages/ema/runtime/io.mjs";
import {readTrajectory} from "../server/trajectory.mjs";
import {explain} from "../client/trajectory.mjs";
const {continuity}=await import("../../../../packages/ema/runtime/actor/memory.mjs");
test("room evidence: not a shared activity until the broker confirms the pair actually joined",()=>withRoom(({l})=>{
 const events=[["applied","life","read"],["completed","room","invite"],["rejected","room","read_with"],
   ["completed","room","read_with"],["completed","room","listen_with"],["unconfirmed","room","game_with"]]
   .map(([status,source,action],i)=>({status,source,action,at:80+i}));
 l.binding={persona:"fixture",space:"studio:chat",source:digest(l.home)};
 l.retrospect.events=events;
 const together=continuity.body(l,100).events;
 assert.deepEqual(together.map(x=>[x.kind,x.at]),[["together",83000],["together",84000]]);
},{start:100}));
test("trajectory distinguishes offered vs earlier assent; only delivered, bounded structure is visible",()=>withRoom(async r=>{
 r.l.respond=async()=>({usage,included:["shared","together"],shared:[
   {ref:3,state:"accepted",period:"during",member:"private",raw:"private",activity:"private"},
   {ref:1,state:"spoof",period:"past"}]});
 assert.ok((await r.send(0,"visit",{cue:"arrival"})).ok);
 const [row]=r.rows(0);
 assert.deepEqual(row.shared,[{ref:3,state:"accepted",period:"during"}]);
 const wire=readTrajectory({v:1,more:false,rows:[{...row,source:"private",shared:[{...row.shared[0],nickname:"private"}]}]});
 assert.ok(wire);const info=explain(wire.rows[0]);
 assert.match(info.recall.join(),/当时答应/);
 assert.ok(!JSON.stringify([wire,info]).includes("private"));
}));
