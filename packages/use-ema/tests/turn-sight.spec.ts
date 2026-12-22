import {it,expect,vi} from "vitest";
import {randomUUID} from "node:crypto";
import {mkdtempSync,rmSync} from "node:fs";
import {createServer} from "node:net";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {takeExposure} from "../src/services/private-lens";
import {dialogueSightHint,finishWithSight,continueConversation} from "../src/services/turn-sight";
const proof="c".repeat(64),action='<Action skill="nod">我看见了。</Action>';
const directive='<Action sight="inspect" target="visitor" detail="cup0">还看不清。</Action>';
function lens(){return {id:"1",targets:["visitor","table"],details:["visitor","cup0"],inspect:vi.fn(async()=>({answer:action,proof}))}}
it("no grant, ordinary conversation, or a word about looking never captures",async()=>{
 const l=lens();
 expect(dialogueSightHint()).toBe("");
 expect(dialogueSightHint(l)).toContain("cup0");
 for(const raw of ['<Action>看看我</Action>','<Action skill="look">在呀</Action>','<Action>我想细看。</Action>']){
   expect((await finishWithSight(raw,l)).raw).toBe(raw);
 }
 expect(l.inspect).not.toHaveBeenCalled();
});
it("a voluntary aim resumes the same reply; the fallback is not spoken",async()=>{
 const l=lens();
 expect(await finishWithSight("<OS>test</OS>"+directive,l)).toEqual({raw:action,eyes:{phase:"used",id:"1",proof}});
 expect(l.inspect).toHaveBeenCalledExactlyOnceWith({action:"inspect",target:"visitor",focus:"cup0"});
});
it("invalid aims and second exposures never execute",async()=>{
 const l=lens();
 for(const raw of [directive.replace("visitor","anything"),directive.replace("cup0","unknown"),directive.replace("sight=",'sight="observe" sight=')]){
   expect((await finishWithSight(raw,l)).raw).toBe("<Action>还看不清。</Action>");
 }
 expect(l.inspect).not.toHaveBeenCalled();
 l.inspect.mockResolvedValueOnce({answer:directive,proof});
 expect((await finishWithSight(directive,l)).eyes?.phase).toBe("failed");
 expect(l.inspect).toHaveBeenCalledTimes(1);
});
it("closed or interrupted exposure keeps one natural fallback",async()=>{
 const l=lens();
 l.inspect.mockRejectedValueOnce(Error("internal"));
 expect(await finishWithSight(directive,l)).toEqual({raw:"<Action>还看不清。</Action>",eyes:{phase:"failed",id:"1"}});
});
it("vision continuation uses one temporary image, accounts once, excludes partial model output",async()=>{
 const frame={part:{type:"image_url.done" as const,image_url:"synthetic"},text:"AB/CD only"};
 for(const mode of ["done","tool","limit","lost","refused","large"]){
   const settle=vi.fn(),hold=vi.fn(()=>mode==="refused"?undefined:123),digest=vi.fn(async()=>proof);
   let runs=0;
   const result=await continueConversation({settle,hold,digest,run:async function*(s,parts,finish){
     runs++;expect(parts).toHaveLength(2);expect(parts[1]).toBe(frame.part);
     expect(JSON.stringify(parts[0])).not.toContain("synthetic");
     expect(s).toContain("actor");
     if(mode==="lost")return;
     finish("completed",{output:2});
     yield {event_type:"message",content_items:[{type:mode==="tool"?"tool.done":"text.done",text:action}]};
     yield {event_type:"stop",finish_reason:mode==="limit"?"length":"stop"};
   }},frame,{identity:mode==="large"?"a".repeat(17000):"actor",context:"context"},"test",{action:"observe"},[]);
   expect(runs).toBe(["large","refused"].includes(mode)?0:1);
   expect(settle).toHaveBeenCalledTimes(runs&&mode!=="lost"?1:0);
   if(mode==="done"){expect(result).toEqual({answer:action,proof});expect(digest).toHaveBeenCalledWith("synthetic","AB/CD only")}
   else expect(result).toBeUndefined();
 }
});
it("a real private socket carries only aim and one multi-buffer response",async()=>{
 const dir=mkdtempSync(join(tmpdir(),"ema-view-test-"));
 const path=process.platform==="win32"?"\\\\.\\pipe\\ema-view-"+randomUUID():join(dir,"frame");
 const sample="t".repeat(172000);
 let received="";
 const server=createServer(peer=>peer.on("data",part=>{
   received+=part;
   if(received.endsWith("\n"))peer.end(JSON.stringify({image:sample,marks:[]})+"\n")
 }));
 try{
   await new Promise<void>((ok,fail)=>server.once("error",fail).listen(path,ok));
   const choice={id:"id",action:"lookAt",target:"visitor"};
   expect(await takeExposure(path,"turn","actor",choice)).toEqual({image:sample,marks:[]});
   expect(JSON.parse(received)).toEqual({turn:"turn",actor:"actor",choice});
 }finally{server.close();rmSync(dir,{recursive:true,force:true})}
});
