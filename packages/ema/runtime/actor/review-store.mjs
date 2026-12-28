// Read-only 30-day facts. Nothing here amends a turn, calls an actor, or
// changes the resident's permissions or schedule.
import {ACTIONS,ACTIVITY,PLACES,ROOM,TTL,number,one,readJournal,readRound} from "./journal.mjs";
import {planEvidence} from "../../src/action-plan.ts";
import {courseEvidence} from "../../src/cognition/trajectory-review.ts";

const activities=new Set(ACTIONS);
function evidence(packet,now) {
  const {id,start,course:c}=packet;
  if(!c)return;
  const observed=t=>number(t)>=start&&t<=now;
  const delivered=c.channel==="voice"&&observed(packet.displayed)
    ? "displayed" : c.channel==="outside"&&observed(c.reported) ? c.delivery : undefined;
  return courseEvidence({...c,delivery:delivered},id,activities);
}

export function project(packet,now){
  const {id:turn,start:at,status,execution}=packet;
  const action=execution?.action??one(packet.plan?.action,ACTIONS);
  if(status!=="ok"&&!execution){
    if(["expired","budget","running"].includes(status))return;
    if(action && number(packet.trySource) && packet.trySource<turn && packet.step==="execute" &&
        Array.isArray(packet.sense?.actions) && packet.sense.actions.includes(action))
      return {turn,at,course:{goal:"attempted",goalAction:action,goalSource:packet.trySource}};
    return;
  }
  // A visit can establish an intention without being an independent decision.
  const course=evidence(packet,now);
  if(!["timer","retry"].includes(packet.trigger)||!action||action==="attention")
    return course && {turn,at,course};
  const row={turn,at,action,result:execution?.stage??"unconfirmed"};
  if(course)row.course=course;
  const before=packet.before??{},view=packet.sense??{};
  if(one(before.activity,ACTIVITY)&&one(before.at,PLACES)&&
      Array.isArray(view.actions)&&view.actions.length&&!view.contact){
    row.situation=[before.at,before.activity,before.hand==null?"free":"book"].join(":");
    row.menu=view.actions.filter(a=>one(a,ACTIONS)).slice(0,64);
  }
  const review=packet.review??{};
  if(review.feeling===true){
    row.feeling=true;
    const used=Array.isArray(review.events)?review.events.filter(e=>e?.used===true&&number(e.at)):[];
    if(used.length){
      row.experiencedAt=used.reduce((t,e)=>Math.max(t,e.at),0);
      row.considered=used.map(e=>e.action).filter(a=>ACTIONS.includes(a)||ROOM.includes(a)).slice(0,4);
    }
  }
  const prior=number(review.prior),effect=one(review.effect,["echo","release","offered"]);
  if(prior&&effect&&prior<turn)Object.assign(row,{ref:prior,effect});
  return row;
}

export function archive(home,now){
  now=Math.trunc(now);
  const rows=[],encounters=[],receipts=[];
  readJournal(home,2000,db=>{
    db.exec("BEGIN");
    const records=db.prepare(`SELECT id,started,status,packet FROM rounds
      WHERE started>? AND started<=? ORDER BY id`).iterate(now-TTL,now);
    for(const record of records){
      const row=project(readRound(record,now),now);
      if(row?.action)rows.push(row);
      else if(row)encounters.push(row);
    }
    if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='plan_receipts'").get()){
      const last=db.prepare(`SELECT at,action,status,phase,cause FROM plan_receipts
        WHERE at>? AND at<=? ORDER BY at DESC,rowid DESC LIMIT 61`);
      for(const {at,action,status,phase,cause} of last.iterate(now-TTL,now)){
        const detail=phase==null?undefined:{phase,...(cause==null?{}:{cause})};
        const fact=planEvidence({at,action,status,detail},ROOM);
        if(fact)receipts.push(fact);
      }
    }
    db.exec("COMMIT");
  });
  // v1 readers also accept annotations produced by older, paired installations.
  return {v:1,at:now,days:30,rows,observations:[],studio:[],
    ...(receipts.length?{receipts}:{}),...(encounters.length?{encounters}:{})};
}
