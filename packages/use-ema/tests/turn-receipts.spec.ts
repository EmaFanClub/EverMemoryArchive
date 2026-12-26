import {it,expect,afterEach} from 'vitest';
import * as fs from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {turnKey,turnReceipt} from '../src/services/turn-receipts.js';
const roots:string[]=[];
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
 expect(fs.readFileSync(join(dir,'.turns',turnKey('garden',id)),'utf8')).not.toMatch(/question|answer|motion/);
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
 const p=join(dir,'.turns',turnKey('garden',id)),rec=JSON.parse(fs.readFileSync(p,'utf8'));
 fs.writeFileSync(p,JSON.stringify({...rec,phase:"claimed",at:1}));
 expect((await call()).state).toBe("uncertain");
 expect(count).toBe(1);
});