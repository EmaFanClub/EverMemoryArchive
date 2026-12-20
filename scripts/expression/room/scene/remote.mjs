import { acquireItem, itemLedger, releaseItem, stepItem } from "../../../../packages/ema/src/worlds/object-lifecycle.ts";

// A viewing session may exist without ever touching the remote. Bind the
// hand lease to that session, never to a video stream or a particular rig.
export function remoteAvailable(s) {
  return !s.night && !s.objects?.job && s.objects?.owner!==0 && !s.pat && !s.hug &&
    !s.reading && !s.wantBook && !s.library?.job && !s.activities?.flow && !s.sofa?.pillow &&
    !s.house?.affection && !s.house?.pair && !s.meal && (!s.tea || s.tea.phase==="served") &&
    !s.activities?.actors?.[0]?.book && s.activities?.shared?.away!==0 &&
    !s.itemLedger?.active.some(c=>c.item==="remote" || (c.actor==="visitor" && c.hands.includes("right")));
}
function lease(s,a) {
  return a?.id==="tv" && a.remote &&
    s.itemLedger?.active.find(c=>c.id===a.remote.id && c.item==="remote" && c.actor==="visitor");
}
export function remoteState(s) {
  const a=s.daily, c=lease(s,a);
  if(!c)return {phase:"rest",owner:-1,amount:0};
  const {amount,returning}=a.remote;
  const phase=returning || a.phase==="leaving" ? "putting" : amount===1 ? "held" : "taking";
  return {phase,owner:amount>0 ? 0 : -1,amount};
}
export function toggleRemote(s,a) {
  if(a.phase==="leaving")return;
  if(lease(s,a)){
    a.remote.returning=true;
    return;
  }
  const c=remoteAvailable(s) && acquireItem(s.itemLedger??=itemLedger(),
    {actor:"visitor",item:"remote",hands:["right"],origin:"table",verb:"take",version:0},s.now);
  if(!c){
    s.dailyNotice={text:"手里还有事，先放下再拿遥控器",until:s.now+3};
    return;
  }
  a.remote={id:c.id,amount:0,reach:0,returning:false};
  a.press=a.time;
}
export function tickRemote(s,a,dt,ending=false) {
  if(!a.remote)return;
  const c=lease(s,a);
  if(!c){delete a.remote;return;}
  const r=a.remote;
  if(a.phase==="leaving" || s.pat || s.hug || s.activities?.shared?.away===0 ||
    s.objects?.owner===0 || s.activities?.actors?.[0]?.book) r.returning=true;
  if(r.returning || ending){
    if(c.phase==="carry" || c.phase==="use")stepItem(c,"place",s.now,true);
    r.amount=ending ? 0 : Math.max(0,Math.min(a.k,r.amount-dt/.55));
    if(r.amount===0){
      r.reach=Math.max(0,(r.reach??0)-dt/.19);
      if(r.reach && !ending)return;
      releaseItem(s.itemLedger,c.id);
      delete a.remote;
    }
    return;
  }
  // Wait for arrival at the actual seat. A blocked route or an early
  // cancellation never lifts the prop, even with a delayed frame.
  if(a.phase==="going" || a.k<.52)return;
  if(c.phase==="approach"){
    r.reach=Math.min(1,(r.reach??0)+dt/.19);
    if(r.reach===1)stepItem(c,"grasp",s.now,true);
    return;
  }
  if(c.phase==="grasp" && !stepItem(c,"carry",s.now,true))return;
  r.amount=Math.min(1,r.amount+dt/.55);
  if(r.amount===1 && c.phase==="carry")stepItem(c,"use",s.now,true);
}
