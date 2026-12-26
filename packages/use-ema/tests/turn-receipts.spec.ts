import {it,expect,afterEach} from 'vitest';
import * as fs from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {turnKey,turnReceipt} from '../src/services/turn-receipts.js';
const roots:string[]=[];
const store=(dir:string)=>join(dir,'.turns','receipts.sqlite');
function make(){
 const dir=fs.mkdtempSync(join(tmpdir(),'ema-delivery-'));roots.push(dir);
 const rows=new Map<string,{say:string}>();
 const read=(key:string)=>rows.get(key);
 const id=randomUUID();
 return {dir,rows,read,id};
}
afterEach(()=>{for(const dir of roots.splice(0))fs.rmSync(dir,{recursive:true,force:true});});
it('claim before model; no duplicate even when first response is dropped; never replay side effects',async()=>{
 const {dir,rows,read,id}=make();
 let count=0,finish!:()=>void;
 const wait=new Promise<void>(done=>{finish=done;});
 const run=async(k:string)=>{count++;await wait;const reply={say:"answer",motion:"nod",voiceId:"not replayed"};rows.set(k,reply);return reply;};
 const send=(w?:string)=>turnReceipt(dir,"garden",id,w,read,run);
 expect(await send()).toEqual({state:"missing"});
 expect(fs.readdirSync(dir)).toHaveLength(0);
 const pending=send("question");
 expect((await send()).state).toBe("working");
 expect((await send("question")).state).toBe("working");
 expect((await send("edited")).state).toBe("conflict");
 finish();expect(await pending).toMatchObject({state:"done",recovered:false});
 expect(await send("question")).toEqual({state:"done",say:"answer",recovered:true});
 expect(await send()).toEqual({state:"done",say:"answer",recovered:true});
 expect(fs.readFileSync(store(dir),'utf8')).not.toMatch(/question|answer|motion/);
 rows.clear();expect((await send("question")).state).toBe("retired");expect(count).toBe(1);
});
it('atomic session wins even if ancillary hooks fail; other persona/project and reset isolated',async()=>{
 const {dir,rows,read,id}=make();
 const run=async(k:string)=>{rows.set(k,{say:"saved"});throw Error("ancillary");};
 expect(await turnReceipt(dir,"a",id,"sample",read,run)).toEqual({state:"done",say:"saved",recovered:true});
 expect((await turnReceipt(dir,"b",id,undefined,read,run)).state).toBe("missing");
 expect((await turnReceipt(make().dir,"a",id,undefined,()=>undefined,run)).state).toBe("missing");
 expect((await turnReceipt(dir,"a","../x","text",read,run)).state).toBe("invalid");
});
it("recovers a committed gesture without replaying the motion or inventing speech",async()=>{
 const {dir,rows,read,id}=make();let calls=0;
 const send=()=>turnReceipt(dir,"garden",id,"点一下头就好",read,async key=>{
   calls++;rows.set(key,{say:""});return {say:"",motion:{skill:"nod"}};
 });
 expect(await send()).toEqual({state:"done",recovered:false,say:"",motion:{skill:"nod"}});
 expect(await send()).toEqual({state:"done",recovered:true,say:""});
 expect(calls).toBe(1);
});
it('do not re-invoke failed work or steal a stale claim after a worker crash',async()=>{
 const {dir,read,id}=make();let count=0;
 const call=()=>turnReceipt(dir,"garden",id,"text",read,async()=>{count++;throw Error("timed out");});
 expect((await call()).state).toBe("failed");
 expect((await call()).state).toBe("failed");
 const db=new DatabaseSync(store(dir));
 try{db.exec("UPDATE receipts SET phase='claimed',at=1");}finally{db.close();}
 expect((await call()).state).toBe("uncertain");
 expect(count).toBe(1);
});
it("keeps ten distinct claims in one file; probes, replay and conflicts never write",async()=>{
 const {dir,rows,read}=make(), ids=Array.from({length:10},()=>randomUUID());
 let calls=0;
 const send=(id:string,words?:string)=>turnReceipt(dir,"garden",id,words,read,async key=>{
   calls++;rows.set(key,{say:"answer"});return {say:"answer"};
 });
 for(const id of ids)expect(await send(id,"question")).toMatchObject({recovered:false});
 const bytes=fs.readFileSync(store(dir));
 for(const id of ids){
   expect(await send(id)).toMatchObject({recovered:true});
   expect(await send(id,"question")).toMatchObject({recovered:true});
   expect((await send(id,"edited")).state).toBe("conflict");
 }
 expect((await send(randomUUID())).state).toBe("missing");
 expect(fs.readFileSync(store(dir)).equals(bytes)).toBe(true);
 expect(fs.readdirSync(join(dir,".turns"))).toEqual(["receipts.sqlite"]);
 const db=new DatabaseSync(store(dir),{readOnly:true});
 try{expect(db.prepare("SELECT COUNT(*) AS n FROM receipts WHERE phase='done'").get()?.n).toBe(10);}
 finally{db.close();}
 expect(calls).toBe(10);
});
it("a competing claim between lookup and insert wins; no lock spans execution",async()=>{
 const {dir,id,rows,read}=make();
 let calls=0,winner:Promise<unknown>|undefined,release!:()=>void;
 const wait=new Promise<void>(done=>{release=done;});
 const run=async(key:string)=>{calls++;await wait;rows.set(key,{say:"ok"});return {say:"ok"};};
 const race=(key:string)=>{
   winner??=turnReceipt(dir,"garden",id,"same",read,run);
   return read(key);
 };
 const other=turnReceipt(dir,"garden",id,"same",race,run);
 expect((await other).state).toBe("working");
 const db=new DatabaseSync(store(dir));
 try{db.exec("BEGIN IMMEDIATE; ROLLBACK");}finally{db.close();}
 release();expect(await winner).toMatchObject({state:"done",recovered:false});
 expect(calls).toBe(1);
});
it("keeps pre-existing pairs and legacy files read-only, even after new sends",async()=>{
 const {dir,id,rows,read}=make(), key=turnKey("garden",id);
 let calls=0;
 const send=(words?:string,nonce:string=id)=>turnReceipt(dir,"garden",nonce,words,read,async k=>{
   calls++;rows.set(k,{say:"new"});return {say:"new"};
 });
 rows.set(key,{say:"old"});
 expect(await send("old")).toMatchObject({recovered:true,say:"old"});
 expect(fs.readdirSync(dir)).toEqual([]);
 const fp=createHash("sha256").update(JSON.stringify([key,"old"])).digest("hex");
 const path=join(dir,".turns",key), raw=JSON.stringify({fp,at:1,phase:"done"});
 fs.mkdirSync(join(dir,".turns"));fs.writeFileSync(path,raw);
 expect(await send()).toMatchObject({recovered:true,say:"old"});
 expect((await send("edit")).state).toBe("conflict");
 rows.clear();
 expect((await send("old")).state).toBe("retired");
 expect(fs.existsSync(store(dir))).toBe(false);
 await send("new",randomUUID());
 expect((await send("old")).state).toBe("retired");
 expect(fs.readFileSync(path,"utf8")).toBe(raw);
 expect(calls).toBe(1);
});
it("never executes on a busy or damaged journal or unreadable legacy receipt",async()=>{
 const {dir,id,read}=make();let calls=0;
 const send=(nonce:string)=>turnReceipt(dir,"garden",nonce,"text",read,async()=>{calls++;return {say:"ok"};});
 await send(id);
 const db=new DatabaseSync(store(dir));
 try{
   db.exec("BEGIN IMMEDIATE");
   expect((await send(randomUUID())).state).toBe("uncertain");
 }finally{db.close();}
 fs.writeFileSync(join(dir,".turns",turnKey("garden",id)),"{");
 expect((await send(id)).state).toBe("uncertain");
 for(const bytes of ["broken",""]){
   fs.writeFileSync(store(dir),bytes);
   expect((await send(randomUUID())).state).toBe("uncertain");
   expect(fs.readFileSync(store(dir),"utf8")).toBe(bytes);
 }
 expect(calls).toBe(1);
});
