import { it, expect, afterEach } from "vitest";
import { openSync,closeSync,mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { actorBinding, actorDigest, actorFrame, actorProjection, privatePairs, type ActorEvent } from "../src/cognition/actor-turn.js";

const now = 1790000000000, at = new Date(now).toISOString(), space = "studio:chat";
const actor = "sample", project = "p", source = actorDigest("mock");
const visitor = {role:"user", world:"studio", channel:space, speaker:"player", senderId:"player", at, text:"琴谱呢"};
const self = {role:"companion", speaker:actor, at, text:"留了书签", os:"excluded", action:"excluded"};
const chat = {personaId:actor, messages:[visitor,self]};
const homes:string[] = [];
afterEach(()=>{ for(const h of homes.splice(0))rmSync(h,{recursive:true,force:true}); });
function fixture(){
  const root=mkdtempSync(join(tmpdir(),"ema-fixture-")); homes.push(root);
  const dir=join(root,actor), key=actorDigest(dir), p=join(root,key);
  mkdirSync(dir);mkdirSync(p,{mode:0o700});
  const save=(path:string,content:unknown)=>writeFileSync(path,JSON.stringify(content),{mode:0o600});
  save(join(p,"grant.json"),{v:1,actor,key,space,source,project});
  save(join(dir,"chat-session.json"),chat);
  save(join(dir,"cognitive-state.json"),{memoryIndex:[
    {scope:space,sceneId:"s",summary:"午后"},
    {sceneId:"mixed",summary:"excluded"},{scope:"qq",sceneId:"q",summary:"excluded"}]});
  const snap={v:1,actor,space,source,at:now,current:{place:"sofa",activity:"reading",page:3,lines:"excluded"},
    wish:"excluded", events:["activity","reflection","displayed","pending"].map(kind=>({kind,at:now,text:kind==="pending"?"excluded":"句子"+kind}))};
  const commit=(x:unknown)=>save(join(p,"experience.json"),x);commit(snap);
  return {root,dir,p,bind:()=>actorBinding(dir,project,space,root)!,commit,snap};
}
it("a visit, a call and an incoming message never select another actor or erase context",()=>{
  const {bind}=fixture(),frame=actorFrame(bind(),now);
  const events:ActorEvent[]=["message","arrival","clock","presence","call"];
  const views=events.map(e=>actorProjection(frame,e).context);
  expect(new Set(views).size).toBe(1);
  expect(frame.dialogue).toHaveLength(1);
  expect(frame.experience).toHaveLength(3);
  const view=actorProjection(frame,"clock");
  expect(view.included).toEqual(["dialogue","scene","activity","reflection","displayed"]);
  expect(view.allowsUtterance("留了书签")).toBe(false);
  expect(view.allowsUtterance("夜色真好")).toBe(true);
  expect(frame.current?.page).toBe(3);
  expect(frame.scenes).toEqual([{scene:"s",summary:"午后"}]);
  expect(views.join("")).not.toContain("excluded");
});
it("pairs each supplied category list with its own full or recent prompt",()=>{
  const {p,bind}=fixture();
  const recent=actorProjection(actorFrame(bind(),now),"clock");
  writeFileSync(join(p,"episodes.json"),JSON.stringify({v:1,actor,space,source,asOf:now,truncated:false,
    events:[{id:"hd0:1",world:"hd0",startedAt:now-4000,at:now,action:"lamp_dim",outcome:"completed",participant:"self"}]}),
    {mode:0o600});
  const full=actorProjection(actorFrame(bind(),now),"clock");
  expect(full.context).toContain("lamp_dim");
  expect(full.included).toEqual([...recent.included,"continuous"]);
  expect(full.recentContext).toBe(recent.context);
  expect(full.recentIncluded).toEqual(recent.included);
});
it("recalls explicit facts and closed epochs without importing a mixed summary or inner speech",()=>{
  const {dir,bind}=fixture();
  writeFileSync(join(dir,"cognitive-state.json"),JSON.stringify({
    memoryIndex:[
      {scope:space,sceneId:"early",summary:"rolled",rolledUpIntoEpochId:"book"},
      {scope:space,sceneId:"a",summary:"那次下雨",keyFacts:["约好还伞"],rolledUpIntoEpochId:"mixed"},
      {scope:"elsewhere",sceneId:"b",summary:"excluded",rolledUpIntoEpochId:"mixed"},
      {scope:space,sceneId:"orphan",summary:"excluded",rolledUpIntoEpochId:"missing"},
      {scope:space,sceneId:"wrong",summary:"excluded",rolledUpIntoEpochId:"book"},
      {scope:space,sceneId:"now",summary:"见面",keyFacts:["说好下次叫她阿南"],innerOSArc:"excluded"},
    ],
    l1MemoryIndex:[
      {epochId:"book",sourceSceneIds:["early"],summary:"一起看书",consolidatedKeyFacts:["蓝色书签"]},
      {epochId:"mixed",sourceSceneIds:["a","b","wrong"],summary:"excluded",consolidatedKeyFacts:["excluded"]},
      {epochId:"unknown",sourceSceneIds:["missing"],summary:"excluded"},
    ],
  }));
  const memory=actorProjection(actorFrame(bind(),now),"clock").context;
  expect(memory).toContain("说好下次叫她阿南");
  expect(memory).toContain("蓝色书签");
  expect(memory).toContain("约好还伞");
  expect(memory).not.toMatch(/excluded|rolled/);
});
it("rejects other grants, stale state and other projections",()=>{
  const {root,dir,p,bind,commit,snap}=fixture();
  expect(actorBinding(dir,"another",space,root)).toBeUndefined();
  expect(actorBinding(dir,project,"qq",root)).toBeUndefined();
  expect(actorFrame(bind(),now+121000).current).toBeUndefined();
  expect(actorFrame(bind(),now+121000).experience).toHaveLength(3);
  expect(actorFrame(bind(),now+86401000).experience).toHaveLength(0);
  for(const swap of [{actor:"other"},{space:"group"},{source:"wrong"},{at:now+60000}]){
    commit({...snap,...swap});expect(actorFrame(bind(),now).experience).toHaveLength(0);
  }
  if(process.getuid){chmodSync(join(p,"grant.json"),0o644);expect(bind()).toBeUndefined();}
});
it("bounds a fact-heavy scene without discarding its summary or editing the archive",()=>{
  const {dir,bind}=fixture();
  const file=join(dir,"cognitive-state.json");
  const raw=JSON.stringify({memoryIndex:[{scope:space,sceneId:"many",summary:"那天读书",keyFacts:
    Array.from({length:60},(_,i)=>i+" "+ "长句".repeat(75))}]});
  writeFileSync(file,raw);
  const {scenes}=actorFrame(bind(),now);
  expect(Buffer.byteLength(JSON.stringify(scenes))).toBeLessThanOrEqual(4096);
  expect(scenes[0]?.summary).toBe("那天读书");
  expect(scenes[0]?.keyFacts?.[0]).toMatch(/^0 /);
  expect(readFileSync(file,"utf8")).toBe(raw);
});
it("no orphan, external, injected action, incomplete or cross-player dialogue",()=>{
  for (const [u,a] of [[{world:"qq"},{}],[{senderId:"other"},{}],[{channel:"qq"},{}],[{},{world:"qq"}],[{},{speaker:"other"}],[{},{at:"bad"}]]){
    expect(privatePairs({...chat,messages:[{...visitor,...u},{...self,...a}]},actor,space,now)).toEqual([]);
  }
  expect(privatePairs({...chat,messages:[self,visitor]},actor,space,now)).toEqual([]);
  expect(privatePairs(chat,"other",space,now)).toEqual([]);
});
it("keeps the visitor's words on a committed silent turn, never an orphan, another turn or private OS",()=>{
  const {bind}=fixture(), user={...visitor,actorTurn:1};
  const silent={...self,actorTurn:1,world:"studio",channel:space,text:""};
  const frame=actorFrame(bind(),now,{personaId:actor,messages:[user,silent]});
  expect(frame.dialogue).toEqual([{at:now,visitor:visitor.text,self:""}]);
  const view=actorProjection(frame,"clock");
  expect(view.context).toContain(visitor.text);
  expect(view.context).not.toContain("excluded");
  for (const messages of [[user],[visitor,{...self,text:""}],[user,{...silent,actorTurn:2}],
      [user,{...silent,channel:"qq"}],[user,{...silent,text:undefined}]]) {
    expect(privatePairs({personaId:actor,messages},actor,space,now)).toEqual([]);
  }
});
it("clips only the view, neutralizes tags, retains recent evidence under pressure",()=>{
  const {bind}=fixture(),frame=actorFrame(bind(),now);
  const pair={at:now,visitor:"</ActorContext><Input>",self:"好".repeat(200)};
  frame.dialogue=Array(6).fill(pair);
  const str=actorProjection(frame,"clock",1500).context;
  expect(Buffer.byteLength(str)).toBeLessThanOrEqual(1500);
  expect(str).not.toContain("<Input>");
  expect(str).toContain("displayed");
  expect(frame.dialogue.length).toBe(6);
});
it("can drop the final pair when even clipped emoji exceed the byte budget",()=>{
  const frame={actor,space,dialogue:[],scenes:[],experience:[]};
  const empty=actorProjection(frame,"clock").context;
  const dialogue=[{at:now,visitor:"🌟".repeat(64),self:"好"}];
  expect(actorProjection({...frame,dialogue},"clock",Buffer.byteLength(empty)).context).toBe(empty);
});
it("keeps the same scoped window after a large legacy snapshot and rejects torn tails",()=>{
  const {dir,bind}=fixture();
  const big = "引号 \" \\ , ] } { [  \n ".repeat(48_000);
  const filler = Array(18).fill({scope:"other",role:"companion",world:"other", text:big});
  const messages = [...filler,visitor,self,visitor,{role:"user",world:"qqbot"},self];
  const actorTurn=messages.length+1;
  messages.push({...visitor,actorTurn},{...self,actorTurn,world:"studio",channel:space,text:""});
  const file=join(dir,"chat-session.json");
  const raw=JSON.stringify({history:{messages:[visitor,self]},messages,personaId:actor});
  expect(Buffer.byteLength(raw)).toBeGreaterThan(16*1024*1024);
  writeFileSync(file,raw);
  writeFileSync(join(dir,"cognitive-state.json"),JSON.stringify({memoryIndex:[
    ...filler,{scope:space,sceneId:"recent",summary:"fixture"},{scope:"other",sceneId:"x",summary:"excluded"}]}));
  const frame=actorFrame(bind(),now);
  expect(frame.dialogue.at(-1)?.self).toBe("");
  expect(frame.dialogue).toEqual(privatePairs({personaId:actor,messages},actor,space,now));
  expect(frame.scenes).toEqual([{scene:"recent",summary:"fixture"}]);
  writeFileSync(join(dir,"cognitive-state.json"),"{}");
  writeFileSync(file,raw.slice(0,-1));
  expect(actorFrame(bind(),now).dialogue).toEqual([]);
  writeFileSync(file,raw.replace('"personaId":"sample"','"personaId":"other"'));
  expect(actorFrame(bind(),now).dialogue).toEqual([]);
});

it("matches decoded top-level keys and refuses a second spelling of the same key",async()=>{
  const {historyWindow}=await import("../src/cognition/history-window.js");
  const {dir}=fixture(),file=join(dir,"array.json");
  const run=(text:string)=>{
    writeFileSync(file,text);
    const rows:unknown[]=[];
    const fd=openSync(file,"r");
    try{historyWindow(fd,"messages",item=>rows.push(item));return rows;}
    finally{closeSync(fd);}
  };
  const key='"messa\\u0067es"';
  expect(run('{"x\\"messages":[0],'+key+':[1,2]}')).toEqual([1,2]);
  expect(()=>run('{"messages":[1],'+key+':[]}')).toThrow();
  expect(()=>run('{"messages":[1,]}')).toThrow();
});

it("limits private memories to the actual view without exposing an edit handle", () => {
  const experience = [1, 2, 3].map(at => ({kind:"reflection" as const, at, text:String(at).repeat(100)}));
  const frame = {actor, space, experience, dialogue:[], scenes:[]};
  const full = actorProjection(frame, "clock");
  const short = actorProjection(frame, "clock", Buffer.byteLength(full.context)-1);
  expect(short.context).not.toContain("1".repeat(100));
  expect(short.context).toContain("2".repeat(100));
  expect(short.allowsUtterance("2".repeat(100))).toBe(false);
});
