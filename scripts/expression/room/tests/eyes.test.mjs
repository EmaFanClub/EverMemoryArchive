import {test} from "node:test";
import assert from "node:assert/strict";
import {PassThrough} from "node:stream";
import {EventEmitter} from "node:events";
import {contactBridge} from "../server/contact.mjs";
test("camera grant restricted to issuing visitor and a single shot on the existing channel",async()=>{
 const child=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),kill(){}});
 const gate=contactBridge('room-host',{launch:()=>child});
 const client='a'.repeat(36),id="a".repeat(24),image="data:image/jpeg;base64,"+"A".repeat(30000);
 try{
   assert(!(await gate.see(client,{id,image})).ok);
   const req=gate.send(client,{op:"near",revision:2,cue:"room",ambient:true,lens:"quad-v1"});
   assert.equal(JSON.parse(child.stdin.read()).lens,"quad-v1");
   const eyes={id,action:"observe",target:null,focus:"visitor",phase:"chosen"};
   child.stdout.write(JSON.stringify({ok:true,eyes:{...eyes,extra:1}})+"\n");
   assert.deepEqual((await req).eyes,eyes);
   assert(!(await gate.see('b'.repeat(36),{id,image})).ok);
   assert(!(await gate.see(client,{id,image:"https://example.invalid"})).ok);
   const box=[1,75,993,888],marks=[{view:"A",id:"visitor",box},{view:"D",id:"visitor",box}];
   assert(!(await gate.see(client,{id,image,marks:[{...marks[0],caption:"private"}]})).ok);
   assert(!(await gate.see(client,{id,image,marks:[{...marks[1],id:"desk"}]})).ok);
   const sent=gate.see(client,{id,image,marks});
   assert.deepEqual(JSON.parse(child.stdin.read().toString()),{op:"eye",client,id,image,marks});
   child.stdout.write('{"ok":true}\n');
   assert((await sent).ok);
   const dup=gate.send(client,{op:"near",revision:2,cue:"room",ambient:true});
   child.stdout.write(JSON.stringify({ok:true,eyes})+"\n");
   await dup;
   assert(!(await gate.see(client,{id,image,marks})).ok);
   const final=gate.send(client,{op:"near",revision:2,cue:"room",ambient:true,lens:"quad-v1"});
   const proof="b".repeat(64);
   child.stdout.write(JSON.stringify({ok:true,eyes:{...eyes,phase:"used",proof,keepPhoto:true,image:"unsupported",marks}})+"\n");
   assert.deepEqual((await final).eyes,{...eyes,phase:"used",proof,keepPhoto:true});
   const previous={id,phase:"used",proof,keepPhoto:true};
   const next={...eyes,id:"b".repeat(24)};
   for(const record of [previous,{...previous,keepPhoto:"true"},{...previous,phase:"spent"},{...previous,proof:"bad"}]){
     const req=gate.send(client,{op:"near",revision:2,cue:"room",ambient:true,lens:"quad-v1"});
     child.stdout.write(JSON.stringify({ok:true,eyes:{...next,keepPhoto:true,previous:record}})+"\n");
     const view=(await req).eyes;
     assert(!("keepPhoto" in view));
     if(record===previous)assert.deepEqual(view.previous,previous);
     else assert(!("keepPhoto" in view.previous));
   }
 }finally{gate.close();}
});
