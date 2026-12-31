import type { ContextHandle } from "@prism-shadow/ema-world/interfaces.js";
import type { ContextStage } from "./inbox-store.js";

/** Observation events never grant access or select an identity. */
export const ACTOR_EVENTS = Object.freeze(["message", "arrival", "call", "clock", "presence"] as const);
export type ActorEvent = typeof ACTOR_EVENTS[number];

type Row = Record<string, unknown>;
export type Episode = { at: number; kind: "activity" | "reflection" | "displayed"; text: string };
export type CurrentActivity = { at: number; place: string; activity: string; book?: string; page?: number };
export const row = (v:unknown): Row => v && typeof v==="object" && !Array.isArray(v) ? v as Row : {};
export const list = (v:unknown):unknown[] => Array.isArray(v)?v:[];
export const code = (v:unknown) => typeof v==="string" && /^[\w:.-]{1,100}$/.test(v)?v:"";
export const plain = (v:unknown) => typeof v === "string" ? v.replace(/[\p{C}\s]+/gu," ").trim() : "";
export function clip(v:unknown,n:number) {
  const s=plain(v);
  return s.length<=n?s:Array.from(s.slice(0,2*n)).slice(0,n-1).join("")+"…";
}

/** Only a memory-bearing frame also takes the verified events. */
export function actorCurrent(binding:{persona:string;space:string;source:string},now:number,body:unknown,into?:Episode[]):CurrentActivity | undefined {
  const snap=row(body);
  const valid=(t:unknown):t is number=>typeof t==="number" && Number.isSafeInteger(t) && t<=now+1000 && t>=now-86400000;
  if (snap.v!==1 || snap.actor!==binding.persona || snap.space!==binding.space ||
      snap.source!==binding.source || !valid(snap.at)) return;
  if (into) {
    for (const raw of list(snap.events)) {
      const {kind,at,text}=row(raw);
      if (!valid(at) || at>snap.at || !(kind==="activity" || kind==="displayed" || kind==="reflection")) continue;
      const t=clip(text,108);
      if (t) into.push({kind,at,text:t});
    }
    into.sort((a,b)=>a.at-b.at);
  }
  const c=row(snap.current), place=code(c.place), activity=code(c.activity), book=clip(c.book,64);
  if (now-snap.at<=120000 && place && activity) return {at:snap.at,place,activity,...(book?{book}:{}),
    ...(typeof c.page==="number" && Number.isSafeInteger(c.page) && c.page>=0 ? {page:c.page} : {})};
  return undefined;
}

export interface ContextTurn {
  include(line:object): boolean;
  submitted():void;
  settled(ok:boolean):void;
}
type Scope=Readonly<{actor:string;world:string;channel:string}>;
type Link={scope:Scope;valid:()=>boolean;state:ContextStage;event:(stage:ContextStage)=>void};

/** One per mounted host. Receipts are sidecars of the actual line objects,
 * not IDs on EmaInput (which can be serialized, copied or forged). */
export class ContextPerception {
  private readonly lines = new WeakMap<object, Link>();
  capture(scope:Scope, record:(stage:ContextStage)=>void, valid:()=>boolean=()=>true):ContextHandle {
    const link:Link={scope:{...scope},state:"observed",valid,event(stage){
      link.state=stage;
      try {record(stage);} catch { /* diagnostics are not a delivery dependency */ }
    }};
    link.event("observed");
    return {
      bind:line=>{this.lines.set(line,link);},
      supersede:()=>{if(link.state==="observed")link.event("superseded");}
    };
  }

  turn(scope:Scope,eligible:boolean):ContextTurn {
    const selected=new Set<Link>(),sent=new Set<Link>();
    let dispatched=false;
    return {
      include:line=>{
        const link=this.lines.get(line);
        if(!link)return true; // established, unrelated World context
        if(!eligible || link.state==="superseded" || scope.actor!==link.scope.actor ||
          scope.world!==link.scope.world || scope.channel!==link.scope.channel)return false;
        try { if(!link.valid())return false; } catch { return false; }
        if(link.state==="observed"&&!dispatched)selected.add(link);
        return true;
      },
      submitted:()=>{
        if(dispatched)return;
        dispatched=true;
        for(const link of selected)if(link.state==="observed"){
          link.event("included");
          sent.add(link);
        }
        selected.clear();
      },
      settled:ok=>{
        for(const link of sent)link.event(ok?"contextReturned":"contextFailed");
        sent.clear();
      },
    };
  }
}
