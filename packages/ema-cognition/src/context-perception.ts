import type { ContextHandle } from "@prism-shadow/ema-world/interfaces.js";
import type { ContextStage } from "./inbox-store.js";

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
