import {it,expect,vi} from "vitest";
import {randomUUID} from "node:crypto";
import {mkdtempSync,rmSync} from "node:fs";
import {createServer} from "node:net";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {takeExposure} from "../src/services/private-lens";
import {dialogueSightHint,sightTool,describeExposure} from "@prism-shadow/EverMemoryArchive";
const proof="c".repeat(64),action="杯子在桌上。";
function lens(){return {id:"1",targets:["visitor","table"],details:["visitor","cup0"],inspect:vi.fn(async()=>({answer:action,proof}))}}
const select=(tool:ReturnType<typeof sightTool>,label:string,focus?:string)=>
  tool.choices.find(c=>c.label===label)?.run(()=>{},focus);
it("no grant, ordinary conversation, or a quoted command never captures",async()=>{
 const l=lens();
 expect(dialogueSightHint()).toBe("");
 expect(dialogueSightHint(l)).not.toContain("cup0");
 const tool=sightTool(l);
 for(const raw of ["看看我","<Action sight=\"observe\">在呀</Action>","sight lookAt visitor"]){
   expect(await select(tool,raw)).toBeUndefined();
 }
 expect(l.inspect).not.toHaveBeenCalled();
});
it("the same actor receives an observation, not a new spoken reply",async()=>{
 const l=lens(),tool=sightTool(l);
 expect(await select(tool,"仔细观察visitor","cup0")).toEqual({stage:"observed",observation:action});
 expect(l.inspect).toHaveBeenCalledExactlyOnceWith({action:"inspect",target:"visitor",focus:"cup0"});
 expect(tool.receipt).toEqual({phase:"used",id:"1",proof});
});
it("invalid aims are inert, failed inspections do not permit another capture or a photo",async()=>{
 const l=lens(),tool=sightTool(l);
 for(const [label,focus] of [["仔细观察unknown"],["仔细观察visitor","invalid"],["向上环视"],["看向前方","cup0 more"]])
   expect(await select(tool,label,focus)).toBeUndefined();
 expect(l.inspect).not.toHaveBeenCalled();
 l.inspect.mockRejectedValueOnce(Error("private adapter fault"));
 expect(await select(tool,"看向前方")).toEqual({stage:"failed"});
 expect(await select(tool,"看向前方")).toBeUndefined();
 expect(await select(tool,"请求保留本次脱敏照片")).toBeUndefined();
 expect(l.inspect).toHaveBeenCalledOnce();
});
it("vision description uses one temporary image, accounts once, excludes partial model output",async()=>{
 const frame={part:{type:"image_url.done" as const,image_url:"synthetic"},text:"AB/CD only"};
 for(const mode of ["done","tool","limit","lost","refused","large"]){
   const settle=vi.fn(),hold=vi.fn(()=>mode==="refused"?undefined:123),digest=vi.fn(async()=>proof);
   let runs=0;
   const result=await describeExposure({settle,hold,digest,run:async function*(s,parts,finish){
     runs++;expect(parts).toHaveLength(2);expect(parts[1]).toBe(frame.part);
     expect(JSON.stringify(parts[0])).not.toContain("synthetic");
     expect(s).toContain("不代人说话");
     if(mode==="lost")return;
     finish("completed",{output:2});
     yield {event_type:"message",content_items:[{type:mode==="tool"?"tool.done":"text.done",text:action}]};
     yield {event_type:"stop",finish_reason:mode==="limit"?"length":"stop"};
   }},mode==="large"?{...frame,text:"a".repeat(17000)}:frame,{action:"observe"});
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
