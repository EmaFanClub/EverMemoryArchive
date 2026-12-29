import test from "node:test";
import assert from "node:assert/strict";
import { duplexPair, Readable } from "node:stream";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, chmodSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { build } from "esbuild";
import "./resolve.mjs";
import { readMove } from "../actor/owner.mjs";
import { frames, ROOM_BYTES, ROOM_PENDING, ROOM_REPLY_BYTES } from "../../src/worlds/room-wire.ts";
import { bounded, pipe, serveAttention } from "../actor/protocol.mjs";
import { handle } from "../actor/gate.mjs";

const move={book:1,source:"night",dest:"table",layout:1,revision:4};
const doc=JSON.stringify(move);
test("a one-shot book operation must not commit a valid prefix before EOF",async()=>{
  const chunks=(...xs)=>Readable.from(xs.map(x=>Buffer.from(x)));
  for (const parts of [[doc],[doc,"\n"],[doc.slice(0,2),doc.slice(2),"\r\n"],
    [doc.padEnd(ROOM_BYTES),"\n"],[doc.padEnd(ROOM_BYTES),"\r","\n"]])
    assert.deepEqual(bounded(await readMove(chunks(...parts))),move);
  for (const parts of [[doc+"\n"+"extra"],[doc+"\n","extra"],[""],[doc+"\n",doc],[" ".repeat(513)]])
    await assert.rejects(readMove(chunks(...parts)));
  assert.throws(()=>bounded(Buffer.from('{"op":"call","s":"'+"a".repeat(513)+'"}')));
  assert.throws(()=>bounded(Buffer.from([0xff])));
});

test("a full visitor stream answers independently and drains after stdin EOF",async()=>{
  const [client,host]=duplexPair({allowHalfOpen:true});
  const release=Promise.withResolvers(), seen=[], lines=[];
  const eof=once(host,"end");
  const reading=frames(client,ROOM_REPLY_BYTES,line=>lines.push(line));
  const serving=serveAttention(host,packet=>{
    seen.push(packet.op);
    return packet.op==="call" ? release.promise : {ok:true};
  });
  const first=Buffer.from('{"op":"call","text":"你好"}\n');
  client.write(first.subarray(0,-4));
  client.write(first.subarray(-4));
  client.end('{"op":"gone"}\n'+'{"op":"call"}\n'.repeat(ROOM_PENDING-1));
  await eof;
  assert.deepEqual(seen,["call","gone",...Array(ROOM_PENDING-2).fill("call")]);
  release.resolve({ok:false,reason:"expired"});
  await Promise.all([serving,reading]);
  assert.equal(lines.shift(),"attention-v1");
  const replies=lines.map(JSON.parse);
  assert.equal(replies.length,ROOM_PENDING+1);
  assert.ok(replies.findIndex(([i])=>i===2)<replies.findIndex(([i])=>i===1));
  assert.deepEqual(replies.sort(([a],[b])=>a-b),Array.from({length:ROOM_PENDING+1},(_,i)=>
    [i+1,i===1 ? {ok:true} : {ok:false,reason:i===ROOM_PENDING?"busy":"expired"}]));
});

test("the visitor transport rejects malformed bytes and a trailing partial frame",async()=>{
  for (const bad of [Buffer.from([0xff,10]),Buffer.from('{"op":"gone"}'),Buffer.from(" ".repeat(ROOM_BYTES+1)+"\n")]) {
    const rows=[];
    await assert.rejects(frames(Readable.from([bad]),ROOM_BYTES,line=>rows.push(line)));
    assert.deepEqual(rows,[]);
  }
});

test("book and attention clients check the installed identity and never start an actor",async t=>{
  const root=mkdtempSync(join(tmpdir(),"ema-bind-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const cwd=join(root,"clients"),now=1797696200;
  await build({absWorkingDir:fileURLToPath(new URL("../actor/",import.meta.url)),
    entryPoints:["owner.mjs"],outdir:cwd,outExtension:{".js":".mjs"},
    format:"esm",platform:"node",target:"node24",bundle:true});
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
  const {openResidentRoom}=await import("../../../use-ema/src/services/resident-room.ts");
  const actor={home,clock:()=>now,move_book(req){assert.deepEqual(req,move);return ++writes},
    signal(req){assert.equal(req.op,"gone");return {ok:true}}};
  const close=await openResidentRoom(home,{room:p=>handle(actor,p)});
  try {
    chmodSync(pipe(home),0o666);
    assert.deepEqual(JSON.parse((await client(doc)).out),refusal);
    assert.equal((await client('{"op":"gone"}\n',true)).out,"");
    chmodSync(pipe(home),0o600);
    assert.deepEqual(JSON.parse((await client(doc.padEnd(ROOM_BYTES+1)+"\n")).out),refusal);
    assert.deepEqual(JSON.parse((await client(doc.padEnd(ROOM_BYTES)+"\r\n")).out),{ok:true,layout:1});
    const stream=await client('{"op":"gone"}\n{"op":"operator.invitation"}\n'+doc+'\n',true);
    const invalid={ok:false,reason:"invalid"};
    assert.deepEqual(stream.out.trim().split("\n").map(JSON.parse).sort(([a],[b])=>a-b),
      [[1,{ok:true}],[2,invalid],[3,invalid]]);
    assert.equal(writes,1);
  } finally { await close(); }
});
