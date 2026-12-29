import {createHash} from "node:crypto";
import {setImmediate as yieldToWriter} from "node:timers/promises";
import {planEvidence} from "../../../../packages/ema/src/action-plan.ts";
import {hd0RoomActions,hd0House} from "../../../../packages/ema/src/worlds/hd0-actions.ts";
import {contactBridge} from "./contact.mjs";

const owned=new Set(hd0House.map(d=>d.id));

// IDs bind a single choice to its originating page *only on this machine*.
// Only the broker knows the chosen action. No message, prompt or room state
// crosses the writer channel. Do not let a slow write block live attention.
export function outcomeBroker(host,{bridge=contactBridge(host),now=Date.now}={}){
  const tickets=new Map(),seen=new Map();
  let tail=Promise.resolve(),closed=false;
  const key=(source,id)=>source+":"+id;
  function finish(k,status,detail){
    const ticket=tickets.get(k);
    if(!ticket?.timer)return false;
    const fact=planEvidence({action:ticket.action,status,at:Math.floor(now()/1000),detail},hd0RoomActions);
    if(!fact)return false;
    clearTimeout(ticket.timer);
    // One admission covers the whole hand-off. A slow writer holds the slot;
    // it cannot retroactively refuse a result for a ticket already issued.
    ticket.timer=null;
    // Bind the receipt to the admitted source:id, not to a timestamp or a page-supplied field.
    const packet={op:"outcome",ticket:createHash("sha256").update(k).digest("hex"),...fact};
    tail=tail.then(async()=>{
      if(closed)return;
      const ack=await bridge.outcome(packet);
      // Only busy says nothing was recorded. Keep the original ticket and
      // event time, including the Actor's 120-second evidence window.
      if(ack?.ok!==false||ack.reason!=="busy")return;
      await yieldToWriter();
      const ms=now(),age=Math.floor(ms/1000)-fact.at;
      if(!closed&&ms<ticket.until&&age>=0&&age<=120)await bridge.outcome(packet);
    }).catch(()=>{}).finally(()=>tickets.delete(k));
    return true;
  }
  return {
    remember(client,source,id,action,authoritative=true){
      if(closed||!hd0RoomActions.includes(action)||authoritative&&owned.has(action))return;
      if(source==="resident"?!Number.isSafeInteger(id)||id<=0:
          source!=="studio"||typeof id!=="string"||!/^[a-f0-9-]{36}$/.test(id))return;
      for(const [k,until] of seen)if(until<now())seen.delete(k);
      const k=key(source,id);
      if(seen.has(k)||tickets.has(k)||seen.size>=512||tickets.size>=64)return;
      seen.set(k,now()+1800000);
      const timer=setTimeout(()=>finish(k,"unconfirmed"),510000);
      timer.unref();
      tickets.set(k,{client,action,timer,until:now()+510000});
    },
    receive(x){
      if(!x||Object.keys(x).some(k=>!["client","source","id","status","detail"].includes(k))||
          !["resident","studio"].includes(x.source)||
          (x.source==="resident"?!Number.isSafeInteger(x.id):typeof x.id!=="string"))return false;
      const k=key(x.source,x.id),t=tickets.get(k);
      if(!t||t.client!==x.client||now()>=t.until)return false;
      return finish(k,x.status,x.detail);
    },
    drain:()=>tail,
    close(){
      closed=true;
      for(const item of tickets.values())clearTimeout(item.timer);
      tickets.clear();seen.clear();bridge.close();
    }
  };
}
