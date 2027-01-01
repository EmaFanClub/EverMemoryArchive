import {it,expect,afterEach,vi} from 'vitest';
import * as fs from 'node:fs';
import {tmpdir} from 'node:os';
import {basename,join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {chatStore} from '@prism-shadow/EverMemoryArchive/actors/chat-session';
import {turnKey,turnReceipt} from '@prism-shadow/EverMemoryArchive/actors/turn-receipts';
const roots:string[]=[];
function make(){
 const dir=fs.mkdtempSync(join(tmpdir(),'ema-delivery-'));roots.push(dir);
 const store=chatStore(dir), personaId=basename(dir), at=new Date().toISOString();
 const seed=()=>({personaId,agentId:"test",title:"test",updatedAt:at,messages:[]});
 const pair=(key:string,say:string)=>[
   {id:"msg_u_"+key,role:"user" as const,speaker:"player",at,text:"question"},
   {id:"msg_c_"+key,role:"companion" as const,speaker:personaId,at,text:say},
 ];
 const read=({pair}:ReturnType<typeof store.turn>)=>pair?.[1].text;
 const save=(key:string,say:string)=>{
   store.update(seed(),log=>{log.messages.push(...pair(key,say));return "commit";},key);
   return {say};
 };
 return {dir,store,id:randomUUID(),read,save,pair,seed};
}
afterEach(()=>{for(const dir of roots.splice(0))fs.rmSync(dir,{recursive:true,force:true});});
it('claim before model; no duplicate even when first response is dropped; never replay side effects',async()=>{
 const {dir,store,read,save,id,seed}=make();
 const recover=vi.spyOn(store,"recover");
 let count=0,finish!:()=>void;
 const wait=new Promise<void>(done=>{finish=done;});
 const run=async(k:string)=>{count++;await wait;const reply={say:"answer",motion:"nod",voiceId:"not replayed"};save(k,reply.say);return reply;};
 const send=(w?:string)=>turnReceipt(store,"garden",id,w,read,run);
 expect(await send()).toEqual({state:"missing"});
 expect(recover).not.toHaveBeenCalled();
 expect(fs.readdirSync(dir)).toHaveLength(0);
 const pending=send("question");
 expect((await send()).state).toBe("working");
 expect(recover).not.toHaveBeenCalled(); // The claiming transaction handles a hot journal.
 expect((await send("question")).state).toBe("working");
 expect((await send("edited")).state).toBe("conflict");
 finish();expect(await pending).toMatchObject({state:"done",recovered:false});
 expect(await send("question")).toEqual({state:"done",say:"answer",recovered:true});
 expect(await send()).toEqual({state:"done",say:"answer",recovered:true});
 const db=new DatabaseSync(store.file,{readOnly:true});
 try{expect(JSON.stringify(db.prepare("SELECT * FROM receipts").all())).not.toMatch(/question|answer|motion/);}
 finally{db.close();}
 store.reset({...seed(),resetId:randomUUID()});
 expect((await send("question")).state).toBe("retired");expect(count).toBe(1);
});
it('atomic session wins even if ancillary hooks fail; other persona/project and reset isolated',async()=>{
 const {store,read,save,id}=make();
 const run=async(k:string)=>{save(k,"saved");throw Error("ancillary");};
 expect(await turnReceipt(store,"a",id,"sample",read,run)).toEqual({state:"done",say:"saved",recovered:true});
 expect(store.receipt(turnKey("a",id))?.phase).toBe("done");
 expect((await turnReceipt(store,"b",id,undefined,read,run)).state).toBe("missing");
 expect((await turnReceipt(make().store,"a",id,undefined,()=>undefined,run)).state).toBe("missing");
 expect((await turnReceipt(store,"a","../x","text",read,run)).state).toBe("invalid");
});
it("recovers a committed gesture without replaying the motion or inventing speech",async()=>{
 const {store,read,save,id}=make();let calls=0;
 const send=()=>turnReceipt(store,"garden",id,"点一下头就好",read,async key=>{
   calls++;save(key,"");return {say:"",motion:{skill:"nod"}};
 });
 expect(await send()).toEqual({state:"done",recovered:false,say:"",motion:{skill:"nod"}});
 expect(await send()).toEqual({state:"done",recovered:true,say:""});
 expect(calls).toBe(1);
});
it("recovers the reply and WebUI transcript from one transaction",async()=>{
 const {store,read,save,id}=make();
 await turnReceipt(store,"webui:p",id,"q",read,key=>Promise.resolve(save(key,"a")));
 const repeat=vi.fn(), exec=vi.spyOn(DatabaseSync.prototype,"exec");
 try{
   const outcome=await turnReceipt(store,"webui:p",id,"q",snapshot=>{
     expect(snapshot.pair?.[1]).toBe(snapshot.chat?.messages[1]);
     return read(snapshot);
   },repeat,"chat");
   expect(outcome).toEqual({state:"done",recovered:true,say:"a"});
   expect(exec.mock.calls.filter(([sql])=>sql.includes("BEGIN"))).toHaveLength(1);
   expect(repeat).not.toHaveBeenCalled();
 }finally{exec.mockRestore();}
});
it('do not re-invoke failed work or steal a stale claim after a worker crash',async()=>{
 const {store,read,id}=make();let count=0;
 const call=()=>turnReceipt(store,"garden",id,"text",read,async()=>{count++;throw Error("timed out");});
 expect((await call()).state).toBe("failed");
 expect((await call()).state).toBe("failed");
 const db=new DatabaseSync(store.file);
 try{db.exec("UPDATE receipts SET phase='claimed',at=1");}finally{db.close();}
 expect((await call()).state).toBe("uncertain");
 expect(count).toBe(1);
});
it("keeps ten distinct claims in one file; probes, replay and conflicts never write",async()=>{
 const {dir,store,read,save}=make(), ids=Array.from({length:10},()=>randomUUID());
 let calls=0;
 const send=(id:string,words?:string)=>turnReceipt(store,"garden",id,words,read,async key=>{
   calls++;return save(key,"answer");
 });
 for(const id of ids)expect(await send(id,"question")).toMatchObject({recovered:false});
 const bytes=fs.readFileSync(store.file);
 for(const id of ids){
   expect(await send(id)).toMatchObject({recovered:true});
   expect(await send(id,"question")).toMatchObject({recovered:true});
   expect((await send(id,"edited")).state).toBe("conflict");
 }
 expect((await send(randomUUID())).state).toBe("missing");
 expect(fs.readFileSync(store.file).equals(bytes)).toBe(true);
 expect(fs.readdirSync(dir)).toEqual([basename(store.file)]);
 const db=new DatabaseSync(store.file,{readOnly:true});
 try{expect(db.prepare("SELECT COUNT(*) AS n FROM receipts WHERE phase='done'").get()?.n).toBe(10);}
 finally{db.close();}
 expect(calls).toBe(10);
});
it("claims in one transaction; a competing worker sees the claim and no lock spans execution",async()=>{
 const {dir,store,id,read,save,seed}=make(), peer=chatStore(dir);
 store.update(seed(),()=>"write");
 let calls=0,release!:()=>void;
 const wait=new Promise<void>(done=>{release=done;});
 const run=async(key:string)=>{calls++;await wait;return save(key,"ok");};
 expect((await turnReceipt(peer,"garden",id,undefined,read,run)).state).toBe("missing");
 const exec=vi.spyOn(DatabaseSync.prototype,"exec");
 const winner=turnReceipt(store,"garden",id,"same",read,run);
 const starts=exec.mock.calls.filter(([sql])=>sql.includes("BEGIN"));
 exec.mockRestore();
 expect(starts).toHaveLength(1);
 const db=new DatabaseSync(store.file);
 // A live local actor can be queued longer than the crash-detection timeout.
 try{db.exec("BEGIN IMMEDIATE; UPDATE receipts SET at=1; COMMIT");}finally{db.close();}
 expect((await turnReceipt(peer,"garden",id,"same",read,run)).state).toBe("working");
 release();expect(await winner).toMatchObject({state:"done",recovered:false});
 expect(calls).toBe(1);
});
it("rejects different words if a competing send commits between a probe and a claim",async()=>{
 const {dir,store,id,read,save}=make(), peer=chatStore(dir), retrySend=vi.fn();
 expect((await turnReceipt(peer,"garden",id,undefined,read,retrySend)).state).toBe("missing");
 const winner=turnReceipt(store,"garden",id,"first",read,async k=>save(k,"private"));
 const retry=turnReceipt(peer,"garden",id,"edited",read,retrySend);
 expect(await retry).toEqual({state:"conflict"});
 expect(retrySend).not.toHaveBeenCalled();
 expect(await winner).toMatchObject({state:"done",recovered:false});
});
it("keeps pre-existing pairs and legacy files read-only, even after new sends",async()=>{
 const {dir,store,id,read,save,pair,seed}=make(), key=turnKey("garden",id);
 let calls=0;
 const send=(words?:string,nonce:string=id)=>turnReceipt(store,"garden",nonce,words,read,async k=>{
   calls++;return save(k,"new");
 });
 const old=join(dir,"chat-session.json");
 fs.writeFileSync(old,JSON.stringify({...seed(),messages:pair(key,"old")}));
 expect(await send("old")).toMatchObject({recovered:true,say:"old"});
 expect(fs.readdirSync(dir)).toEqual(["chat-session.json"]);
 const fp=createHash("sha256").update(JSON.stringify([key,"old"])).digest("hex");
 const path=join(dir,".turns",key), raw=JSON.stringify({fp,at:1,phase:"done"});
 fs.mkdirSync(join(dir,".turns"));fs.writeFileSync(path,raw);
 expect(await send()).toMatchObject({recovered:true,say:"old"});
 expect((await send("edit")).state).toBe("conflict");
 fs.writeFileSync(old,JSON.stringify(seed()));
 expect((await send("old")).state).toBe("retired");
 expect(fs.existsSync(store.file)).toBe(false);
 await send("new",randomUUID());
 expect((await send("old")).state).toBe("retired");
 expect(fs.readFileSync(path,"utf8")).toBe(raw);
 expect(calls).toBe(1);
});
it("never executes on a busy or damaged journal or unreadable legacy receipt",async()=>{
 const {store,id,read,save}=make();let calls=0;
 const send=(nonce:string)=>turnReceipt(store,"garden",nonce,"text",read,async key=>{calls++;return save(key,"ok");});
 await send(id);
 const db=new DatabaseSync(store.file);
 try{
   db.exec("BEGIN IMMEDIATE");
   expect((await send(randomUUID())).state).toBe("uncertain");
 }finally{db.close();}
 const legacy=make();
 fs.mkdirSync(join(legacy.dir,".turns"));
 fs.writeFileSync(join(legacy.dir,".turns",turnKey("garden",id)),"{");
 expect((await turnReceipt(legacy.store,"garden",id,"text",legacy.read,async()=>{calls++;return {say:"no"};})).state).toBe("uncertain");
 expect(fs.existsSync(legacy.store.file)).toBe(false);
 for(const bytes of ["broken",""]){
   fs.writeFileSync(store.file,bytes);
   expect((await send(randomUUID())).state).toBe("uncertain");
   expect(fs.readFileSync(store.file,"utf8")).toBe(bytes);
 }
 expect(calls).toBe(1);
});
