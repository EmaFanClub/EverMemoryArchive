// Read-only 30-day facts. Nothing here amends a turn, calls an actor, or
// changes the resident's permissions or schedule.
import {ACTIONS,ACTIVITY,PLACES,ROOM,TTL,number,one,readJournal,readRound,witnesses} from "./journal.mjs";
import { courseEvidence } from "@prism-shadow/ema-actor/cognition/trajectory-review.js";

const activities=new Set(ACTIONS);
const experiences=new Set([...ACTIONS,...ROOM]);
function evidence({id,start,course:c,displayed},now) {
  if(!c)return;
  const observed=t=>number(t)>=start&&t<=now;
  const delivered=c.channel==="voice"&&observed(displayed)
    ? "displayed" : c.channel==="outside"&&observed(c.reported) ? c.delivery : undefined;
  return courseEvidence({...c,delivery:delivered},id,activities);
}

export function project(packet,now){
  const {id:turn,start:at,status,execution,trySource,before,sense,review}=packet;
  const action=execution?.action??one(packet.plan?.action,ACTIONS);
  // Older journals alone can attest a whole menu. A receipt proves its own action only.
  const menu=Array.isArray(sense?.actions)?sense.actions:null;
  if(status!=="ok"&&!execution){
    if(!["expired","budget","running"].includes(status) && packet.step==="execute" &&
        number(trySource) && trySource<turn && action && menu?.includes(action))
      return {turn,at,course:{goal:"attempted",goalAction:action,goalSource:trySource}};
    return;
  }
  // A visit can establish an intention without being an independent decision.
  const course=evidence(packet,now);
  if(!["timer","retry"].includes(packet.trigger)||!action||action==="attention")
    return course && {turn,at,course};
  const row={turn,at,action,result:execution?.stage??"unconfirmed"};
  if(course)row.course=course;
  if((execution||menu?.length)&&sense&&!sense.visitor&&!sense.contact&&one(before?.activity,ACTIVITY)&&one(before.at,PLACES)){
    row.situation=[before.at,before.activity,before.hand==null?"free":"book"].join(":");
    if(menu?.length)row.menu=menu.filter(a=>activities.has(a)).slice(0,64);
  }
  if(review?.feeling===true){
    row.feeling=true;
    for(const e of Array.isArray(review.events)?review.events:[]){
      if(e?.used!==true||!number(e.at))continue;
      row.experiencedAt=Math.max(row.experiencedAt??0,e.at);
      row.considered??=[];
      if(row.considered.length<4&&experiences.has(e.action))row.considered.push(e.action);
    }
  }
  const prior=number(review?.prior),effect=one(review?.effect,["echo","release","offered"]);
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
    receipts.push(...witnesses(db,now-TTL,now,61));
    db.exec("COMMIT");
  });
  // v1 readers also accept annotations produced by older, paired installations.
  return {v:1,at:now,days:30,rows,observations:[],studio:[],
    ...(receipts.length?{receipts}:{}),...(encounters.length?{encounters}:{})};
}
