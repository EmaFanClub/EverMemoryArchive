// Only the live actor can supply a body. Historical facts come from its journal.
import {lstatSync} from "node:fs";
import {join} from "node:path";
import {CONTINUOUS_WINDOW_MS,prepareEpisodes} from "../../src/cognition/continuous-memory.ts";
import {digest,owned} from "../io.mjs";
import {live,view} from "../hd0/device.mjs";
import {NAME,readJournal,recent} from "./journal.mjs";

const paired={
  read_with:{action:"join_reading",text:"一起读书已开始"},
  listen_with:{action:"join_listening",text:"一起听歌已开始"},
  sit_with:{action:"sit_together",text:"两人在一起坐下"},
  game_with:{action:"join_game",text:"一起玩游戏已开始"},
  meal_with:{action:"meal_together",text:"一起用餐现场动作已完成"}
};
const clip=(s,n)=>Array.from(s).slice(0,n).join("");
const positive=n=>Number.isSafeInteger(n)&&n>0;

const lifted=g=>g.begin+2350;
function bedside(l,now){
  const job=l.dwelling.current;
  if(!l.pause&&l.view.phone!=="dry"&&job?.id==="sleep"&&job.start*1000<=now&&now<job.end*1000)return job;
}
function glance(l,now,job=bedside(l,now)){
  const g=live(l.glance,now);
  if(job&&g&&job.end===g.end&&job.start*1000<=g.begin&&g.posted<=now)return g;
}

// The host has checked the route and live turn. The actor owns the sleep
// interval and the phone; neither survives as a capability in its checkpoint.
export function gesture(l,token,phase,seconds){
  const now=Math.trunc(seconds*1000),job=bedside(l,now);
  if(!job)return false;
  const prior=glance(l,now,job);
  if(phase==="begin"){
    if(typeof token!=="string"||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(token))return false;
    const until=Math.min(now+26000,job.end*1000);
    if(until-now<6500)return false;
    const resume=prior&&prior.until>now+3000&&now-prior.begin<90000;
    l.glance={begin:resume?prior.begin:now,end:job.end,until,token,posted:resume?prior.posted:0};
  }else{
    if(!prior||prior.token!==token)return false;
    if(phase==="end"){
      l.glance=null;
      return true;
    }
    if(phase!=="posted"||now<lifted(prior))return false;
    prior.posted=now;
  }
  const {begin,posted}=l.glance;
  l.bedside={at:posted||begin,posted:!!posted};
  l.persist();
  return true;
}

export function respond_in_bed(l,home,seconds){
  const g=glance(l,Math.trunc(seconds*1000));
  if(g)home.glance=[g.begin,g.until,g.posted];
  else l.glance=null;
}

export function body(l,seconds){
  const {persona:actor,source,space}=l.binding;
  const now=Math.trunc(seconds*1000),job=l.dwelling.current,g=glance(l,now);
  const current={place:l.habitat.at,activity:job?.id||l.activity,phone:l.view.phone};
  if(job?.id==="sleep"){
    current.sleep=[job.start,job.end];
    if(g)Object.assign(current,{activity:"phone",glance:{...g}});
  }
  if(!job&&l.activity==="reading"&&l.lost==null){
    Object.assign(current,{book:clip(l.r.book.title,64),page:l.r.cursor.number});
  }
  const device=deviceView(l,now);
  if(device?.via==="phone")current.phone="hand";
  return {v:1,actor,source,space,at:now,current,
    media:l.pause||l.delivery?[]:[...l.view.media],...(device&&{device:{...device}}),
    events:l.memory?.events?.(now)??[]};
}

export function eventsOf(l,now){
  const events=(l.history??[]).slice(-4).map(e=>({
    at:Math.trunc(e.at*1000),kind:"activity",text:clip(e.what,108)
  }));
  if(l.memo?.text)events.push({at:Math.trunc(l.memo.at*1000),kind:"reflection",text:clip(l.memo.text,108)});
  for(const m of l.retrospect?.memories??[])events.push({at:m.at*1000,kind:"reflection",text:m.feeling});
  // Only authenticated completions: a plan, invitation or nearby avatar is
  // not evidence of a shared moment.
  for(const e of l.retrospect?.events??[]){
    if(e.source==="room"&&e.status==="completed"&&typeof e.action==="string"&&Object.hasOwn(paired,e.action))
      events.push({at:e.at*1000,kind:"together",text:paired[e.action].text});
  }
  // Retain the last real bedside interruption through the morning. No ACK
  // is not proof that a transport failed.
  if(l.bedside){
    const receipt=l.bedside.posted?"有发送回执":"尚无发送回执";
    events.push({kind:"activity",source:"bedside",at:l.bedside.at,
      text:"收到来信后，我在睡眠中短暂醒来，自动拿起手机查看。"+receipt+"。"});
  }
  for(const {at,text} of l.displayed??[])events.push({at,kind:"displayed",text});
  return events.filter(e=>now-86400000<=e.at&&e.at<=now);
}

// An applied command need not begin a new activity. Keep the episode names
// stable without trying to prove an action again from the final room state.
const labels={take:"take_book",put:"put_book",next:"turn_page"};
function episode(action,previous){
  if(action==="read")return ["resting","browsing"].includes(previous)?"begin_reading":null;
  if(action==="rest")return ["reading","browsing"].includes(previous)?"begin_rest":null;
  return labels[action]??action;
}

function* episodes(rows,scope){
  for(const {round,room,life} of rows){
    if(room){
      const action=paired[room.action]?.action,outcome=room.status,at=room.at*1000;
      if(!action)continue;
      const id="room:"+(room.ticket??at+":"+action+":"+outcome);
      yield {...scope,id,world:"room",startedAt:at,at,action,outcome,
        participant:outcome==="completed"?"together":"self"};
    }else if(life){
      yield {...life,...scope};
    }else{
      const {id,execution:e,before}=round;
      if(!positive(id)||e?.at==null)continue;
      const applied=e.stage==="applied";
      const action=applied?episode(e.action,before?.activity):e.action;
      if(action)yield {...scope,id:"hd0:"+id,world:"hd0",startedAt:(e.start??e.at)*1000,at:e.at*1000,
        action,outcome:applied?"completed":e.stage,participant:"self"};
    }
  }
}

// The host supplies an authorized archive. Reading a turn never publishes
// a snapshot, opens a writer or substitutes the short reflection history.
export function readEpisodes(home,binding,nowMs){
  try {
    const {persona:actor,space,source}=binding;
    if(!home||digest(home)!==source)return;
    // readJournal also rejects non-files and hard links on every platform.
    if(process.platform==="win32" ? !lstatSync(home).isDirectory() :
       !owned(home,true)||!owned(join(home,NAME),false,null))return;
    const scope={actor,space,source};
    const now=Math.trunc(nowMs/1000);
    return readJournal(home,0,db=>
      prepareEpisodes(episodes(recent(db,now,now-CONTINUOUS_WINDOW_MS/1000),scope),scope,nowMs));
  } catch { /* A missing or busy journal must not block the live view. */ }
}

export function heldDevice(l,now) {
  const g=glance(l,now);
  if(g)return view("phone",g.posted?"posted":now<lifted(g)?"opening":"active",g.begin,g.until);
}
const observed=(l,now)=>live(l.view.display.home.device,now);
export const deviceView=(l,now)=>heldDevice(l,now)??observed(l,now);
export function displayDeadline(l) {
  const d=deviceView(l,Math.trunc(l.emitted*1000));
  if (!d) return Infinity;
  return (l.glance && d.phase==="opening" ? lifted(l.glance) : d.until)/1000;
}
