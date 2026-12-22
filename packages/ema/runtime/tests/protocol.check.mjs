import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { once } from "node:events";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, chmodSync, rmSync, writeFileSync, readdirSync, readFileSync, renameSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { assemble } from "../build-life.mjs";

import { adapter } from "./presence-adapter.mjs";
import { readMove } from "../life/owner.mjs";
import { bounded, pipe } from "../life/protocol.mjs";
const { openGate }=await import("../life/gate.mjs");

const move={book:1,source:"night",dest:"table",layout:1,revision:4};
const doc=JSON.stringify(move);
test("a one-shot book operation must not commit a valid prefix before EOF",async()=>{
  const chunks=(...xs)=>Readable.from(xs.map(x=>Buffer.from(x)));
  for (const parts of [[doc],[doc,"\n"],[doc.slice(0,2),doc.slice(2),"\r\n"]])
    assert.deepEqual(bounded(await readMove(chunks(...parts))),move);
  for (const parts of [[doc+"\n"+"extra"],[doc+"\n","extra"],[""],[doc+"\n",doc],[" ".repeat(513)]])
    await assert.rejects(readMove(chunks(...parts)));
  assert.throws(()=>bounded(Buffer.from('{"op":"call","s":"'+"a".repeat(513)+'"}')));
  assert.throws(()=>bounded(Buffer.from([0xff])));
});

test("composed image keeps optional model contracts and CLI bindings without a source loader",async t=>{
  const root=mkdtempSync(join(tmpdir(),"ema-bind-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const image=await assemble(join(root,"resident"),join(import.meta.dirname,"../../../use-ema/life"));
  const cwd=join(image,"life");
  for (const file of readdirSync(cwd)) {
    assert(file.endsWith(".mjs"));
    assert.doesNotMatch(readFileSync(join(cwd,file),"utf8"),/\b(?:vision|semantic-memory|life-continuity|world-attention)\.ts['"]/);
  }
  const {decide}=await import(pathToFileURL(join(cwd,"turn.mjs")));
  const {Life,Book}=await import(pathToFileURL(join(cwd,"service.mjs")));
  let offered=false;
  const now=1797696200;
  const life=await Life.open(join(root,"test"),now,{clock:()=>now,
    book:new Book("Sample","Test","A","local","fixture","text ".repeat(300)),
    brain:adapter((_state,wire)=>{
      offered=!!wire.life;
      return {action:"rest",seconds:240};
    },{decide})});
  try {
    await life.decide(now);
    assert(offered);
    assert.equal(life.next,now+240);
    assert.equal(life.errors,0);
    assert.equal(life.energy.meter(now).calls,1);
  } finally { await life.close(); }

  const service="ema-example-life";
  const env={...process.env,HOME:root,USERPROFILE:root,EMA_EXPECTED_SERVICE:service};
  async function client(data,attention=false,expected=service) {
    const args=["--no-warnings","owner.mjs",...(attention?["--attention"]:[])];
    const cli=spawn(process.execPath,args,{cwd,env:{...env,EMA_EXPECTED_SERVICE:expected},timeout:7000});
    const out=[], err=[];
    cli.stdout.on("data",b=>out.push(b));
    cli.stderr.on("data",b=>err.push(b));
    cli.stdin.on("error",()=>{}).end(data);
    const [code]=await once(cli,"close");
    return {code,out:Buffer.concat(out).toString(),err:Buffer.concat(err).toString()};
  }
  assert.match((await client(doc)).err,/resident mismatch/);
  writeFileSync(join(cwd,"identities.json"),JSON.stringify({example:{service,root:"fixtures/example"}}));
  writeFileSync(join(cwd,"installed-resident"),"example");
  assert.match((await client(doc,false,"ema-other-life")).err,/resident mismatch/);
  const refusal={ok:false,reason:"unconfirmed"};
  assert.deepEqual(JSON.parse((await client(doc)).out),refusal);
  assert.deepEqual(JSON.parse((await client(doc+"\nextra")).out),refusal);
  if (process.platform==="win32") return;
  const home=join(root,".local/share",service,"state");
  mkdirSync(home,{recursive:true,mode:0o700});
  let writes=0;
  const gate=await openGate({home,clock:()=>now,move_book(req){assert.deepEqual(req,move);return ++writes},
    signal(req){assert.equal(req.op,"gone");return {ok:true}}});
  try {
    chmodSync(pipe(home),0o666);
    assert.deepEqual(JSON.parse((await client(doc)).out),refusal);
    chmodSync(pipe(home),0o600);
    const onceMove=client(doc+"\n");
    await gate.wait(3);
    assert.deepEqual(JSON.parse((await onceMove).out),{ok:true,layout:1});
    const stream=client('{"op":"gone"}\n{"op":"operator.invitation"}\n',true);
    await gate.wait(3);
    assert.deepEqual((await stream).out.trim().split("\n").map(s=>JSON.parse(s)),[{ok:true},refusal]);
    assert.equal(writes,1);
  } finally { await gate.close(); }

  const feed=()=>JSON.parse(execFileSync(process.execPath,["--no-warnings","feed.mjs","--once"],{cwd,env}));
  writeFileSync(join(home,"now.json"),JSON.stringify({schema:1,seq:1,at:Math.floor(Date.now()/1000),
    activity:"resting",status:"active",planner:{mode:"ready"}}));
  assert.equal(feed().status,"ready");
  const other=join(root,"alternate");
  renameSync(home,other);
  symlinkSync(other,home,"dir");
  assert.deepEqual(feed(),{});
});
