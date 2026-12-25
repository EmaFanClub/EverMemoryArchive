import {planDetail} from "../../../../packages/ema/src/action-plan.ts";
import {hd0Stage,hd0House} from "../../../../packages/ema/src/worlds/hd0-actions.ts";
import {contactBridge} from "./contact.mjs";

const local=new Set(hd0Stage.map(d=>d.id));
const owned=new Set([...hd0House.map(d=>d.id),"break_activity"]);
const ends=new Set(["completed","failed","rejected","cancelled","unconfirmed"]);

// IDs bind a single choice to its originating page *only on this machine*.
// Only the broker knows the chosen action. No message, prompt or room state
// crosses the writer channel. Do not let a slow write block live attention.
export function outcomeBroker(host,{bridge=contactBridge(host),now=Date.now}={}){
  const tickets=new Map(),seen=new Map();
  let tail=Promise.resolve(),waiting=0,closed=false;
  const key=(source,id)=>source+":"+id;
  function finish(k,status,detail){
    const ticket=tickets.get(k);
    if(closed||!ticket)return false;
    clearTimeout(ticket.timer);
    tickets.delete(k);
    if(waiting>=12)return false;
    const packet={op:"outcome",action:ticket.action,status,at:Math.floor(now()/1000)};
    if(detail)packet.detail=detail;
    waiting++;
    tail=tail.then(()=>bridge.outcome(packet)).catch(()=>{}).finally(()=>waiting--);
    return true;
  }
  return {
    remember(client,source,id,action,authoritative=true){
      if(closed||!local.has(action)||authoritative&&owned.has(action))return;
      if(source==="resident"?!Number.isSafeInteger(id)||id<=0:
          source!=="studio"||typeof id!=="string"||!/^[a-f0-9-]{36}$/.test(id))return;
      for(const [k,until] of seen)if(until<now())seen.delete(k);
      const k=key(source,id);
      if(seen.has(k)||seen.size>=512||tickets.size>=64)return;
      seen.set(k,now()+1800000);
      const timer=setTimeout(()=>finish(k,"unconfirmed"),510000);
      timer.unref();
      tickets.set(k,{client,action,timer,until:now()+510000});
    },
    receive(x){
      if(!x||Object.keys(x).some(k=>!["client","source","id","status","detail"].includes(k))||
          !ends.has(x.status)||!["resident","studio"].includes(x.source)||
          (x.source==="resident"?!Number.isSafeInteger(x.id):typeof x.id!=="string"))return false;
      const k=key(x.source,x.id),t=tickets.get(k);
      if(!t||t.client!==x.client||now()>=t.until)return false;
      const detail=planDetail(x.status,x.detail);
      if(Object.hasOwn(x,"detail")&&!detail)return false;
      return finish(k,x.status,detail);
    },
    drain:()=>tail,
    close(){
      closed=true;
      for(const item of tickets.values())clearTimeout(item.timer);
      tickets.clear();seen.clear();bridge.close();
    }
  };
}
