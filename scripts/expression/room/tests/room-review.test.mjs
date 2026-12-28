import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {outcomeBroker} from "../server/outcomes.mjs";
import {signalPacket} from "../server/contact.mjs";
import {readLongReview,readTrajectory} from "../server/trajectory.mjs";
import {outcomeHint,reviewHints} from "../client/trajectory.mjs";

test("only a one-shot, owner-bound resident action can supply an outcome",async()=>{
  const out=[],client=randomUUID(),id=randomUUID(),source="studio";
  let ms=1800000000000;
  const broker=outcomeBroker(null,{bridge:{outcome:x=>out.push(x),close(){}},now:()=>ms});
  const x={client,source,id,status:"cancelled"};
  assert.equal(signalPacket(client,{op:"outcome",revision:1,action:"hug",status:"completed"}),null);
  assert(!broker.receive(x));
  broker.remember(client,source,id,"hug");
  for(const bad of [{status:"started"},{action:"nod"},{source:"resident"},{words:"private"},
      {client:randomUUID()},{id:randomUUID()},{source:"rehearsal"},
      {detail:{phase:"prepare",cause:"secret"}},{detail:{phase:"prepare",text:"private"}},
      {status:"completed",detail:{phase:"prepare"}}])assert(!broker.receive({...x,...bad}));
  const detail={phase:"prepare",cause:"withdrawn"};
  assert(broker.receive({...x,detail}));
  broker.remember(client,source,id,"nod");
  assert(!broker.receive({...x,status:"completed"}));
  broker.remember(client,source,id,"hug");
  broker.remember(client,"resident",19,"pat",false);
  assert(broker.receive({client,source:"resident",id:19,status:"completed"}));
  const kitchen=randomUUID();
  broker.remember(client,source,kitchen,"cook");
  assert(!broker.receive({...x,id:kitchen}));
  broker.remember(client,"resident",23,"nod",false);
  ms+=520000;
  assert(!broker.receive({...x,source:"resident",id:23}));
  await broker.drain();broker.close();
  assert.deepEqual(out,[{op:"outcome",action:"hug",status:"cancelled",at:1800000000,detail},
                        {op:"outcome",action:"pat",status:"completed",at:1800000000}]);
});
test("Inspector reports offered vs acknowledged, suppresses private text and unknown data",()=>{
  const review={events:[{source:"room",action:"hug",status:"cancelled",turn:null,at:1800000000,used:true,
      location:"never"}],feeling:true,wish:true,prior:2,effect:"offered",wishes:[2],text:"never"};
  const batch={v:1,more:false,rows:[{id:4,start:1800000001,end:1800000002,due:1800000001,next:1800000102,
    status:"ok",step:"done",trigger:"timer",before:{at:"desk",hand:null,revision:1,page:null,activity:"reading"},
    sense:null,after:null,plan:null,recall:[],reason:null,review}]};
  const filtered=readTrajectory(batch);
  assert(filtered&&!JSON.stringify(filtered).includes("never"));
  const hints=reviewHints(filtered.rows[0].review).join(" ");
  assert.match(hints,/拥抱：中断/);assert.match(hints,/已提供，未确认回应/);
  assert.doesNotMatch(hints,/已完成/);
  assert.match(reviewHints({...review,effect:"echo"}).join(" "),/又想起/);
  review.events[0].action="arbitrary";
  assert.equal(readTrajectory(batch),null);
});

test("paired Room still reads earlier topic labels without displaying private text",()=>{
  const at=1800000000,topic="音乐欣赏";
  const report=readLongReview({v:1,days:30,at,
    rows:[{turn:1,at:at-86400,action:"music",result:"completed"}],
    studio:[{turn:200,at}],observations:[
      {turn:1,topic,body:"secret"},{turn:200,topic,os:"secret"},{turn:201,topic}
    ]},7,at);
  assert.deepEqual(report.interests.map(t=>[t.label,t.days,t.count]),[[topic,2,2]]);
  assert.deepEqual(report.interests[0].examples.map(e=>e.world),["studio","hd0"]);
  assert.ok(!JSON.stringify(report).includes("secret"));
});

test("long review separates a display receipt, a cancelled plan, and a later unrelated choice",()=>{
  const at=1800000000,detail={phase:"prepare",cause:"withdrawn"};
  const batch={v:1,days:30,at,rows:[{turn:2,at,action:"rest",result:"applied",
    course:{change:"attempt",ref:3,source:1,channel:"voice",delivery:"displayed",theme:"secret"}}],
    encounters:[{turn:1,at:at-10,course:{change:"formed",ref:3,source:1}}],
    receipts:[{at:at-1,action:"hug",status:"cancelled",detail,text:"secret"},
      {at,action:"attention",status:"completed"},{at,action:"rest",status:"completed"},
      {at:at+2,action:"hug",status:"completed"},{at:at-1,action:"secret",status:"failed"}]};
  const data=readLongReview(batch,7,at);
  assert.equal(data.intentions[0].steps.at(-1).result,"displayed");
  assert.equal(data.receipts.length,1);
  assert.match(outcomeHint(data.receipts[0]),/准备阶段.*主动撤回/);
  assert.ok(!JSON.stringify(data).includes("secret"));
});
