import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createUseEmaRoutes } from "../src/routes.js";
import type { WorkbenchHost } from "../src/shared.js";
import { publicSpeech, splitActorText } from "@prism-shadow/EverMemoryArchive";
import { getPersonaChatState, resetPersonaChatState, writeChatSessionAtomic } from "../src/services/chat-session.js";
import { turnKey } from "../src/services/turn-receipts.js";

const roots:string[]=[];
afterEach(()=>{for(const dir of roots.splice(0))rmSync(dir,{recursive:true,force:true});});
function fixture(host?:WorkbenchHost){
  const root=mkdtempSync(join(tmpdir(),"ema-archive-"));
  roots.push(root);
  const id="sample", personasDir=join(root,"personas"), dir=join(personasDir,id);
  mkdirSync(dir,{recursive:true});
  writeFileSync(join(dir,"persona.toml"),'[persona]\nid="sample"\n');
  const app=createUseEmaRoutes({host,appDataDir:root,configPath:join(root,"config.toml"),personasDir});
  const url="/api/plugins/@penguinharness/use-ema/persona/chat";
  const get=()=>app.request(url+"?id="+id);
  const post=(patch:object,suffix="")=>app.request(url+suffix,{method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({id,...patch})});
  return {id,dir,get,post,personasDir,file:join(dir,"chat-session.json"), read:()=>getPersonaChatState(id,personasDir)};
}
describe("archive safety",()=>{
  it("keeps a text-only Room turn distinct from the same WebUI words and runs it only once",async()=>{
    let calls=0;
    const f=fixture({
      async createSession(){return {sessionId:"local"};},
      async run(sessionId){calls++;return {sessionId,queued:true};},
      async sessionResult(){return {status:"completed",text:"",error:null};},
    });
    const message="调暗些",projectId="default_project",turnId=randomUUID();
    const request={message,projectId,turnId,op:"send",world:"webui",channel:"webui:chat"};
    expect((await f.post({message,projectId,world:"hd0",channel:"hd0:room",fromRoom:true})).status).toBe(200);
    expect(await (await f.post(request,"/receipt")).json()).toMatchObject({state:"done",recovered:false,say:""});
    expect(await (await f.post(request,"/receipt")).json()).toEqual({state:"done",recovered:true,say:"",turnId,version:1});
    const rows=f.read().messages.filter(m=>m.id!=="msg_greeting_1");
    expect(rows.map(m=>[m.world,m.channel])).toEqual([
      ["webui","webui:chat"],["webui","webui:chat"],["hd0","hd0:room"],["hd0","hd0:room"],
    ]);
    expect(calls).toBe(2);
  });
  it("recovers only matching Room or legacy pairs under the original key, without executing a turn",async()=>{
    const f=fixture(),projectId="default_project",turnId=randomUUID();
    const key=turnKey("studio:"+projectId,turnId),message="调暗些";
    const room={world:"hd0",channel:"hd0:room"},old={world:"studio",channel:"studio:chat"};
    const web={world:"webui",channel:"webui:chat"},qq={world:"qqbot",channel:"qqbot:group"};
    const receipt=async(op:string)=>(await f.post({...room,projectId,turnId,op,message},"/receipt")).json();
    for(const [input,reply,say] of [[room,room,""],[old,old,"旧答复"],[web,web],[qq,qq],[room,old],[old,room]] as const){
      const raw=JSON.stringify({personaId:f.id,messages:[
        {...qq,id:"msg_u_"+key,role:"user",text:"unrelated"},
        {...input,id:"msg_u_"+key,role:"user",speaker:"player",senderId:"player",text:message},
        {...reply,id:"msg_c_"+key,role:"companion",speaker:f.id,text:say??"private",os:"private"},
      ]});
      writeFileSync(f.file,raw);
      const result=await receipt("status");
      if(say!==undefined){
        expect(result).toEqual({state:"done",say,recovered:true,turnId,version:1});
        expect(await receipt("send")).toEqual(result);
      }else expect(result).toMatchObject({state:"missing"});
      expect(readFileSync(f.file,"utf8")).toBe(raw);
      expect(existsSync(join(f.dir,".turns"))).toBe(false);
    }
  });
  it("keeps incomplete and quoted private annotations out of speech and memory", () => {
    expect(publicSpeech("<OS>private")).toBe("");
    expect(publicSpeech("<Action>嗯</Action><OS>quote</OS>")).toBe("嗯");
    expect(publicSpeech("<OS>想想</OS><Action>（招手）「晚上好」</Action>")).toBe("（招手）「晚上好」");
    expect(publicSpeech("请看 <Action> 或 <oscar>，2 < 4。")).toBe("请看 <Action> 或 <oscar>，2 < 4。");
    expect(splitActorText("<OS>想想</OS><Action>有 &amp; 号</Action>")).toEqual({
      latentOS:"想想", speech:"有 & 号", paired:true,
    });
    expect(splitActorText("<Action>嗯</Action><OS>quote</OS>").latentOS).toBe("");
    expect(publicSpeech("<!DOCTYPE x><OS>private</OS>")).toBe("");
  });
  it("serves the first greeting without creating a file; commits once on write",async()=>{
    const f=fixture();
    writeFileSync(join(f.dir, "training-sessions.json"), "{invalid gallery");
    expect((await f.get()).status).toBe(200);
    const first=f.read(), competing=f.read();
    expect(first.messages[0].id).toBe("msg_greeting_1");
    expect(existsSync(f.file)).toBe(false);
    writeChatSessionAtomic(f.dir,first);
    expect(f.read()).toEqual(first);
    expect(()=>writeChatSessionAtomic(f.dir,competing)).toThrow();
    const old=f.read(), current=f.read();
    current.title="new";
    writeChatSessionAtomic(f.dir,current);
    expect(()=>writeChatSessionAtomic(f.dir,old)).toThrow();
    expect(f.read().title).toBe("new");
    expect(readdirSync(f.dir).some(n=>n.endsWith(".tmp"))).toBe(false);
    expect(resetPersonaChatState(f.id,f.personasDir).messages).toHaveLength(1);
  });
  it.each(['{"messages":["secret"', '{"personaId":"sample","messages":"secret"}',
           '{"personaId":"other","messages":[]}', '{"personaId":"sample","messages":[null]}'])(
    "GET, send and reset fail closed without echoing or overwriting damaged history (%#)",async raw=>{
      const f=fixture();
      writeFileSync(f.file,raw);
      for(const res of [await f.get(),await f.post({message:"fixture"}),await f.post({reset:true})]){
        expect(res.status).toBe(409);
        expect(await res.text()).not.toContain("secret");
        expect(readFileSync(f.file,"utf8")).toBe(raw);
      }
    });
  it("rejects a reply from before a reset even when the persona directory did not change",()=>{
    const f=fixture();
    const started=f.read();
    resetPersonaChatState(f.id,f.personasDir);
    expect(()=>getPersonaChatState(f.id,f.personasDir,started)).toThrow();
    const next=f.read();
    resetPersonaChatState(f.id,f.personasDir);
    expect(()=>getPersonaChatState(f.id,f.personasDir,next)).toThrow();
    expect(f.read().messages).toHaveLength(1);
  });
  it("does not treat unavailable storage as first use",async()=>{
    const f=fixture();mkdirSync(f.file);
    expect((await f.get()).status).toBe(503);
    expect(()=>f.read()).toThrow();
    expect(readdirSync(f.file)).toEqual([]);
  });
});
