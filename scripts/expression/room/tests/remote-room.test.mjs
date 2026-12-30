import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { setImmediate } from "node:timers/promises";
import { remoteRoom } from "../server/contact.mjs";
import { residentSource } from "../server/resident.mjs";
import { encounterGreeting, FRAME_BYTES, replaced, roomFrame } from "../../../../packages/ema/src/worlds/room-wire.ts";

function channel() {
  return Object.assign(new EventEmitter(),{
    stdin:new PassThrough(),stdout:new PassThrough(),
    kill(){ this.killed=true; this.stdin.destroy(); this.stdout.destroy(); },
  });
}

const greeting = encounterGreeting + "\n";
const privateLine = { text: "不公开。" };

function paired(t) {
  const jobs=[];
  const room=remoteRoom("paired-host",{launch(command,args,options) {
    assert.equal(command,"ssh");
    assert.equal(args.at(-2),"paired-host");
    assert.match(args.at(-1),/owner\.mjs --encounter$/);
    assert.ok(["BatchMode=yes","StrictHostKeyChecking=yes","ClearAllForwardings=yes"].every(x=>args.includes(x)));
    assert.equal(options.shell,false);
    const child=channel();
    jobs.push(child);
    return child;
  }});
  t.after(()=>room.close());
  function open() {
    const received=[], closed=[];
    const connection=room.open({client:"not-a-route",send:x=>received.push(x),close:reason=>closed.push(reason)});
    return {connection,child:jobs.at(-1),received,closed};
  }
  return {room,open,jobs};
}

test("public viewing sends no stdin bytes and never publishes private page fields",async t=>{
  for (const monitor of [false,true]) {
    const child=channel(), frames=[];
    let current;
    const subscribe=residentSource("paired-host",{monitor,launch(command,args,options){
      assert.equal(command,"ssh");
      assert.equal(options.shell,false);
      assert.match(args.at(-1),monitor?/owner\.mjs --watch --monitor$/:/owner\.mjs --watch$/);
      return child;
    }});
    const stop=subscribe((frame,latest)=>{frames.push(frame);if (latest) current=latest;});
    t.after(stop);
    const raw={status:"ready",activity:"reading",seq:1,age:3,auth:false,
      client:"private",text:"私信",route:"private",chat:"private"};
    const bytes=Buffer.from(JSON.stringify(raw)+"\n");
    const split=bytes.indexOf("私")+1;
    child.stdout.write(bytes.subarray(0,split));
    child.stdout.write(bytes.subarray(split));
    await setImmediate();
    assert.deepEqual(frames,[{status:"ready",activity:"reading",age:3}]);
    assert.equal(child.stdin.read(),null);
    // A private message cannot change a viewer into the interacting page.
    child.stdout.end(roomFrame(privateLine));
    await setImmediate();
    assert.deepEqual(frames.slice(1),[null]);
    assert.equal(current(),null);
    assert.ok(child.stdin.writableEnded && child.killed);
    assert.equal(child.stdin.read(),null);
  }
});

test("an incompatible or silent owner receives no visitor bytes; cancelling admission settles every open",async t=>{
  assert.throws(()=>remoteRoom("-oProxyCommand=other"));
  t.mock.timers.enable({apis:["setTimeout"]});
  const {open,room,jobs}=paired(t);
  const bad=open();
  const early=bad.connection.onEvent(privateLine);
  bad.child.stdout.write('{"ok":true}\n');
  await assert.rejects(early,/disconnected/);
  const stuck=open();
  const waiting=stuck.connection.onEvent(privateLine);
  t.mock.timers.tick(16000);
  await assert.rejects(waiting,/disconnected/);
  const cancelled=open(), other=open();
  const closing=cancelled.connection.onEvent(privateLine);
  cancelled.connection.close();
  await assert.rejects(closing,/disconnected/);
  const lost=other.connection.onEvent(privateLine);
  room.close();
  await assert.rejects(lost,/disconnected/);
  assert.ok(jobs.every(child=>child.killed && !child.stdin.readableLength));
  assert.equal(jobs.length,4);
});

test("a quiet page gets a private push without a write; its lifetime has no idle timer",async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  const {open,jobs}=paired(t);
  const a=open(), b=open();
  a.child.stdout.write(greeting.slice(0,2));
  a.child.stdout.write(greeting.slice(2));
  b.child.stdout.write(greeting);
  const first=a.connection, second=b.connection;
  await setImmediate();
  t.mock.timers.tick(86_400_000);
  a.child.stdout.write(roomFrame(privateLine));
  await setImmediate();
  assert.deepEqual(a.received,[privateLine]);
  assert.deepEqual(b.received,[]);
  assert.equal(a.child.stdin.read(),null);
  await first.onEvent(privateLine);
  assert.deepEqual(JSON.parse(a.child.stdin.read()),privateLine);
  assert.equal(b.child.stdin.read(),null);
  a.child.stdout.end(replaced+"\n");
  await setImmediate();
  assert.deepEqual(a.closed,["replaced"]);
  await assert.rejects(first.onEvent(privateLine),/disconnected/);
  assert.deepEqual(b.closed,[]);
  second.close();
  assert.ok(b.child.stdin.writableEnded);
  assert.equal(b.child.stdin.read(),null); // Closing is not a synthetic leave.
  assert.equal(jobs.length,2);
});

test("malformed push, child failure and write pressure close just that stream, without retry",async t=>{
  const {open,jobs}=paired(t);
  for (const [i,fail] of [
    child=>child.stdout.end('[1,{"ok":true}]\n'),
    child=>child.stdout.end(JSON.stringify(privateLine)),
    child=>child.stdout.write(Buffer.from([0xff,10])),
    child=>child.stdout.write(" ".repeat(FRAME_BYTES+1)),
    child=>child.emit("error",Error("ssh")),
    child=>child.emit("close",1),
    async (_,link)=>{ await assert.rejects(link.onEvent({text:"长".repeat(FRAME_BYTES)}),/disconnected/); },
    async (child,link)=>{
      child.stdin.write=()=>false;
      await assert.rejects(link.onEvent(privateLine),/disconnected/);
    },
  ].entries()) {
    const {connection,child,received,closed}=open();
    child.stdout.write(greeting);
    await setImmediate();
    await fail(child,connection);
    await setImmediate();
    assert.deepEqual(received,[]);
    assert.deepEqual(closed,[undefined]);
    await assert.rejects(connection.onEvent(privateLine),/disconnected/);
    assert.equal(jobs.length,i+1);
    assert.ok(child.killed);
  }
});
