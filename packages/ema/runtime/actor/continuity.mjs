// Public Room frames and private projections come from committed facts.
// Neither owns the writer, schedules attention or initiates any actions.
import {lstatSync,realpathSync} from "node:fs";
import {basename,dirname,join} from "node:path";
import {isDeepStrictEqual as equal} from "node:util";
import {episodePath,readEpisodeFeed} from "../../src/cognition/continuous-memory.ts";
import {installation,ROOT} from "./identity.mjs";
import {digest,owned,exact,record,read,save} from "../io.mjs";
import {live,view} from "../hd0/device.mjs";
import {NAME,executionOf,readJournal} from "./journal.mjs";

export {digest,owned};
export const EVENT_WINDOW=72*3600, EVENT_LIMIT=2048, EVENT_BYTES=512*1024;
export const PAIR_ACTIONS={read_with:"join_reading",listen_with:"join_listening",sit_with:"sit_together",
  game_with:"join_game",meal_with:"meal_together"};
const joined={read_with:"一起读书已开始",listen_with:"一起听歌已开始",sit_with:"两人在一起坐下",
  game_with:"一起玩游戏已开始",meal_with:"一起用餐现场动作已完成"};
const clip=(s,n)=>Array.from(s).slice(0,n).join("");
const positive=n=>Number.isSafeInteger(n)&&n>0;
const exists=path=>!!lstatSync(path,{throwIfNoEntry:false});
const matches=(data,binding)=>record(data)&&Object.keys(binding).every(k=>data[k]===binding[k]);
const rootPath=root=>typeof root==="string"?root:root?.root??ROOT;

export function projection(home,root=ROOT,{state,persona}=installation()){
  // Paths and actor are pinned by the installed identity, never by a request.
  try {
    root=rootPath(root);
    if(home!==join(root,state)||realpathSync.native(home)!==home)return null;
    const actor=join(root,persona),key=digest(actor);
    const dir=join(root,".local/share/ema/actor-spaces",key),grant=join(dir,"grant.json");
    if(!lstatSync(actor).isDirectory()||realpathSync.native(actor)!==actor||
        realpathSync.native(dir)!==dir||!owned(dir,true)||!owned(grant))return null;
    const binding={v:1,actor:basename(actor),space:"studio:chat",source:digest(home)};
    if(equal(read(grant),{...binding,project:"default_project",key})){
      return [join(dir,"experience.json"),binding];
    }
  } catch { /* A missing or malformed grant authorizes nothing. */ }
  return null;
}

export function response(l,now,root=ROOT){
  // A short presentation interrupt of this particular scheduled sleep.
  try {
    const job=l.dwelling?.current;
    if(job?.id!=="sleep"||l.pause)return null;
    const bound=boundTo(l,root);
    if(!bound)return null;
    const path=join(dirname(bound[0]),"response-gesture.json");
    if(!local(l,path,false,512))return null;
    const g=read(path);
    if(!exact(g,["begin","until","posted","end","token"])||
        ![g.begin,g.until,g.posted,g.end].every(Number.isSafeInteger)||
        typeof g.token!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(g.token))return null;
    if(g.end===job.end&&job.start*1000<=g.begin&&g.begin<=now&&now<g.until&&
        g.until<=job.end*1000&&g.until-g.begin>=6000&&g.until-g.begin<=120000&&
        (!g.posted||(g.begin<=g.posted&&g.posted<=now)))return g;
  } catch { /* No alternate source. */ }
  return null;
}

export function respond_in_bed(l,home,now,root=ROOT){
  const previous=l.glance??null;
  const g=l.glance=response(l,Math.trunc(now*1000),root);
  // No route, text, private grant or receipt identifier enters the scene.
  if(g)home.glance=[g.begin,g.until,g.posted];
  return !equal(previous,g);
}

export function snapshot(l,now,previous=[],spoken=null){
  const job=l.dwelling?.current,g=l.glance;
  const current={place:l.habitat.at,activity:job?.id||l.activity};
  if(job?.id==="sleep"){
    current.sleep=[job.start,job.end];
    if(g&&g.end===job.end&&g.begin<=now&&now<g.until)Object.assign(current,{activity:"phone",glance:g});
  }
  if(!job&&l.activity==="reading"&&l.lost==null){
    Object.assign(current,{book:clip(l.r.book.title,64),page:l.r.cursor.number});
  }
  const events=(l.history??[]).slice(-4).map(e=>({
    at:Math.trunc(e.at*1000),kind:"activity",text:clip(e.what,108)
  }));
  if(l.memo?.text)events.push({at:Math.trunc(l.memo.at*1000),kind:"reflection",text:clip(l.memo.text,108)});
  for(const m of l.retrospect?.memories??[])events.push({at:m.at*1000,kind:"reflection",text:m.feeling});
  // Only authenticated completions: a plan, invitation or nearby avatar is
  // not evidence of a shared moment.
  for(const e of l.retrospect?.events??[]){
    if(e.source==="room"&&e.status==="completed"&&typeof e.action==="string"&&Object.hasOwn(joined,e.action))
      events.push({at:e.at*1000,kind:"together",text:joined[e.action]});
  }
  // Retain the last real bedside interruption through the morning. No ACK
  // is not proof that a transport failed.
  let bedside=previous.findLast(e=>e.kind==="activity"&&e.source==="bedside");
  if(current.glance){
    const receipt=g.posted?"有发送回执":"尚无发送回执";
    bedside={at:g.posted||g.begin,text:"收到来信后，我在睡眠中短暂醒来，自动拿起手机查看。"+receipt+"。"};
  }
  if(bedside)events.push({kind:"activity",source:"bedside",at:bedside.at,text:clip(bedside.text,108)});
  const said=previous.filter(e=>e.kind==="displayed")
    .map(e=>({at:e.at,kind:"displayed",text:clip(e.text,108)}));
  if(spoken)said.push({at:now,kind:"displayed",text:clip(spoken,108)});
  return {at:now,current,events:[...events,...said.slice(-4)].filter(e=>now-86400000<=e.at&&e.at<=now)};
}

// An applied command need not begin a new activity. Keep the episode names
// stable without trying to prove an action again from the final room state.
const labels={take:"take_book",put:"put_book",next:"turn_page"};
function episode(action,previous){
  if(action==="read")return ["resting","browsing"].includes(previous)?"begin_reading":null;
  if(action==="rest")return ["reading","browsing"].includes(previous)?"begin_rest":null;
  return labels[action]??action;
}

export function* _terminal(rows,now){
  for(const row of rows){
    const [key,issued,raw]=Array.isArray(row)?row:[row.id,row.started,row.packet];
    let p;
    try {p=JSON.parse(raw);} catch {continue;}
    const e=executionOf(p,issued,now,row.status);
    if(!positive(key)||!e||e.stage==="started"||e.at<=now-EVENT_WINDOW)continue;
    const applied=e.stage==="applied";
    const action=applied?episode(e.action,p.before?.activity):e.action;
    if(action)yield [e.at,key,e.start??e.at,action,applied?"completed":e.stage];
  }
}

function roomEvent(action,outcome,at,asOf){
  if(!Object.values(PAIR_ACTIONS).includes(action)||!["completed","cancelled","failed"].includes(outcome)||
      !positive(at)||at%1000||at<=asOf-EVENT_WINDOW*1000||at>asOf)return null;
  return {id:"room:"+at+":"+action+":"+outcome,world:"room",startedAt:at,at,action,outcome,
    participant:outcome==="completed"?"together":"self"};
}

function roomEvents(retrospect,asOf){
  const events=new Map();
  for(const e of retrospect?.events??[]){
    if(e.source!=="room"||!positive(e.id)||!positive(e.at)||typeof e.action!=="string")continue;
    const event=roomEvent(PAIR_ACTIONS[e.action],e.status,e.at*1000,asOf);
    if(event)events.set(event.id,event);
  }
  return events;
}

function retainRoom(old,events,asOf){
  // The short retrospective can be consumed before 72h. Only exact canonical
  // room receipts survive; World events are always rebuilt from the journal.
  if(!exact(old,["v","actor","space","source","asOf","events","truncated"])||
      typeof old.truncated!=="boolean"||!positive(old.asOf)||old.asOf>asOf||
      !Array.isArray(old.events)||old.events.length>EVENT_LIMIT)return;
  for(const e of old.events){
    if(!record(e))continue;
    const event=roomEvent(e.action,e.outcome,e.at,asOf);
    if(event&&equal(event,e)&&event.at<=old.asOf)events.set(event.id,event);
  }
}

// Pure evidence projection. A prior export can preserve exact room receipts
// but can never inject a World row or change the source binding.
export function timeline(rows,retrospect,now,binding,old=null){
  const asOf=Math.trunc(now*1000),room=roomEvents(retrospect,asOf);
  if(old){
    if(!matches(old,binding))return null;
    retainRoom(old,room,asOf);
  }
  // Cap by actual finish rather than start. Retain one extra record as the
  // truncation witness and use bounded memory even for a busy journal.
  const recent=[];
  const newest=(a,b)=>b[0]-a[0]||b[1]-a[1];
  for(const row of _terminal(rows,Math.trunc(now))){
    recent.push(row);
    if(recent.length>EVENT_LIMIT*2){
      recent.sort(newest);
      recent.length=EVENT_LIMIT+1;
    }
  }
  const events=recent.sort(newest).slice(0,EVENT_LIMIT).map(([at,key,start,action,outcome])=>({
    id:"hd0:"+key,world:"hd0",startedAt:start*1000,at:at*1000,action,outcome,participant:"self"
  }));
  events.push(...room.values());
  events.sort((a,b)=>a.at-b.at||(a.id<b.id?-1:a.id>b.id?1:0));
  return {...binding,asOf,events:events.slice(-EVENT_LIMIT),
    truncated:recent.length>EVENT_LIMIT||events.length>EVENT_LIMIT};
}

// Only the in-process host has a verified Windows grant. Do not widen
// standalone access to credentials, transports or observer files.
function local(l,path,dir=false,max=32768) {
  if (!l.binding || process.platform!=="win32") return owned(path,dir,max);
  const s=lstatSync(path);
  return dir ? s.isDirectory() : s.isFile() && s.nlink===1 && (!max || s.size<=max);
}
function boundTo(l,root) {
  if(!l.binding)return projection(l.home,root);
  if(!l.active())return null;
  const {persona:actor,source,space,privateDir}=l.binding;
  return [join(privateDir,"experience.json"),{v:1,actor,source,space}];
}

function continuous(l,now,root,bound){
  const [path,binding]=bound,side=episodePath(dirname(path));
  const current=new Set(roomEvents(l.retrospect,Math.trunc(now*1000)).keys());
  let old=null;
  if(exists(side)){
    const elapsed=now-(l._continuous_at??-30);
    if(elapsed>=0&&elapsed<30&&[...current].every(key=>l._continuous_room?.has(key)))return;
    if(!local(l,side,false,EVENT_BYTES))return;
    old=read(side);
    if(!matches(old,binding))return;
  }
  if(!local(l,l.home,true)||!local(l,join(l.home,NAME),false,null))return;
  // Scan by the indexed start, allowing 12h sleep plus a decision hour.
  const end=Math.trunc(now);
  const data=readJournal(l.home,0,db=>{
    const rows=db.prepare(`SELECT id,started,status,packet FROM rounds
      WHERE started>? AND started<=?`).iterate(end-EVENT_WINDOW-13*3600,end);
    const data=timeline(rows,l.retrospect,now,binding,old);
    if(l.legacy && old){
      const prior=readEpisodeFeed(old,binding,data.asOf)?.events??[];
      const existing=new Set(data.events.map(e=>e.id));
      for(const {actor,space,source,...e} of prior)
        if(!existing.has(e.id)&&e.world==="life"&&/^life:\d{1,14}$/.test(e.id)&&Number(e.id.slice(5))<=l.legacy)
          data.events.push(e);
      data.events.sort((a,b)=>a.at-b.at);
      data.truncated ||= data.events.length>EVENT_LIMIT;
      data.events=data.events.slice(-EVENT_LIMIT);
    }
    return data;
  });
  if(Buffer.byteLength(JSON.stringify(data))>EVENT_BYTES||!equal(boundTo(l,root),bound))return;
  save(side,data);
  // Throttle only successful writes; a new authenticated pair always passes.
  l._continuous_at=now;
  l._continuous_room=current;
}

export function publish(l,now,spoken=null,root=ROOT){
  try {
    const bound=boundTo(l,root);
    if(!bound)return false;
    const [path,binding]=bound;
    let previous=[];
    if(exists(path)){
      if(!local(l,path))return false;
      const old=read(path);
      if(!matches(old,binding))return false;
      previous=old.events??[];
    }
    const ms=Math.trunc(now*1000);
    const data={...binding,...snapshot(l,ms,previous,spoken),
      writer:basename(dirname(l.home)),media:l.pause || l.delivery ? [] : l.view.media};
    data.current.phone=l.view.phone;
    const use=deviceView(l,ms);
    if(use){
      data.device=use;
      if(use.via==="phone")data.current.phone="hand";
    }
    if(Buffer.byteLength(JSON.stringify(data))>32768||!equal(boundTo(l,root),bound))return false;
    save(path,data);
    l.projected=now;
    try {continuous(l,now,root,bound);}
    catch { /* Missing, busy or damaged evidence must not block the live view. */ }
    return true;
  } catch {return false;}
}

const lifted=g=>g.begin+2350;
export function heldDevice(l,now) {
  if (l.view.phone==="dry") return;
  const g=l.glance;
  if (g && g.begin<=now && now<g.until)
    return view("phone",g.posted?"posted":now<lifted(g)?"opening":"active",g.begin,g.until);

}
const observed=(l,now)=>live(l.view.display.home.device,now);
export const deviceView=(l,now)=>heldDevice(l,now)??observed(l,now);
export function displayDeadline(l) {
  const d=l.projected_device;
  if (!d) return Infinity;
  return (l.glance && d.phase==="opening" ? lifted(l.glance) : d.until)/1000;
}
