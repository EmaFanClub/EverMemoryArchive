// A text conversation gets an observation from this owner, not an implicit
// visit. The same leases, room, book and receipt history are used by both.
import { WorldOwner } from "../../src/world-state.ts";
import { habitat as h } from "./reading.mjs";
import * as d from "./dwelling.mjs";
import { offers, enact } from "./activity.mjs";
import * as device from "./device.mjs";
import { reject } from "../io.mjs";

export const create = now => new WorldOwner("hd0",{habitat:h.initial(),dwelling:d.initial(now)});
const title=s=>s.replace(/[<>\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,"").trim().slice(0,56)||"书";

function objects(l,now,medium) {
  const a=l.habitat, w=l.dwelling, here=h.surface(a.at);
  const out=[], put=(id,label,state)=>out.push({id,label,state});
  if (medium) put("communication",medium.via==="phone"?"手机":"电脑",
    {opening:"正在打开 QQ",active:"正在使用 QQ",posted:"QQ 已发送"}[medium.phase]);
  if (medium?.via!=="phone") put("phone","自己的手机",device.pocket(l)==="dry"?"淋浴间外的干处，洗完取回":"在自己口袋里");
  if (a.hand!=null) put("book."+a.hand,title(l.r.book.title),"在手里");
  if (l.activity==="reading" && !l.lost) put("reading",title(l.r.book.title),"第"+l.r.cursor.number+"页");
  for (const b of h.nearby(a,l.catalog)) put("book."+b.id,title(b.title),b.blocked||"在附近");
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

function snapshot(l,now,held) {
  const medium=device.project(l,now*1000,held);
  const a=l.habitat,{rev,current}=l.dwelling;
  let menu=[];
  if (!device.busy(medium)) {
    if (!current) menu=offers(l,now,l.actions(now),true);
    else if (current.end>now) menu=[{id:"break_activity",action:"break_activity",label:"停下当前活动"}];
  }
  return {medium,menu,version:[a.revision,a.layout,rev,a.at,a.hand,l.activity,l.since]};
}

export function observe(l,now,held,at=Math.trunc(now*1000)) {
  const {medium,menu,version}=snapshot(l,now,held);
  const {current,last}=l.dwelling;
  const activity=current ? (current.id==="sleep"&&medium?.via==="phone"?"短暂醒来查看手机":d.LABEL[current.id])
    : {reading:"读书",resting:"休息",browsing:"浏览资料"}[l.activity]??"空闲";
  const labels=Object.fromEntries(menu.map(({id,label})=>[id,label]));
  return l.world.frame(at,version,{place:h.PLACES[l.habitat.at],activity},objects(l,now,medium),labels,
    last && {id:last.id,label:d.LABEL[last.id],status:last.status});
}

export function act(l,{req,key,held},now,clock) {
  // Execute the concrete offer from this revalidation, never a prior view.
  let step;
  function inspect(at) {
    const {version,menu}=snapshot(l,now,held);
    return {revision:l.world.revision(at,version),offers:menu};
  }
  function prepare(_,selected) {
    const prev=structuredClone({since:l.since,activity:l.activity,history:l.history,events:l.events});
    const shot=l.r.shot;
    const undo=()=>{Object.assign(l,prev);l.r.shot=shot;};
    try {
      step=enact(l,selected,now,{origin:"studio",key},clock);
      return {stage:step.stage,undo};
    } catch (e) { undo(); throw e; }
  }

  try {
    const result=l.world.select(req,Math.trunc(now*1000),inspect,prepare,()=>l.checkpoint());
    if (step?.execution) result.execution=step.execution;
    return result;
  } catch { return reject("failed"); }
}
