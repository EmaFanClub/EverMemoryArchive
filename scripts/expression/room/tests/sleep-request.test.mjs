import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {withRoom} from "../../../../packages/ema/runtime/tests/presence-fixture.mjs";
import {workingRoom} from "./paired-fixture.mjs";
import {roomFrame,send,tick as advance} from "./room-fixture.mjs";
import * as ai from '../scene/entry.mjs';
import {cleanMotion} from '../scene/room-policy.mjs';

const flush=()=>new Promise(resolve=>setImmediate(resolve));
const accepted={skill:"sleep_with",reply:"request"};
function room(job=null,at="desk"){
 const s=ai.initial(),result=[];
 ai.liveStage(s);ai.setWorldObjects(s,true);ai.setAffection(s,true);
 const sync=(r,id)=>{
   const f=roomFrame(at);
   f.habitat.revision=r;
   f.timing={at:1797696200+r,seq:r};
   f.home={v:1,rev:r,active:id?[id,1797696100,1797699000]:null,available:[],
     state:[0,0,0,0,2,0],plants:[[0,87],[5,3],[80,50],[15,31]]};
   assert(ai.mergeHome(s,f,ai.residentPose));
 };
 const tick=n=>advance(s,n*30);
 sync(1,job);tick(2);
 const submit=(text="要和我一起去睡觉吗？")=>{
   const turn=send(s,text);
   turn.trace.onEnd=x=>result.push(x);
   return turn;
 };
 return {s,tick,sync,result,submit};
}
for(const at of ["desk","night","sofaWindow"])test("incoming: one request, one entry from "+at,()=>{
 const {s,tick,submit,result}=room(null,at);
 const t=submit();
 assert(ai.answerTurn(s,t,accepted,"a"));
 assert(!s.house.ask&&s.house.joint);
 assert(!ai.answerTurn(s,t,accepted,"a"));
 tick(46);
 assert.equal(ai.offerTurn(s).view.phase,"joined");
 assert.equal(ai.offerTurn(s).view.activity,"sleep");
 assert.deepEqual(result,["completed"]);
 ai.commitVisitor(s,"停");tick(20);assert(!s.house.joint&&!s.daily);
});
test("an invitation survives a quiet room, not a stop or an earlier reply",()=>{
 const {s,tick,submit}=room();
 const ask=()=>ai.answerTurn(s,submit("晚安"),{skill:"sleep_with"},randomUUID());
 assert(!ask());
 const reply=submit("先把话说完。");
 assert.equal(reply.view.pending,"sleep_with");
 ai.commitVisitor(s,"停");
 assert(!ai.confirmCompany(s,true));
 assert(!ask());
 assert(!ai.answerTurn(s,reply,{answer:"accept"},randomUUID()));
 tick(120);
 assert(!s.daily&&ai.confirmCompany(s,true));
 tick(45);assert.equal(ai.offerTurn(s).view.phase,"joined");
});
test("no acceptance inferred from words, vanished UI, unsolicited turns, other skills or a newer message",()=>{
 for(const mode of ["words","hidden","ambient","different","newer"]){
   const {s,tick,submit}=room();
   const t=mode==="ambient"?ai.offerTurn(s):submit();
   if(mode==="newer")submit("算了");
   const m=mode==="words"?undefined:mode==="different"?{skill:"game_with",reply:"request"}:accepted;
   assert(!ai.answerTurn(s,t,m,"x",null,()=>mode!=="hidden"),mode);
   tick(1);assert(!ai.confirmCompany(s,true));
   assert(!s.house.ask&&!s.daily&&!s.house.joint);
 }
});
test("busy: a reciprocal choice, game interruption and matching observation precede the pair",t=>withRoom(async r=>{
 const {p,s,sync}=await workingRoom(t,r,"game");
 const requests=[],result=[];
 let pending;
 const confirm=key=>{requests.push(key);return pending=p.page.activate(key);};
 const ambient=ai.offerTurn(s);
 assert(ambient.view.goals.includes("sleep_with"));
 assert(!ai.answerTurn(s,ambient,accepted,randomUUID(),confirm));
 assert(!ai.soloPending(s));assert(!s.house.ask);
 const words="要和我一起去睡觉吗？";
 ai.commitVisitor(s,words);
 const turn=ai.offerTurn(s);
 turn.trace.onEnd=x=>result.push(x);
 assert(turn.view.goals.includes("sleep_with"));
 assert(!turn.view.actions.includes("sleep_with"));
 assert(!cleanMotion(turn.view,{skill:"sleep_with"}));
 const reply=await p.chat(turn.view,async(_,view)=>{
   assert(view.goals.includes("sleep_with"));
   return {say:"好呀。",motion:accepted};
 },words);
 assert.deepEqual(reply.motion,accepted);
 assert(ai.answerTurn(s,turn,reply.motion,reply.id,confirm));
 assert(!ai.answerTurn(s,turn,reply.motion,reply.id,confirm));
 assert.deepEqual(requests,[reply.id]);
 assert((await pending).ok);
 assert(!r.l.dwelling.current);
 advance(s,60);assert(!s.house.joint);
 sync();advance(s,44*30);
 assert(!s.house.ask&&s.house.joint);
 assert.equal(ai.offerTurn(s).view.activity,"sleep");
 assert.deepEqual(result,["completed"]);
}));
test("a stop during preparation wins over a matching observation and late approval",async()=>{
 const {s,tick,sync,result,submit}=room("game");
 const ack=Promise.withResolvers();
 assert(ai.answerTurn(s,submit(),accepted,randomUUID(),()=>ack.promise));
 ai.commitVisitor(s,"停");
 sync(2,null);
 ack.resolve({ok:true,serial:2});await flush();tick(30);
 assert(!s.house.ask&&!s.daily&&!s.house.joint);
 assert.deepEqual(result,["cancelled"]);
});
