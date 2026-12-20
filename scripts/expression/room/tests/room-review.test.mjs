import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {outcomeBroker} from "../server/outcomes.mjs";
import {signalPacket} from "../server/contact.mjs";
import {readTrajectory} from "../server/trajectory.mjs";
import {reviewHints} from "../client/trajectory.mjs";

test("only a one-shot, owner-bound resident action can supply an outcome",async()=>{
  const out=[],client=randomUUID(),id=randomUUID(),source="studio";
  let ms=1800000000000;
  const broker=outcomeBroker(null,{bridge:{outcome:x=>out.push(x),close(){}},now:()=>ms});
  const x={client,source,id,status:"cancelled"};
  assert.equal(signalPacket(client,{op:"outcome",revision:1,action:"hug",status:"completed"}),null);
  assert(!broker.receive(x));
  broker.remember(client,source,id,"hug");
  for(const bad of [{status:"started"},{action:"nod"},{source:"resident"},{words:"private"},
      {client:randomUUID()},{id:randomUUID()},{source:"rehearsal"}])assert(!broker.receive({...x,...bad}));
  assert(broker.receive(x));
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
  assert.deepEqual(out,[{op:"outcome",action:"hug",status:"cancelled",at:1800000000},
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
