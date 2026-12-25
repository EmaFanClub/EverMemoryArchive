import { afterEach, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createUseEmaRoutes } from "../src/routes.js";
import { getPersonaChatState, parseCompanionChatReply, resetPersonaChatState, writeChatSessionAtomic } from "../src/services/chat-session.js";

const roots:string[]=[];
afterEach(()=>{for(const dir of roots.splice(0))rmSync(dir,{recursive:true,force:true});});
function fixture(){
  const root=mkdtempSync(join(tmpdir(),"ema-archive-"));
  roots.push(root);
  const id="sample", personasDir=join(root,"personas"), dir=join(personasDir,id);
  mkdirSync(dir,{recursive:true});
  writeFileSync(join(dir,"persona.toml"),'[persona]\nid="sample"\n');
  const app=createUseEmaRoutes({appDataDir:root,configPath:join(root,"config.toml"),personasDir});
  const url="/api/plugins/@penguinharness/use-ema/persona/chat";
  const get=()=>app.request(url+"?id="+id);
  const post=(patch:object)=>app.request(url,{method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({id,...patch})});
  return {id,dir,get,post,personasDir,file:join(dir,"chat-session.json"), read:()=>getPersonaChatState(id,personasDir)};
}
describe("archive safety",()=>{
  it("keeps incomplete and quoted private annotations out of speech and memory", () => {
    expect(parseCompanionChatReply("<OS>private", {allowSilent:true})).toEqual({os:"", action:"", text:""});
    expect(parseCompanionChatReply("<Action>嗯</Action><OS>quote</OS>")).toEqual({os:"", action:"", text:"嗯"});
    expect(parseCompanionChatReply("<OS>想想</OS><Action>（招手）「晚上好」</Action>"))
      .toEqual({os:"想想", action:"招手", text:"晚上好"});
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
