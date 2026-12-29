import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {houseBroker} from '../server/household.mjs';
import {dispatchStudio,studioBridge} from '../server/studio.mjs';
import * as ai from '../scene/entry.mjs';
import {cleanView,cleanMotion} from '../scene/room-policy.mjs';

const cfg=JSON.parse(readFileSync(new URL('../client/tuning.json', import.meta.url)));
const frame=(r=1,id="sleep")=>({
 status:"ready",seq:r,age:0,activity:"resting",timing:{at:1797696200+r,seq:r},
 habitat:{v:1,at:"night",hand:null,revision:r,layout:0,vase:false,
 bins:{table:[10,9,8],tray:[],night:[2],sofa:[]},version:null,page:null},
 home:{v:1,rev:r,active:id?[id,1797696100,1797699000]:null,available:[],
 state:[0,0,0,0,2,0],plants:[[0,87],[5,3],[80,50],[15,31]]}});

const flush=()=>new Promise(resolve=>setImmediate(resolve));
const accepted={skill:"sleep_with",reply:"request"};
function room(job=null,at="desk"){
 const s=ai.initial(),result=[];
 ai.liveStage(s);ai.setWorldObjects(s,true);ai.setAffection(s,true);
 const sync=(r,id)=>{
   const f=frame(r,id);f.habitat.at=at;
   assert(ai.mergeHome(s,f,ai.residentPose));
 };
 const tick=n=>{for(let i=0;i<n*30;i++)ai.step(s,{x:0,z:0},cfg,1/30);};
 sync(1,job);tick(2);
 const submit=(text="要和我一起去睡觉吗？")=>{
   ai.commitVisitor(s,text);
   const turn=ai.offerTurn(s);
   assert(cleanView(turn.view));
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
test("an outgoing suggestion still waits; 55 seconds in transit do not consume the confirmation window",()=>{
 const {s,tick,submit}=room();
 const t=submit("晚安");
 tick(55);
 assert(!ai.answerTurn(s,t,{skill:"sleep_with"},"a"));
 assert(s.house.ask&&!s.daily);tick(8);assert(ai.confirmCompany(s,true));
 tick(45);assert.equal(ai.offerTurn(s).view.phase,"joined");
});
test("no acceptance inferred from words, vanished UI, unsolicited turns, other skills, a newer message or an expired invitation",()=>{
 for(const mode of ["words","hidden","ambient","different","newer","expired","late"]){
   const {s,tick,submit}=room();
   const t=mode==="ambient"?ai.offerTurn(s):submit();
   if(mode==="newer")submit("算了");
   if(mode==="late")tick(62);
   const m=mode==="words"?undefined:mode==="different"?{skill:"game_with",reply:"request"}:mode==="expired"?{skill:"sleep_with"}:accepted;
   assert(!ai.answerTurn(s,t,m,"x",null,()=>mode!=="hidden"),mode);
   tick(26);assert(!ai.confirmCompany(s,true));
   assert(!s.house.ask&&!s.daily&&!s.house.joint);
 }
});
test("busy: no invitation or preparation without a reciprocal choice; one ACK and one matching observation start the pair",async()=>{
 const {s,tick,sync,result,submit}=room("game");
 const requests=[],writes=[],client=randomUUID(),id=randomUUID();
 const observer={read:()=>{const f=frame(1,"game");f.habitat.at="desk";return f;}};
 const household=houseBroker(observer,{send:async(c,x)=>{writes.push(x.skill);return {ok:true,serial:2};}});
 const confirm=key=>{requests.push(key);return household.confirm({client,id:key});};
 const ambient=ai.offerTurn(s);
 assert(ambient.view.goals.includes("sleep_with"));
 assert(!ai.answerTurn(s,ambient,accepted,randomUUID(),confirm));
 assert(!ai.soloPending(s));assert(!s.house.ask);
 const turn=submit();
 assert(turn.view.goals.includes("sleep_with"));
 assert(!turn.view.actions.includes("sleep_with"));
 assert(!cleanMotion(turn.view,{skill:"sleep_with"}));
 const ctx={client,id,confirm:true,words:"synthetic",revision:1,room:turn.view};
 const studio=studioBridge("fixture",{exchange:async(_,view)=>{
   assert(view.goals.includes("sleep_with"));
   return {say:"synthetic",motion:accepted};
 }});
 const reply=await dispatchStudio(ctx,{observer,studio,household,seats:{remember(){}},objects:true,affection:true});
 assert.deepEqual(reply.motion,accepted);
 assert(ai.answerTurn(s,turn,reply.motion,id,confirm));
 assert(!ai.answerTurn(s,turn,reply.motion,id,confirm));
 assert.deepEqual(requests,[id]);
 await flush();assert.deepEqual(writes,["break_activity"]);tick(2);assert(!s.house.joint);
 sync(2,null);tick(44);studio.close();
 assert(!s.house.ask&&s.house.joint);
 assert.equal(ai.offerTurn(s).view.activity,"sleep");
 assert.deepEqual(result,["completed"]);
});
test("withdrawal or no ACK while preparing cannot be replayed into sleep",async()=>{
 for(const withdraw of [false,true]){
   const {s,tick,sync,result,submit}=room("game");
   let resolve;
   assert(ai.answerTurn(s,submit(),accepted,"b",()=>new Promise(r=>resolve=r)));
   if(withdraw)ai.commitVisitor(s,"停");
   sync(2,null);tick(20);
   resolve({ok:true,serial:2});await flush();tick(30);
   assert(!s.house.ask&&!s.daily&&!s.house.joint);
   assert.deepEqual(result,[withdraw?"cancelled":"unconfirmed"]);
 }
});
