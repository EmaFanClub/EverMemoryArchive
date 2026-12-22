// A text conversation gets an observation from this owner, not an implicit
// visit. The same leases, room, book and receipt history are used by both.
import { WorldOwner } from "../../src/world-state.ts";
import { habitat as h } from "./reading.mjs";
import * as d from "./dwelling.mjs";
import * as device from "./device.mjs";
import { reject } from "./io.mjs";

export const create = now => new WorldOwner("hd0",{habitat:h.initial(),dwelling:d.initial(now)});
const title=s=>s.replace(/[<>\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,"").trim().slice(0,56)||"书";

function objects(l,now) {
  const a=l.habitat, w=l.dwelling, here=h.surface(a.at);
  const medium=device.project(l,Math.floor(now*1000));
  const out=[], put=(id,label,state)=>out.push({id,label,state});
  if (medium) put("communication",medium.via==="phone"?"手机":"电脑",
    {opening:"正在打开 QQ",active:"正在使用 QQ",posted:"QQ 已发送"}[medium.phase]);
  if (medium?.via!=="phone") put("phone","自己的手机",device.pocket(l)==="dry"?"淋浴间外的干处，洗完取回":"在自己口袋里");
  if (a.hand!=null) put("book."+a.hand,title(l.r.book.title),"在手里");
  if (l.activity==="reading" && !l.lost) put("reading",title(l.r.book.title),"第"+l.r.cursor.number+"页");
  for (const b of h.nearby(a)) put("book."+b.id,title(b.title),b.blocked||"在附近");
  put("lamp","落地灯",["关","微亮","亮"][w.lamp]);
  put("curtain","窗帘",["自动","拉开","合上"][w.curtain]);
  if (["sofa","table"].includes(here)) {
    const ml=d.cups(w)[1];
    put("cup","自己的茶杯",ml?ml+"毫升":"空的");
    put("plate","自己的餐具",["已收好","有饭","用完待洗"][d.plates(w)[1]]);
  }
  if (["bed","night"].includes(here)) put("night","自己的床头灯",w.night?"亮":"关");
  if (["desk","shelf","sofa"].includes(here)) {
    const k=here==="sofa"?"living":here;
    const [wet,dust]=d.levels(w,now)[k];
    put("plant."+k,"身边的盆栽","湿润度"+wet+"%，积灰"+dust+"%");
  }
  return out;
}

function choices(l,now) {
  if (device.current(l,now*1000) || l.pause || l.errors || l.prevent || l.pendingLine || l.next-now<3) return {};
  const job=l.dwelling.current;
  if (job) return job.end>now?{break_activity:"停下当前活动"}:{};
  const allowed=l.actions(now), at=l.habitat.at, result={};
  for (const k of allowed) {
    if (d.IDS.includes(k) && k!=="refill" && l.next-Math.floor(now)>=Math.min(60,d.DURATION[k]))
      result[k]=d.LABEL[k];
  }
  if (allowed.includes("move")) for (const [k,name] of Object.entries(h.PLACES))
    if (k!==at) result["move."+k]="走到"+name;
  if (allowed.includes("put")) result.put="把手里的书放下";
  if (allowed.includes("read") && h.SEATS.includes(at) && l.activity!=="reading" && !l.r.end)
    result.read="从现有书签开始读";
  if (allowed.includes("rest") && l.activity!=="resting") result.rest="暂停手上的事休息";
  return result;
}

export function observe(l,now,at=Math.trunc(now*1000)) {
  const a=l.habitat,{rev,current,last}=l.dwelling;
  const activity=current ? (current.id==="sleep"&&l.glance?"短暂醒来查看手机":d.LABEL[current.id])
    : {reading:"读书",resting:"休息",browsing:"浏览资料"}[l.activity]??"空闲";
  const version=[a.revision,a.layout,rev,a.at,a.hand,l.activity,l.since];
  return l.world.frame(at,version,{place:h.PLACES[a.at],activity},objects(l,now),choices(l,now),
    last && {id:last.id,label:d.LABEL[last.id],status:last.status});
}

export function act(l,req,now) {
  const j=l.journal;
  let started=false;
  function prepare(choice) {
    const prev=structuredClone({since:l.since,activity:l.activity,history:l.history,until:l.until,retrospect:l.retrospect});
    const shot=l.r.shot;
    const undo=()=>{Object.assign(l,prev);l.r.shot=shot;};
    try {
      if (choice==="break_activity") {
        if (!d.finish(l,now,true,{commit:false})) throw Error("expired");
        return {stage:"cancelled",undo};
      }
      const [action,to]=choice.split("."), plan=to?{action,to}:{action};
      started=true;
      j.safe(j.begin,l,now,"studio");
      j.safe(j.selected,plan);
      if (d.IDS.includes(action)) {
        d.begin(l,action,now,undefined,{origin:"studio",key:j.key});
        return {stage:"started",undo};
      }
      h.validate_target(l,plan);
      if (action==="read"||action==="rest") {
        l.pose(now,action==="read"?"reading":"resting");
        l.event(now,action==="read"?"从书签继续读":"停一会儿");
      } else if (!["move","put"].includes(action) || !h.commit(l,plan,now)) throw Error("not local");
      l.habitat.revision++;
      if (l.activity!=="reading") l.until=false;
      return {stage:action==="read"?"started":"completed",undo};
    } catch (e) { undo(); throw e; }
  }

  let result;
  try { result=l.world.select(req,Math.trunc(now*1000),at=>observe(l,now,at),prepare,()=>l.persist()); }
  catch {
    if (started) j.safe(j.finish,l,now,"failed");
    return reject("failed");
  }
  if (result.ok&&!result.duplicate) {
    if (started) j.safe(j.finish,l,now,"ok");
    else d.report(l);
    l.emit(now);
  }
  return result;
}
