import test from "node:test";
import assert from "node:assert/strict";
import { duplexPair, PassThrough, Readable } from "node:stream";
import { once } from "node:events";
import "./resolve.mjs";
import { relay } from "../actor/owner.mjs";
import { frames, FRAME_BYTES, projectionBytes, roomFrame } from "../../src/worlds/room-wire.ts";
import { line, serveEncounter } from "../actor/protocol.mjs";
import { handle } from "../actor/gate.mjs";

const move={book:1,source:"night",dest:"table",layout:1,revision:4};
const use={type:"use",id:"1",move};

test("only an exact, complete mode line can open the resident socket",async()=>{
  for(const parts of [["encoun","ter\n"],["watch","\n"],["monitor\n"]]){
    const [client,host]=duplexPair();
    const request=line(host,10,1000);
    for(const part of parts) client.write(part);
    assert.equal((await request).toString(),parts.join("").trim());
    client.destroy();host.destroy();
  }
  for(const packet of ["watch","monitor\nx","encounter\n"+roomFrame(use),"x".repeat(11)]){
    const [client,host]=duplexPair();
    const request=line(host,10,1000);
    client.end(packet);
    await assert.rejects(request,/bad line/);
    client.destroy();host.destroy();
  }
});

test("unsolicited push, ordered input and immediate withdrawal while a use is pending",async()=>{
  const [client,host]=duplexPair({allowHalfOpen:true});
  const release=Promise.withResolvers(), admitted=Promise.withResolvers(), seen=[], lines=[];
  const reading=frames(client,FRAME_BYTES,text=>{lines.push(text);admitted.resolve();});
  const serving=serveEncounter(host,peer=>{
    peer.send({type:"welcome"});
    return {
      onEvent(frame) {
        seen.push(frame);
        if (frame.type==="use") return release.promise.then(()=>peer.send({type:"late"}));
        peer.send({type:"revoked"});
      },
      close(){seen.push("closed");}
    };
  });
  await admitted.promise;
  const withdraw={type:"view",at:"near",busy:true};
  client.end(roomFrame(use)+roomFrame(withdraw));
  await Promise.all([serving,reading]);
  release.resolve();
  await release.promise;
  assert.deepEqual(seen,[use,withdraw,"closed"]);
  assert.equal(lines.shift(),"encounter-v1");
  assert.deepEqual(lines.map(JSON.parse),[{type:"welcome"},{type:"revoked"}]);
});

test("normal socket EOF delivers the last use without writing after end",async()=>{
  // The resident server doesn't keep its writable half open after EOF.
  // Observe socket errors directly instead of the server's disconnect hook.
  const [client,host]=duplexPair({allowHalfOpen:false});
  const ready=once(client,"data"),closed=once(host,"close"),seen=[];
  const serving=serveEncounter(host,()=>({
    onEvent(frame){seen.push(frame);},
    close(){seen.push("closed");},
  }));
  await ready;
  client.end(roomFrame(use));
  await Promise.all([serving,closed]);
  assert.deepEqual(seen,[use,"closed"]);
});

test("the visitor transport splits on bytes and rejects malformed or incomplete frames",async()=>{
  for (const bad of [Buffer.from([0xff,10]),Buffer.from('{"type":"leave"}'),Buffer.from(" ".repeat(FRAME_BYTES+1)+"\n")]) {
    const rows=[];
    await assert.rejects(frames(Readable.from([bad]),FRAME_BYTES,line=>rows.push(line)));
    assert.deepEqual(rows,[]);
  }
  for (const invalid of [null,{},[],{toJSON:()=>"replaced"},{type:"中".repeat(FRAME_BYTES/3)}])
    assert.throws(()=>roomFrame(invalid));
  const call={type:"call",id:"1",text:"你好"};
  const text=JSON.stringify(call);
  const full=Buffer.from(text+" ".repeat(FRAME_BYTES-Buffer.byteLength(text))+"\n");
  const split=full.indexOf("好")+1,rows=[];
  await frames(Readable.from([full.subarray(0,split),full.subarray(split,-1),full.subarray(-1)]),
    FRAME_BYTES,s=>rows.push(JSON.parse(s)));
  assert.deepEqual(rows,[call]);
});

test("no visitor event or raw placement reaches the private World gate",async()=>{
  const actor={clock:()=>0,interact:assert.fail};
  for (const packet of [move,use,{type:"call",id:"1",text:"private"},{op:"use",move}])
    assert.deepEqual(await handle(actor,packet,assert.fail),{ok:false,reason:"invalid"});
  for (const op of ["world.view","world.device","world.act"])
    assert.deepEqual(await handle(actor,{op},null),{ok:false,reason:"unbound"});
});

async function link(mode,verify) {
  const [client,host]=duplexPair({allowHalfOpen:true});
  const input=new PassThrough(), output=new PassThrough(), sent=[];
  host.on("data",chunk=>sent.push(chunk.toString()));
  const started=once(host,"data");
  const task=relay(client,input,output,mode,verify);
  await started;
  assert.deepEqual(sent,[mode+"\n"]);
  sent.length=0;
  return {host,input,output,task,sent};
}

test("a refusal, pre-admission bytes or early EOF never reveal the page to the host",async()=>{
  for (const cause of ["refusal","early","eof","closed"]){
    const {host,input,output,task,sent}=await link("encounter");
    const failed=assert.rejects(task);
    if(cause==="refusal") host.end('{"reason":"private"}\n');
    else if(cause==="early") input.write(roomFrame(use));
    else if(cause==="closed") input.destroy();
    else input.end();
    await failed;
    assert.equal(output.readableLength,0);
    assert.deepEqual(sent,[]);
  }
});

test("no implicit write mode and no private event after an identity switch",async()=>{
  for(const mode of [undefined,"","watch\nencounter"]){
    const [client,host]=duplexPair();
    await assert.rejects(relay(client,new PassThrough(),new PassThrough(),mode),/bad mode/);
    assert.equal(host.readableLength,0);
  }
  let current=true;
  const {host,input,output,task,sent}=await link("encounter",()=>{ if(!current) throw Error("switched"); });
  const ready=once(output,"data");
  host.write("encounter-v1\n");
  await ready;
  current=false;
  const failed=assert.rejects(task);
  input.write(roomFrame(use));
  await failed;
  assert.deepEqual(sent,[]);
});

test("watchers cannot write, outlive EOF, or receive data after a binding change",async()=>{
  for (const mode of ["watch","monitor"]) for (const cause of ["write","eof","switch","oversize"]){
    let current=true;
    const {host,input,output,task,sent}=await link(mode,()=>{if(!current) throw Error("switched");});
    const first=once(output,"data"),failed=assert.rejects(task);
    const frame='{"seq":1}'.padEnd(projectionBytes(mode==="monitor"));
    host.write(frame);
    host.write("\n");
    assert.equal((await first)[0].toString(),frame+"\n");
    const extra=[];
    output.on("data",chunk=>extra.push(chunk));
    if (cause==="write") input.write(roomFrame(use));
    if (cause==="eof") input.end();
    if (cause==="switch"){current=false;host.write('{"seq":2}\n');}
    if (cause==="oversize") host.write(frame+" \n");
    await failed;
    assert.deepEqual(sent,[]);
    assert.deepEqual(extra,[]);
  }
});

test("page EOF flushes admitted events but never forwards late acknowledgements",async()=>{
  const {host,input,output,task,sent}=await link("encounter");
  const ready=once(output,"data");
  host.write("encounter-v1\n");
  await ready;
  const eof=once(host,"end"),late=[];
  output.on("data",part=>late.push(part));
  input.end(roomFrame(use));
  await eof;
  host.end('{"type":"used","id":"1","ok":true,"layout":2}\n');
  await task;
  assert.deepEqual(sent,[roomFrame(use)]);
  assert.deepEqual(late,[]);
});
