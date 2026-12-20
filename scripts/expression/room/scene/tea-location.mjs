// Only the owner can report a serving. The room may remember which
// surface supported a cup, never a hand, command, pending effect or pose.
function dockKey(s){
  const id=globalThis.document?.documentElement?.dataset?.resident;
  if(!id||s.rehearsal||s.house?.local||globalThis.location?.hash==="#debug")return;
  return "hd0.tea.docks.v1."+id;
}
function readSupport(s,w){
  const key=dockKey(s);
  if(!key||!Number.isSafeInteger(w.rev))return;
  try{
    const r=JSON.parse(globalThis.localStorage?.getItem(key)??"null");
    if(r?.rev===w.rev&&Array.isArray(r.docks)&&r.docks.length===2&&
       r.docks.every(x=>x==="rest"||x==="bench")&&Array.isArray(r.cups)&&
       r.cups.length===2&&w.cups.every((ml,i)=>ml===r.cups[i]))return r.docks;
  }catch{} // Storage can be unavailable inside a private workbench.
}
function rememberSupport(s,w){
  const key=dockKey(s);
  if(!key||!w?.cups||!Number.isSafeInteger(w.rev))return;
  try{
    const store=globalThis.localStorage;
    const existing=store?.getItem(key);
    if(existing){
      let latest;
      try{latest=JSON.parse(existing)}catch{}
      if(Number.isSafeInteger(latest?.rev)&&latest.rev>w.rev)return;
    }
    store?.setItem(key,JSON.stringify({rev:w.rev,cups:w.cups,docks:s.house.cupDocks}));
  }catch{}
}
// Transient reach/sip frames never become household writes.
export function cupDocks(h){
  return h?.cupDocks ?? [0,1].map(i=>(h?.dwelling?.cups?.[i]??(i&&h?.dwelling?.state?.[1]))?"rest":"bench");
}
export function observeCups(s,next){
  const h=s.house,old=h.dwelling;
  if(!next.cups)return;
  const docks=cupDocks(h).slice(),job=next.active?.[0];
  // An amount is not a movement. In particular a late acknowledgement
  // after cancelling a pour must not silently deliver that cup to the sofa.
  if(!old?.cups){
    const saved=readSupport(s,next);
    for(const i of [0,1])docks[i]=saved?.[i]??(next.cups[i]?"rest":"bench");
  }
  const changed=!h.cupDocks||next.rev!==old?.rev;
  if(job==="brew")docks[1]="bench";
  if(job==="drink")docks[1]="rest";
  const moved=docks.some((v,i)=>v!==h.cupDocks?.[i]);
  h.cupDocks=docks;
  if(changed||moved)rememberSupport(s,next);
}
export function setDownCup(s,slot,dock){
  const h=s.house;
  h.cupDocks=cupDocks(h).slice();
  h.cupDocks[slot]=dock;
  rememberSupport(s,h.dwelling);
}
export function teaTransfer(h,skill){
  const here=cupDocks(h)[0];
  if(skill==="drink"&&here==="bench")return {from:"TeaBench",to:"sofa"};
  if(skill==="brew"&&here==="rest")return {from:"sofa",to:"TeaBench"};
}
export function teaPreview(cups,maker,slot,u,brew=true){
  // Preview the rising liquid, never mutate authoritative amounts.
  const ratio=Math.max(0,Math.min(1,u)),leaves=brew&&ratio<.31;
  const t=leaves?2.2*ratio/.31:6.3*(brew?(ratio-.31)/.69:ratio);
  const fill=leaves?0:Math.min(1,Math.max(0,(t-1.12)/1.14));
  const shown=cups.map((c,i)=>i===slot?{...c,bag:!leaves||t>1.28,
    ml:c.ml+(150-c.ml)*fill}:c);
  // A refill changes the amount only. A cup already on its coaster
  // must not fly to the kettle for a single pose and then fly back.
  const parked=!brew&&cups[slot].dock==="rest";
  return {maker,guest:1-maker,phase:parked?"served":leaves?"leaves":"first",single:true,slot,
    cups:shown,t,temp:78,heating:false};
}