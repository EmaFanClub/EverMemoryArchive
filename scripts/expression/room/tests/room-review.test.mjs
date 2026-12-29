import test from "node:test";
import assert from "node:assert/strict";
import {hash,randomUUID} from "node:crypto";
import {outcomeBroker} from "../server/outcomes.mjs";
import {contactBridge,signalPacket} from "../server/contact.mjs";
import {readLongReview} from "../server/trajectory.mjs";
import {outcomeHint} from "../client/trajectory.mjs";

const at=1800000000,detail={phase:"prepare",cause:"withdrawn"};
function writer(out,ack=Promise.resolve({ok:true})){
  return contactBridge(null,{exchange(packet){
    out.push(packet);
    return ack;
  }});
}

function review(data){
  const report=readLongReview({v:1,days:30,at,...data},7,at);
  assert.doesNotMatch(JSON.stringify(report),/secret/);
  return report;
}

test("only a one-shot, owner-bound resident action can supply an outcome",async()=>{
  const out=[],client=randomUUID(),id=randomUUID(),source="studio";
  let ms=at*1000;
  const bridge=writer(out);
  const broker=outcomeBroker(null,{bridge,now:()=>ms});
  const x={client,source,id,status:"cancelled"};
  assert.equal(signalPacket(client,{op:"outcome",revision:1,action:"hug",status:"completed"}),null);
  assert.deepEqual(await bridge.outcome({op:"near"}),{ok:false,reason:"invalid"});
  assert(!broker.receive(x));
  broker.remember(client,source,id,"hug");
  for(const bad of [{status:"started"},{action:"nod"},{source:"resident"},{words:"private"},
      {client:randomUUID()},{id:randomUUID()},{source:"rehearsal"},{ticket:"a".repeat(64)},
      {detail:{phase:"prepare",cause:"secret"}},{detail:{phase:"prepare",text:"private"}},
      {status:"completed",detail:{phase:"prepare"}}])assert(!broker.receive({...x,...bad}));
  assert(broker.receive({...x,detail}));
  broker.remember(client,source,id,"nod");
  assert(!broker.receive({...x,status:"completed"}));
  broker.remember(client,source,id,"hug");
  // Two separately declined invitations can arrive in the same second.
  const games=[randomUUID(),randomUUID()];
  for(const id of games){
    broker.remember(client,source,id,"game_with");
    assert(broker.receive({...x,id}));
  }
  broker.remember(client,"resident",19,"pat",false);
  assert(broker.receive({client,source:"resident",id:19,status:"completed"}));
  const kitchen=randomUUID();
  broker.remember(client,source,kitchen,"cook");
  assert(!broker.receive({...x,id:kitchen}));
  broker.remember(client,"resident",23,"nod",false);
  ms+=520000;
  assert(!broker.receive({...x,source:"resident",id:23}));
  await broker.drain();broker.close();
  assert.deepEqual(out,[
    {op:"outcome",action:"hug",status:"cancelled",at,detail,ticket:hash("sha256","studio:"+id)},
    ...games.map(key=>({op:"outcome",action:"game_with",status:"cancelled",at,
      ticket:hash("sha256","studio:"+key)})),
    {op:"outcome",action:"pat",status:"completed",at,ticket:hash("sha256","resident:19")},
  ]);
});

test("a slow writer keeps all 64 admitted outcomes in order without accepting a replay",async t=>{
  const client=randomUUID(),gate=Promise.withResolvers(),out=[];
  let seconds=at;
  const broker=outcomeBroker(null,{bridge:writer(out,gate.promise),now:()=>seconds*1000});
  t.after(()=>broker.close());
  function submit(id){
    broker.remember(client,"resident",id,"pat",false);
    return broker.receive({client,source:"resident",id,status:"completed"});
  }

  // Ticket IDs stay local; distinct timestamps witness delivery order.
  const expected=[];
  for(let id=1;id<=64;id++){
    expected.push(++seconds);
    assert(submit(id),"ticket "+id);
  }
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(out.length,1);
  assert(!submit(1));
  assert(!submit(65));
  gate.resolve({ok:true});
  await broker.drain();
  assert.deepEqual(out.map(x=>x.at),expected);
  assert(!submit(1));
  assert(submit(65));
  await broker.drain();
  assert.equal(out.length,65);
});

test("only a busy writer gets the same admitted fact once more, before close and expiry",async()=>{
  for(const result of ["busy","still-busy","ok","stale","invalid","lost","close","expired","old"]){
    const out=[],client=randomUUID(),id=randomUUID(),source="studio";
    let ms=at*1000;
    const bridge=contactBridge(null,{exchange:async packet=>{
      out.push(packet);
      if(result==="lost")throw Error("disconnected");
      if(result==="ok"||result==="busy"&&out.length===2)return {ok:true};
      if(result==="invalid"||result==="stale")return {ok:false,reason:result};
      if(result==="close")setImmediate(()=>broker.close());
      ms+=result==="expired"?1000:result==="old"?121000:2000;
      return {ok:false,reason:"busy"};
    }});
    const broker=outcomeBroker(null,{bridge,now:()=>ms});
    const x={client,source,id,status:"cancelled",detail};
    try{
      broker.remember(client,source,id,"hug");
      if(result==="expired")ms+=509500;
      assert(broker.receive(x));
      assert(!broker.receive(x));
      await broker.drain();
      assert.equal(out.length,result==="busy"||result==="still-busy"?2:1,result);
      if(out.length===2)assert.deepEqual(out[1],out[0]);
      broker.remember(client,source,id,"hug");
      assert(!broker.receive(x));
    }finally{broker.close();}
  }
});

test("paired Room still reads earlier topic labels without displaying private text",()=>{
  const topic="音乐欣赏";
  const report=review({
    rows:[{turn:1,at:at-86400,action:"music",result:"completed"}],
    studio:[{turn:200,at}],observations:[
      {turn:1,topic,body:"secret"},{turn:200,topic,os:"secret"},{turn:201,topic}
    ]});
  assert.deepEqual(report.interests.map(t=>[t.label,t.days,t.count]),[[topic,2,2]]);
  assert.deepEqual(report.interests[0].examples.map(e=>e.world),["studio","hd0"]);
});

test("long review separates a display receipt, a cancelled plan, and a later unrelated choice",()=>{
  const data=review({rows:[{turn:2,at,action:"rest",result:"applied",
    course:{change:"attempt",ref:3,source:1,channel:"voice",delivery:"displayed",theme:"secret"}}],
    encounters:[{turn:1,at:at-10,course:{change:"formed",ref:3,source:1}}],
    receipts:[{at:at-1,action:"hug",status:"cancelled",detail,text:"secret"},
      {at,action:"attention",status:"completed"},{at,action:"rest",status:"completed"},
      {at:at+2,action:"hug",status:"completed"},{at:at-1,action:"secret",status:"failed"}]});
  assert.equal(data.intentions[0].steps.at(-1).result,"displayed");
  assert.equal(data.receipts.length,1);
  assert.match(outcomeHint(data.receipts[0]),/准备阶段.*主动撤回/);
});
