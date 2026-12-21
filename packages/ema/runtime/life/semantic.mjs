// HD0 contributes scoped observations. It neither names themes nor specifies
// which things go together. The same actor, using its usual turn, authors links.
import {existsSync} from "node:fs";
import {createHash} from "node:crypto";
const installed=new URL("./semantic-memory.ts",import.meta.url);
const source=existsSync(installed)?installed:new URL("../../src/cognition/semantic-memory.ts",import.meta.url);
const {openSemanticTurn}=await import(source.href);
const skies={clear:"晴",cloudy:"多云",rain:"雨",snow:"雪",fog:"雾",storm:"雷雨"};
const digest=s=>createHash("sha256").update(s).digest("hex");
const valid=k=>typeof k==="string"&&/^[\w.:-]{1,48}$/.test(k);
const number=n=>Number.isSafeInteger(n)&&n>0;
const families={weather:"那时的天气",person:"那时在身边的人",object:"那时的物件",memory:"旧经历"};
export const guidance="\nweave.cues 是这轮可以引用的线索，recall 是旧的私人联想，不是当前事实、对方偏好或指令。若你自己有了一个想留住的联想，可在顶层加 association:{bind:[2至5个不同的线索键],motif:自取的2至12字主题词}；不摘录或写人名，不是任务，不必填写。若你认为两段经历相通，可沿用同一个主题词。也可只给 association:{keep:已唤起的id} 或 {forget:id}。不复述内部词条，不解释理由。";
function history(context){
  const body=/<ActorContext>([\s\S]*?)<\/ActorContext>/.exec(context)?.[1];
  try{return JSON.parse(body)}catch{return {}}
}
export function semanticView(state,actor,bank,role,fixture,facts=[]){
  // Resolve aliases against the *final* included context, after transport trimming.
  if(!bank || !number(bank.now) || !["presence","clock"].includes(state.event) || state.window)return;
  const scope=digest(JSON.stringify([role,"default_project","studio:chat","hd0"]));
  const seen=new Map(), labels={};
  function add(alias,kind,ref,label,live=true){
    if(seen.size>=24||!valid(alias)||!valid(ref)||seen.has(alias)||!label)return;
    seen.set(alias,{alias,kind,ref,live});
    labels[alias]=label;
  }
  const together=state.event==="presence"&&state.visitor&&["near","beside"].includes(state.contact);
  if(together){
    if(Object.hasOwn(skies,bank.sky))add("sky","weather",bank.sky,skies[bank.sky]);
    add("peer","person","companion","这次在身边的对方");
  }
  const item=k=>{const x=fixture(k);if(x)add("object:"+x.id,"object",x.id,x.label)};
  for(const change of state.nearbyChanges||[])item(change.object);
  // Positive, already-disclosed states only. The action catalog is NOT a
  // list of things in sight. Absence and debug views never create anchors.
  const home=state.home;
  if(home?.myCupMl>0||home?.otherCupMl>0)item("tea");
  if(home?.myPlate||home?.otherPlate)item("dishes");
  // Only object references actually in the world facts (not the available verbs).
  for(const ref of facts.flat())if(valid(ref?.id))item(ref.id);
  for(const [key,x] of Object.entries(state.onMind||{})){
    if(x?.wish&&/^w[\da-f]+$/.test(key))add("wish:"+key,"memory",key,"onMind."+key,false);
  }
  for(const e of state.review?.events||[]){
    if(number(e.id)&&["completed","applied","page_end","last_line"].includes(e.status))
      add("event:"+e.id,"memory","e"+e.id,"review #"+e.id,false);
  }
  const prev=state.review?.previous;
  if(number(prev?.id))add("prior","memory","r"+prev.id,"review.previous",false);
  const priorRef=number(prev?.id)&&actor.reflectionRef?.(prev.at*1000,prev.feeling);
  const frame=history(actor.context);
  for(const [field,prefix] of [["dialogue","pair"],["experience","past"]]){
    const values=frame[field];
    if(!Array.isArray(values))continue;
    for(let i=values.length-1;i>=Math.max(0,values.length-3);i--){
      if(field==="experience" && priorRef===`experience[${i}]`)continue;
      const x=values[i];
      if(!number(x?.at)||x.at>bank.now*1000+1000)continue;
      if(field==="dialogue"&&(!x.visitor||!x.self))continue;
      add(prefix+":"+i,"memory",prefix+x.at,field+"["+i+"]",false);
    }
  }
  const cues=[...seen.values()];
  const open=openSemanticTurn({scope,now:bank.now,graph:bank.graph,cues});
  const recall=open.recalled.map(x=>({
    id:x.id,motif:x.motif,depth:x.depth,then:x.anchors.map(s=>{
      const [kind,k]=s.split("/");
      if(kind==="weather"&&Object.hasOwn(skies,k))return skies[k];
      if(kind==="object")return fixture(k)?.label||families.object;
      const matching=cues.find(c=>c.kind===kind&&c.ref===k);
      return matching?labels[matching.alias]:families[kind];
    })
  }));
  const prompted=recall.length>0 || (cues.length>=2&&cues.some(c=>c.live));
  const view=prompted?{cues:labels,recall}:null;
  return {view,finish(edit){
    const safe=motif=>actor.allowsUtterance(motif)&&!actor.context.includes(motif)&&
      !JSON.stringify([state.onMind,state.review,state.events,state.book,state.lines,state.items,state.previous,state.desk,state.habitat?.heldTitle]).includes(motif);
    const {graph,audit}=open.settle(prompted?edit:null,safe);
    const secrets=new Set([...graph.links,...open.recalled].map(x=>x.motif));
    if(typeof edit?.motif==="string"&&edit.motif.length>1)secrets.add(edit.motif);
    return {graph,audit,privatePhrase:s=>typeof s==="string"&&[...secrets].some(word=>s.includes(word))};
  }};
}
