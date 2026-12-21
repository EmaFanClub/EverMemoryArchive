import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {openSemanticTurn} from "../../../../packages/ema/src/cognition/semantic-memory.ts";
import {semanticView} from "../../../../packages/ema/runtime/life/semantic.mjs";
import {readTrajectory} from "../server/trajectory.mjs";
import {explain} from "../client/trajectory.mjs";
import {skyForPresence} from "../server/real-world.mjs";
import {signalPacket} from "../server/contact.mjs";

const time=1797696200;
const cue=(alias,kind,ref=alias,live=true)=>({alias,kind,ref,live});
const air=cue("a","weather","fog"),partner=cue("b","person"),toy=cue("c","object");
const past=cue("d","memory","m9",false);
const begin=(cues,graph,age=0,scope="A")=>openSemanticTurn({cues,graph,now:time+age,scope});
const edit=(motif,bind=["a","d"])=>({motif,bind});
const one=begin([air,past]).settle(edit("蓝信封")).graph;

test("identical scene, three independent histories, no authored association by default",()=>{
 const scene=[air,partner,toy,past];
 const learn=choice=>begin(scene).settle(choice).graph;
 const a=learn(edit("候鸟归来",["a","c","d"]));
 const b=learn(edit("静静等候",["a","b"]));
 const none=learn();
 const view=bank=>begin([air],bank,120).recalled.map(x=>x.motif);
 assert.deepEqual([view(a),view(b),view(none)],[["候鸟归来"],["静静等候"],[]]);
 assert.deepEqual(begin([partner],a,180).recalled,[]);
 assert.deepEqual(begin([past],a,180).recalled,[]);
 assert.deepEqual(begin([air],a,180,"B").recalled,[]);
 assert.deepEqual(begin([cue("a","weather","snow")],b,180).recalled,[]);
});
test("semantic bridge is actor-chosen, at most two results and one hop, no vocabulary",()=>{
 const other=cue("lamp","studio"),noise=cue("beat","music");
 const next=word=>begin([other,noise],one,2).settle(edit(word,["lamp","beat"])).graph;
 const matches=begin([air],next("蓝信封"),5);
 assert.deepEqual(matches.recalled.map(x=>[x.id,x.depth]),[[1,1],[2,2]]);
 assert.equal(begin([air],next("红信封"),5).recalled.length,1);
 const third=begin([air,partner],next("蓝信封"),6).settle(edit("新月",["a","b"])).graph;
 assert.equal(begin([air,noise],third,10).recalled.length,1); // earlier pair cooling down
 assert.equal(begin([air,noise],third,910).recalled.length,2);
 assert.equal(matches.settle({forget:2}).graph.links.length,1);
});
test("invalid evidence, blind deletion, instructions, duplicate labels and invalid persistence fail closed",()=>{
 const turn=begin([air,past],undefined);
 for(const choice of [edit("越界",["a","missing"]),edit("重复",["a","a"]),edit("字"),edit("一句话。"),
   {action:"go",...edit("指令")},{keep:3},{forget:0},null]){
   assert.deepEqual(turn.settle(choice).graph.links,[]);
 }
 assert.throws(()=>begin([air,air]));
 assert.equal(turn.settle(edit("隐私"),()=>false).audit.change,"ignored");
 assert.equal(begin([toy],one,1).settle({forget:1}).audit.change,"ignored");
 assert.equal(begin([past,cue("x","memory","m3",false)]).settle(edit("历史",["d","x"])).audit.change,"ignored");
 const forged={...one,links:[{...one.links[0],motif:"<cmd>"}]};
 assert.deepEqual(begin([air],forged).recalled,[]);
 assert.deepEqual(begin([air],one,10).settle(edit("蓝信封")).graph.links[0].weight,1);
});
test("retrieval alone cannot renew links, explicit confirmation can, cooldown and capacity bounded",()=>{
 const first=begin([air],one,100);
 const passive=first.settle().graph;
 assert.equal(one.links[0].seen,0);
 assert.equal(begin([air],passive,999).recalled.length,0);
 assert.equal(begin([air],passive,1000).recalled.length,1);
 assert.equal(begin([air],passive,30*86400).recalled.length,0);
 const confirmed=first.settle({keep:1}).graph;
 assert.equal(confirmed.links[0].weight,2);
 assert.equal(begin([air],confirmed,30*86400).recalled.length,1);
 let graph;
 for(let i=0;i<40;i++)graph=begin([air,cue("d","event","e"+i)],graph,i).settle(edit("相遇")).graph;
 assert.equal(graph.links.length,32);
 assert.equal(graph.seq,40);
});
test("HD0 offers only final included evidence; no menu, location inference, transcript, or involuntary recall on E",()=>{
 const state={event:"presence",contact:"beside",visitor:{},home:{},habitat:{changes:[{id:1}]},
   nearbySkills:["tea"],onMind:{w1:{wish:"给花浇水"}},review:{events:[{id:2,status:"failed"},{id:3,status:"completed"}]}};
 const person={context:'<ActorContext>'+JSON.stringify({dialogue:[{at:time*1000,visitor:"非公开文本",self:"好的"}],
   experience:[{at:time*1000-1,kind:"reflection",text:"夜风拂面"}]})+'</ActorContext>',allowsUtterance:()=>true};
 const view=(st,actor=person,role="rei",graph)=>semanticView(st,actor,{now:time,sky:"snow",graph},role,
   k=>({id:k,label:"长凳"}),[[{id:"bench"}]]);
 const x=view(state);
 const keys=Object.keys(x.view.cues);
 assert.deepEqual(keys,["sky","peer","object:bench","wish:w1","event:3","pair:0","past:0"]);
 assert(!JSON.stringify(x.view).includes("非公开文本"));
 const prior={id:9,at:time-1,feeling:"夜风拂面"};
 const once=view({...state,review:{previous:prior}},{
   ...person,reflectionRef:(at,text)=>at===prior.at*1000&&text===prior.feeling?"experience[0]":undefined});
 assert("prior" in once.view.cues && !("past:0" in once.view.cues));
 assert("past:0" in view({...state,review:{previous:prior}}).view.cues);
 const spec=edit("悄悄庆祝",["sky","peer","object:bench","pair:0"]);
 const {graph,audit,privatePhrase}=x.finish(spec);
 assert.equal(audit.change,"created");
 assert(!JSON.stringify(graph).includes("非公开文本"));
 assert(privatePhrase("悄悄庆祝"));
 assert.equal(x.finish({...spec,motif:"夜风拂面"}).audit.change,"ignored");
 assert.equal(view(state,{...person,context:""}).finish(spec).audit.change,"ignored");
 assert.equal(view(state,person,"else",graph).view.recall.length,0);
 const away=view({...state,event:"clock",visitor:null},person,"rei",graph);
 assert(!("sky" in away.view.cues||"peer" in away.view.cues));
 assert.equal(away.view.recall[0].then[0],"雪"); // historical, never a fresh weather reading
 for(const opts of [{event:"call"},{event:"arrival"},{window:true}])assert.equal(view({...state,...opts}),undefined);
});
test("weather is a current authorized categorical observation, never a browser value, preview, or permission request",async()=>{
 const client="a".repeat(36),visitor={seat:"sofa",activity:"read"};
 const p={op:"near",cue:"near",visitor,ambient:true,revision:1,allowSky:true,sky:"rain",city:"invalid"};
 let n=0,granted=true,source="model",condition="snow";
 const broker={read:async()=>{n++;return {connected:true,permissions:{weather:granted?"granted":"revoked"},
   data:{weather:{source,condition},outdoor:{temperature:3}}}}};
 const sky=(patch={},enabled=true)=>skyForPresence(broker,{...p,...patch},enabled);
 for(const item of [{ambient:false},{op:"call"},{allowSky:false},{cue:"voice"},{visitor:null}])assert.equal(await sky(item),undefined);
 assert.equal(await sky({},false),undefined);
 assert.equal(n,0);
 assert(!("sky" in signalPacket(client,p)));
 assert.deepEqual(signalPacket(client,p,await sky()),{client,op:"near",cue:"near",visitor,revision:1,ambient:true,sky:"snow"});
 granted=false;assert.equal(await sky(),undefined);
 granted=true;source="manual";assert.equal(await sky(),undefined);
 source="model";condition="other";assert.equal(await sky(),undefined);
 assert.equal(await skyForPresence({read:async()=>{throw Error()}},p,true),undefined);
});
test("real offline adapter + persistence + inspector carry ids only, no new call or private motif",()=>{
 const f=fileURLToPath(new URL("../../../../packages/ema/runtime/life/check_weave.py",import.meta.url));
 const text=execFileSync(process.platform==="win32"?"python":"python3",["-B","-X","utf8",f,"--fixture"]).toString();
 const batch=JSON.parse(text.split("WEAVE ")[1]);
 const [current,old]=readTrajectory(batch).rows;
 assert.match(explain(current).recall.join(""),/直接唤起/);
 assert.match(explain(old).recall.join(""),/新建联想/);
 assert(!JSON.stringify([explain(current),explain(old)]).includes("悄悄庆祝"));
 batch.rows[0].weave.recalled[0].via=["private"];
 assert.equal(readTrajectory(batch),null);
});
