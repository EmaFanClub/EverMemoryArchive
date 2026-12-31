import test from "node:test";
import assert from "node:assert/strict";
import {usage,withRoom} from "../../../ema-world-room-hd0/tests/presence-fixture.mjs";
import {readTrajectory} from "../server/trajectory.mjs";
import {explain} from "../client/trajectory.mjs";
const {readEpisodes}=await import("../../../ema-world-room-hd0/resident/continuity.mjs");
test("room evidence: not a shared activity until the broker confirms the pair actually joined",()=>withRoom(({l})=>{
 const receipts=[["completed","invite"],["rejected","read_with"],["completed","read_with"],
   ["completed","listen_with"],["unconfirmed","game_with"]];
 for(const [i,[status,action]] of receipts.entries())assert.ok(l.journal.witnessed({status,action,at:81+i}));
 const {events}=readEpisodes(l.home,l.binding,100000);
 assert.deepEqual(events.map(x=>[x.action,x.participant,x.at]),[
   ["join_reading","together",83000],["join_listening","together",84000]]);
},{start:100,bound:true}));
test("trajectory distinguishes offered vs earlier assent; only delivered, bounded structure is visible",()=>withRoom(async r=>{
 r.l.respond=async()=>({usage,included:["shared","together"],shared:[
   {ref:3,state:"accepted",period:"during",member:"private",raw:"private",activity:"private"},
   {ref:1,state:"spoof",period:"past"}]});
 r.connect().update();
 await r.tick(0);
 const [row]=r.rows(0);
 assert.deepEqual(row.shared,[{ref:3,state:"accepted",period:"during"}]);
 const wire=readTrajectory({v:1,more:false,rows:[{...row,source:"private",shared:[{...row.shared[0],nickname:"private"}]}]});
 assert.ok(wire);const info=explain(wire.rows[0]);
 assert.match(info.recall.join(),/当时答应/);
 assert.ok(!JSON.stringify([wire,info]).includes("private"));
}));
