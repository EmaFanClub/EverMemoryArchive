// A read-only overlay on the shared projection. Never writes book locations,
// starts a job, consumes a portion or acknowledges an effect.
import {newStool,stairTime,support} from "./stool.mjs";
import {sinkStep} from "./sink-steps.mjs";
import {teaPreview} from "./tea-location.mjs";
import {washTimes,diningSide,dishDock} from "./dish-layout.mjs";
export function visitorProps(s,v,w,kitchen,cups){
 const j=s.itemTrip,b=v.meal?.bowls[0];
 if(b && !s.meal){
   const side=diningSide(s);
   for(const bowl of v.meal.bowls)bowl.dock=dishDock(side,bowl.owner);
 }
 if(b&&w.bites&&w.plates?.[0]===1){b.eaten=w.bites;b.left=4-w.bites}
 if(!j)return v;
 const c=j.claim,{phase,verb}=c,t=Math.max(0,s.now-c.since);
 if(phase==="approach")return v;
 const taking=phase==="grasp",pending=phase==="commit"||j.awaitFeed;
 if(j.transfer&&(taking||phase==="carry"||(verb==="brew"&&phase==="use"&&t<1.64))){
   const lower=phase==="use";
   v.tea={maker:0,guest:1,single:true,slot:0,cups,phase:phase==="carry"?"carry":"lift",
     fromTray:taking&&verb==="brew",t:lower?1.64-t:t,temp:64};
 }else if(verb==="meal"&&b){
   const prior=phase==="settle"?4:j.useBites?c.completed:0;
   const elapsed=phase==="settle"?13.6+t:taking?0:prior*3.4+Math.min(3.39,t+.12);
   v.meal.phase="eat";
   Object.assign(b,{left:4-prior,eaten:prior,at:"hand",servingT:taking?0:t+.01+(prior-j.first)*3.4,
     pickup:taking?t/.85:1,bite:taking||pending||phase==="settle"?null:elapsed%3.4,
     finish:phase==="settle"?pending?0:t:0});
 }else if(verb==="drink"){
   const u=taking?t:phase==="settle"?4.1+(pending?0:t):pending?4.09:.85+t;
   v.tea={phase:"sip",maker:0,guest:1,cups,t:u,slot:0,temp:64,drink:[0],repeat:!j.transfer};
 }else if(verb==="clear"&&v.meal&&phase!=="settle"){
   const slot=j.slots[j.picked.length]??j.slots[0],dock=phase==="place"||pending;
   const picked=new Set(j.picked);
   const step=dock?sinkStep(j.slots,pending?Infinity:t):
     {phase:taking?"take":"carry",t,slot,stool:newStool(),racked:0};
   const stowed=step.phase==="stow";
   v.meal.cleanup={...step,maker:0,wiped:j.slots.length===2?[stowed,stowed]:
     [stowed&&slot===0,stowed&&slot===1],slots:j.slots};
   for(const [index,i] of [...picked].entries()){
     const bowl=v.meal.bowls[i];
     const clean=index<step.racked;
     bowl.at=clean?"rack":!dock||step.phase==="deploy"?"carried":"rest";
     if(clean||i===step.slot&&(step.phase==="rack"||step.phase==="rinse"&&step.t>=washTimes.stop))
       bowl.dirty=false;
   }
 }else if(verb==="cook"&&phase==="use"){
   const up=2*stairTime,elapsed=Math.min(9,Math.max(0,t-up));
   const stool=newStool();
   stool.stage=t<up?"up":t>up+9?"down":"stand";
   stool.u=Math.max(0,Math.min(2,t/stairTime,(9+2*up-t)/stairTime));
   stool.height=support(stool).height;
   v.meal={...kitchen("cook",elapsed,elapsed/9,w.state[0],w.plates,null),maker:0,guest:1,stool};
   if(stool.stage!=="stand")v.meal.phase="climb";
 }else if((verb==="brew"||verb==="refill")&&(phase==="use"||pending)){
   const brew=verb==="brew";
   const preview=teaPreview(cups,0,brew?0:1,pending?1:(t-(j.transfer?1.64:0))/(brew?4.3:3.2),brew);
   // A resident holding her cup keeps that pose; the visitor cannot
   // take possession of it by updating the projected water level.
   if(v.tea?.phase==="sip"&&v.tea.drink.includes(1)){
     if(!brew)v.tea={...v.tea,cups:preview.cups};
     return v;
   }
   v.tea=preview;
 }
 return v;
}