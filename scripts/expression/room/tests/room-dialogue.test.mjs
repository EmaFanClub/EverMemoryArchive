import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { studioBridge } from "../server/studio.mjs";
import { adjacent } from "./page-fixture.mjs";
import { tick } from "./room-fixture.mjs";
import { attend } from "../rig/attention.mjs";
import { rot, V } from "../rig/math.mjs";

const packet = () => ({ client: randomUUID(), id: randomUUID(), words: "一行\n第二行", confirm: true });
const channel = () => Object.assign(new EventEmitter(),{stdin:new PassThrough(), stdout:new PassThrough(), kill(){}});

test("Studio: no open, draft, call, reset, concurrent or duplicate turn", async () => {
  const replies = [];
  let release;
  const room = studioBridge("demo", {exchange: words => {
    replies.push(words);
    return new Promise(ok => release = ok);
  }});
  const x = packet();
  for (const bad of [{confirm:false},{id:"bad"},{client:"bad"},{words:" "},{words:"a".repeat(481)},
    {op:"call"},{host:"other"},{persona:"other"},{reset:true},{provider:"other"}])
    assert.equal((await room.send({...x,...bad})).reason,"invalid");
  assert.deepEqual(replies, []);
  const job = room.send(x);
  assert.equal((await room.send(x)).reason,"duplicate");
  assert.equal((await room.send(packet())).reason,"busy");
  release("回话");
  assert.deepEqual(await job, {ok:true,id:x.id,say:"回话"});
  assert.equal((await room.send(x)).reason, "duplicate");
  const follow = room.send(packet());
  release("第二句");
  assert.equal((await follow).say,"第二句");
  assert.deepEqual(replies, [x.words,x.words]);
  room.close();
  assert.equal((await room.send(packet())).ok,false);
});

test("Studio: lost acknowledgement has no retry or raw error", async () => {
  let count = 0;
  const room = studioBridge("demo", {exchange: () => {count++; throw Error("private");}});
  const x = packet();
  assert.deepEqual(await room.send(x),{ok:false,reason:"unknown"});
  assert.equal((await room.send(x)).reason,"duplicate");
  assert.equal(count,1);
  room.close();
});

test("Studio: fixed actor and route, stdin only, no projection of session or private fields", async () => {
  const x = {...packet(),words:"文本 $ ' 你好\n第二行"};
  const records = [];
  const room = studioBridge("demo",{launch:(exe,args,options) => {
    const child = channel();
    let input = "";
    child.stdin.on("data", d => {input += d;});
    child.stdin.on("end", () => {
      records.push({exe,args,options,input});
      child.stdout.end(JSON.stringify({say:"好",os:"hidden",chat:[]}));
      setImmediate(()=>child.emit("close",0));
    });
    return child;
  }});
  assert.deepEqual(await room.send(x),{ok:true,id:x.id,say:"好"});
  assert.equal(records.length,1);
  const [{exe,args,options,input}] = records;
  assert.equal(exe,"ssh");
  assert.equal(options.shell,false);
  assert.equal(args.at(-2),"demo");
  assert(!args.join(" ").includes(x.words));
  assert.match(args.at(-1),/sakana-kawaii/);
  assert.match(args.at(-1),/use-ema\/persona\/chat/);
  assert.deepEqual(JSON.parse(input),{turnId:x.id,op:"send",words:x.words});
  room.close();
});

test("Studio SSH: a split motor and a sight request cross the same pipe before the final receipt", async t => {
  for (const sightFirst of [false,true]) {
    const child=channel(), studio=studioBridge("demo",{launch:()=>child});
    t.after(()=>studio.close());
    const x={...packet(),room:{v:2,activity:"free",seat:"away",fish:"desk",phase:"solo",actions:["tilt"]}};
    const seen=[],viewId="a".repeat(24);
    const job=studio.send(x,()=>true,m=>seen.push(m));
    const motor=JSON.stringify({ok:true,id:x.id,motion:{skill:"tilt"}})+"\n";
    const sight=JSON.stringify({sight:{id:viewId,action:"observe"}})+"\n";
    const data=sightFirst?sight+motor:motor+sight;
    child.stdout.write(data.slice(0,7));
    assert.deepEqual(seen,[]);
    child.stdout.write(data.slice(7));
    await Promise.resolve();
    assert.deepEqual(seen,[{skill:"tilt"}]);
    assert.equal(studio.view({...x,op:"poll"}).eyes?.id,viewId);
    assert.equal((await studio.send(packet())).reason,"busy");
    child.stdout.end(JSON.stringify({state:"done",say:"好"})+"\n");
    child.emit("close",0);
    assert.equal((await job).say,"好");
    assert.equal(seen.length,1);
  }
});

test("listening together needs a real head turn; it settles smoothly without holding the seat", async t => {
  const p = adjacent(t), { s, view } = p;
  const results = () => p.wire.filter(x => x.type === "result");
  const pending = p.receive({ type: "offer", id: "7", kind: "listen", permit: p.latest.actions.listen });
  const pose = () => {
    const r = { q:rot(0,-1.57), head:rot(-.108,-.88), spine:rot(.04,-1.29), hip:V(s.a.x,.49,-s.a.z) };
    const id = attend(s, { hip:V(s.p.x,.39,-s.p.z) }, r);
    if (id !== null) view.rendered(id);
    return r.head;
  };
  const neutral = pose();
  assert.equal(s.house.attention.kind, "listen");
  assert.deepEqual(results(), []);
  tick(s, 24);
  view.frame();
  assert(pose().angleTo(neutral) > .015);
  await pending;
  assert.deepEqual(results(), [{ type:"result", id:"7", shown:true }]);
  let head;
  for (let i = 0; i < 180 && s.house.attention; i++) {
    head = pose();
    tick(s);
    view.frame();
  }
  assert(!s.house.attention);
  assert(head.angleTo(pose()) < .01);
  tick(s, 45);
  view.frame();
  assert(pose().angleTo(neutral) < .001);
  assert.equal(results().length, 1);
  assert.equal(s.places.roles[0].seat, "sofa");
});
