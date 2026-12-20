/**
 * Actor-authored, bounded episodic links. A world supplies evidence, never
 * associations. No vocabulary of topics, action ids, or pairs of cue types.
 * A turn has two phases: preview now; commit the returned snapshot only if
 * the enclosing actor decision succeeds. Times are integer Unix seconds.
 */
export interface SemanticCue {
  alias: string;       // short reference actually offered in this turn
  kind: string;        // opaque source family (also the privacy-safe audit unit)
  ref: string;         // stable, scoped evidence id, never text or a credential
  live: boolean;       // retrieved history is not fresh perception
}
export interface SemanticLink {
  id: number; anchors: string[]; motif: string;
  born: number; confirmed: number; weight: number; seen: number;
}
export interface SemanticGraph { v:1; scope:string; seq:number; links:SemanticLink[] }
export interface SemanticSample {
  scope:string; now:number; cues:SemanticCue[]; graph?:unknown;
}
export type SemanticEdit = {bind:string[]; motif:string} | {keep:number} | {forget:number};
type Source = Record<string,unknown>;
const day=86400;
const record=(x:unknown):x is Source=>!!x&&typeof x==="object"&&!Array.isArray(x);
const number=(x:unknown):x is number=>typeof x==="number" && Number.isSafeInteger(x) && x>=0;
const atom=(x:unknown):x is string=>typeof x==="string"&&/^[\w.:-]{1,64}$/.test(x);
const theme=(x:unknown):x is string=>typeof x==="string"&&/^[\p{L}]{2,12}$/u.test(x);
const family=(id:string)=>id.split("/")[0]!;
const unique=<T>(values:T[])=>[...new Set(values)];
const equal=(a:string[],b:string[])=>a.length===b.length&&a.every(k=>b.includes(k));
const anchor=(s:unknown):s is string=>typeof s==="string"&&s.split("/").length===2&&s.split("/").every(atom);
const validAnchors=(x:unknown):x is string[]=>Array.isArray(x)&&x.length>=2&&x.length<=5&&
  x.every(anchor)&&unique(x).length===x.length;

function restore(input:SemanticSample):SemanticGraph {
  const {scope,now,graph:g}=input;
  const clean:SemanticGraph={v:1,scope,seq:0,links:[]};
  if(!record(g)||g.scope!==scope||g.v!==1||!Array.isArray(g.links)||!number(g.seq)||g.seq>=2**48)return clean;
  clean.seq=g.seq;
  for(const x of g.links.slice(-32)){
    if(!record(x)||!number(x.id)||!x.id||x.id>g.seq||!theme(x.motif)||
       !validAnchors(x.anchors)||!number(x.born)||!number(x.confirmed)||!number(x.seen)||
       x.confirmed<x.born||x.confirmed>now||x.seen>now||now-x.confirmed>=30*day||
       !number(x.weight)||!x.weight||x.weight>4||clean.links.some(m=>m.id===x.id))continue;
    clean.links.push({id:x.id,anchors:[...x.anchors],motif:x.motif,born:x.born,
      confirmed:x.confirmed,weight:x.weight,seen:x.seen});
  }
  return clean;
}

export function openSemanticTurn(sample:SemanticSample) {
  const {scope,now}=sample;
  if(typeof scope!=="string"||!scope||scope.length>192||!number(now)||!Array.isArray(sample.cues)||sample.cues.length>32)
    throw Error("invalid semantic view");
  const g=restore(sample);
  const known=new Map<string,string>(),live=new Set<string>();
  for(const c of sample.cues){
    if(!c||!atom(c.alias)||!atom(c.kind)||!atom(c.ref)||typeof c.live!=="boolean"||known.has(c.alias))
      throw Error("invalid semantic evidence");
    const k=c.kind+"/"+c.ref;
    known.set(c.alias,k);
    if(c.live)live.add(k);
  }
  // Inverse frequency keeps a ubiquitous person/place from dominating. A
  // recalled trace can help rank a match, but cannot start a recall by itself.
  const inView=new Set(known.values());
  const strength=(x:SemanticLink)=>
    (1+Math.log2(x.weight)*.25)/(1+(now-x.confirmed)/(7*day));
  const available=(x:SemanticLink)=>!x.seen||now-x.seen>=900;
  const direct=g.links.filter(available).map(link=>{
    const hit=link.anchors.filter(k=>live.has(k));
    const score=hit.reduce((v,k)=>v+1/Math.sqrt(g.links.filter(o=>o.anchors.includes(k)).length),0);
    const support=link.anchors.filter(k=>!live.has(k)&&inView.has(k)).length;
    return {link,score:score*(1+Math.min(support,2)*.15)*strength(link),via:unique(hit.map(family)),depth:1};
  }).filter(x=>x.score>0).sort((a,b)=>b.score-a.score||b.link.id-a.link.id);
  const first=direct[0];
  const picks=direct.slice(0,2);
  if(first&&picks.length===1){
    // At most one additional hop, and only through meaning the actor chose
    // on both occasions. Never cross actors or expand through arbitrary words.
    const other=g.links.filter(x=>available(x)&&x.id!==first.link.id&&x.motif===first.link.motif)
      .sort((a,b)=>strength(b)-strength(a)||b.id-a.id)[0];
    if(other)picks.push({link:other,score:0,via:first.via,depth:2});
  }
  const recalled=picks.map(({link,via,depth})=>({id:link.id,motif:link.motif,
    anchors:[...link.anchors],depth,via:[...via]}));
  function settle(edit:unknown, safe:(s:string)=>boolean=()=>true){
    const graph:SemanticGraph={...g,links:g.links.map(x=>({...x,anchors:[...x.anchors]}))};
    const audit:{change:string;id?:number;kinds:string[];recalled:{id:number;depth:number;via:string[]}[]}={
      change:edit==null?"none":"ignored",kinds:[],recalled:picks.map(x=>({id:x.link.id,depth:x.depth,via:[...x.via]}))};
    for(const x of graph.links)if(picks.some(p=>p.link.id===x.id))x.seen=now;
    function changed(x:SemanticLink,op:string){
      audit.id=x.id;audit.change=op;audit.kinds=unique(x.anchors.map(family));
    }
    const result={graph,audit};
    if(!record(edit))return result;
    if(Object.keys(edit).length===1&&("keep" in edit||"forget" in edit)){
      const id="keep" in edit?edit.keep:edit.forget;
      const x=graph.links.find(x=>x.id===id);
      if(!x||!picks.some(p=>p.link.id===id))return result;
      if("forget" in edit){graph.links=graph.links.filter(v=>v!==x);changed(x,"forgotten");}
      else{x.confirmed=now;x.weight=Math.min(4,x.weight+1);changed(x,"kept");}
      return result;
    }
    if(Object.keys(edit).length!==2||!theme(edit.motif)||!Array.isArray(edit.bind)||
       edit.bind.length<2||edit.bind.length>5||!edit.bind.every(k=>typeof k==="string"&&known.has(k)))return result;
    const anchors=edit.bind.map(a=>known.get(a)!);
    if(!validAnchors(anchors)||!anchors.some(k=>live.has(k))||!safe(edit.motif))return result;
    // No strengthening by merely re-emitting the same association.
    if(graph.links.some(x=>x.motif===edit.motif&&equal(x.anchors,anchors)))return result;
    if(graph.links.length>=32){
      graph.links.sort((a,b)=>strength(a)-strength(b)||a.id-b.id);
      graph.links.shift();
    }
    const link={id:++graph.seq,anchors,motif:edit.motif,confirmed:now,born:now,weight:1,seen:0};
    graph.links.push(link);changed(link,"created");
    return result;
  }
  return {recalled,settle};
}
