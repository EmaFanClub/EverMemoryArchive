// Executed in a fresh process against an installed image. No source imports.
import assert from "node:assert/strict";
import { homedir } from "node:os";
import { createHash } from "node:crypto";
import { readFileSync,existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Socket } from "node:net";

const mode=process.argv[2],home=process.env.LIFE_HOME;
const start=1797696200,restart=mode==="restart";
assert.equal(home,join(homedir(),".local/share/ema-offline-life/state"));
const deny=()=>{throw Error("offline")};
Socket.prototype.connect=deny;
globalThis.fetch=deny;
const load=f=>import(pathToFileURL(resolve(f)));
const {Life,Book,runOwner}=await load("service.mjs");
const {page}=await load("trajectory.mjs");
let now=start+(restart?60:0);
const calls=[];
const scope=createHash("sha256").update(JSON.stringify(["fixtures/offline","default_project","studio:chat"])).digest("hex");
const options={
  book:new Book("Sample","Example","A","offline","fixture","line one. ".repeat(750)),
  clock:()=>now,brain(q) {
    calls.push(q.event);
    assert(!q.contact && q.allowed.includes("brew") && !q.allowed.includes("bili"));
    return {plan:{action:"brew",seconds:600},lifeUpdate:{course:{v:1,scope},audit:{}},usage:{cache_write:20,cache_read:0,output:10}};
  },
};
if (mode==="lease") {
  try {
    const l=await Life.open(homedir(),now,options);
    await l.close();
    console.log("admitted");
  } catch (e) { if(e.message!=="busy")throw e;console.log("busy"); }
} else {
  assert(["first","restart"].includes(mode));
  assert.equal(existsSync(home),restart);
  let meter,closed=false;
  await runOwner(home,options,{listen:async life=>{
    assert(!life.channel && !life.contact.client);
    assert.equal(!!life.dwelling.last,restart);
    await assert.rejects(Life.open(home,now,options),/busy/);
    return {
      interrupt() {},
      wait(seconds) {
        assert(seconds>0 && seconds<=8 && now<=start+60);
        if(!life.dwelling.last) {
          assert(!restart && !life.dwelling.cups?.[1]);
          now+=seconds;
          return;
        }
        assert.equal(life.dwelling.last.status,"completed");
        meter=life.energy.meter(now);
        process.emit("SIGTERM");
      },
      close() { closed=true; },
    };
  }});
  assert(closed);
  assert.deepEqual(calls,restart?[]:["clock"]);
  const state=JSON.parse(readFileSync(join(home,"resume.json"),"utf8"));
  const {worldState,habitat,dwelling,next,course}=state;
  assert.deepEqual(course,{v:1,scope});
  assert.equal(worldState.world,"hd0");
  assert.equal(habitat.at,"table");
  assert.deepEqual(dwelling.cups,[0,150]);
  assert.equal(next,start+605);
  assert.equal(meter.calls,1);
  assert(meter.spent>0 && !meter.held);
  const rows=page(home,now).rows;
  assert.equal(rows.length,1);
  const [row]=rows;
  assert(row.trigger==="timer" && row.status==="ok" && row.next===next && row.id===dwelling.last.key);
  assert.deepEqual(row.execution,{action:"brew",start:start+5,until:start+53,stage:"completed",at:start+53});
  console.log(JSON.stringify({worldState,habitat,dwelling,next,course,rows,meter}));
}
