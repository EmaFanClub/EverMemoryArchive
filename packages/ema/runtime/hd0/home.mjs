// A text conversation gets an observation from this owner, not an implicit
// visit. The same leases, room, book and receipt history are used by both.
import { WorldOwner } from "../../src/world-state.ts";
import { habitat as h } from "./reading.mjs";
import * as d from "./dwelling.mjs";
import { resolve, can, enact, question, entryAction } from "./activity.mjs";
import { hd0SkillObject } from "../../src/worlds/hd0-actions.ts";
import * as device from "./device.mjs";
import { reject } from "../io.mjs";

export const create = now => new WorldOwner("hd0",{habitat:h.initial(),dwelling:d.initial(now)});
const title=s=>Array.from(s.replace(/[<>\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu,"")).slice(0,36).join("").trim()||"书";

// Static identity, not a set of executable actions. The same lamp, plant,
// book or cup is still there when it cannot be operated.
const fixtures=new Map();
for (const skill of d.IDS) {
  const {id,label}=hd0SkillObject(skill);
  if (!fixtures.has(id)) fixtures.set(id,{label,skills:[]});
  fixtures.get(id).skills.push(skill);
}

function objects(l,now,{held,rows,local},full) {
  const a=l.habitat, w=l.dwelling, here=h.surface(a.at);
  const medium=device.project(l,now*1000,held);
  const out=new Map(), put=(id,label,state)=>out.set(id,{id,label,state});
  if (medium) put("communication",medium.via==="phone"?"手机":"电脑",
    {opening:"正在打开 QQ",active:"正在使用 QQ",posted:"QQ 已发送"}[medium.phase]);
  if (medium?.via!=="phone") put("phone","自己的手机",device.pocket(l)==="dry"?"淋浴间外的干处，洗完取回":"在自己口袋里");
  if (full) {
    for (const [id,label] of Object.entries(h.PLACES)) put(id,label,a.at===id?"在这里":"可走到");
    for (const [id,{label}] of fixtures) if (!out.has(id)) put(id,label,"在房间里");
    if (h.vaseVisible(l)) put("vase","花瓶","挡在书前");
    if (!local && a.at==="desk" && a.hand==null && typeof l.r.fetch==="function") {
      const screen=l.r.window();
      put("computer",fixtures.get("computer").label,"当前屏幕："+title(screen.title));
      screen.links.forEach((x,i)=>entryAction(x)
        ? put("link."+i,title(x.label),"当前屏幕第"+(i+1)+"项")
        : put("text."+i,title(x.label),"当前屏幕的只读文字"));
    }
  }
  const reading=l.activity==="reading" && !l.lost;
  const page=reading?"第"+l.r.cursor.number+"页":null;
  if (a.hand!=null) put("book."+a.hand,title(l.r.book.title),page?"在手里，"+page:"在手里");
  else if (h.has_book(l) && !l.lost && (full || reading))
    put("reader",title(l.r.book.title),page??"电子阅读器");
  else if (full && a.at==="desk" && !l.r.origin.empty) put("reader","电子阅读器","在书桌上");
  for (const b of h.nearby(a,l.catalog)) put("book."+b.id,title(b.title),b.blocked||"在附近");
  put("lamp","落地灯",["关","微亮","亮"][w.lamp]);
  put("curtain","窗帘",["自动","拉开","合上"][w.curtain]);
  if (!local || ["sofa","table"].includes(here)) {
    // The shared fixtures have separate servings. A text-only observation
    // cannot inspect the other side, even when a visitor has just taken a sip.
    const servings=(id,unit,[other,mine],describe)=>put(id,fixtures.get(id).label,
      "自己的"+unit+"："+describe(mine)+(local?"":"；对方的"+unit+"："+describe(other)));
    servings("tea","杯子",d.cups(w),ml=>ml?ml+"毫升":"空的");
    servings("dishes","餐盘",d.plates(w),plate=>["已收好","有饭","用完待洗"][plate]);
  }
  if (["bed","night"].includes(here)) put("bedlamp","自己的床头灯",w.night?"亮":"关");
  if (["desk","shelf","sofa"].includes(here)) {
    const k=here==="sofa"?"living":here;
    const [wet,dust]=d.levels(w,now)[k];
    put("plant."+k,"身边的盆栽","湿润度"+wet+"%，积灰"+dust+"%");
  }
  const inventory=[...out.values()];
  return rows===undefined ? inventory : inventory.filter(({id})=>
    fixtures.get(id)?.skills.some(skill=>d.responds(skill,rows)));
}

function verbs(id) {
  if (!id) return ["rest","read","next","put","break_activity"];
  if (id.startsWith("book.")) return ["take","lower","read","next","put"];
  if (id.startsWith("link.")) return ["open"];
  if (id==="reader") return ["reader","read","next"];
  if (id==="vase") return ["moveVase"];
  const skills=fixtures.get(id)?.skills??[];
  if (id==="computer") return [...skills,"shelf","bili","later"];
  if (Object.hasOwn(h.PLACES,id)) return [...skills,"move","read","next"];
  return skills;
}

// Discovery is optional. An unqualified inspection reports material objects,
// not the Cartesian product of operations and destinations. A named lookup
// describes just that object, under the same permissions as a direct write.
export function inspect(l,now,{action,object,rows},{held,local=false}={}) {
  const scope={held,local,rows};
  if (rows!==undefined && !Array.isArray(rows)) return null;
  const q=question(l,now);
  const available=id=>verbs(id).filter(verb=>can(l,resolve(q,verb,id,scope),now,scope));
  if (action===undefined || action==="describe") return {
    description:"inspect 查看房间；指定 object 查看该物件及其动词。可直接用动词和物件 id 操作，无需先查。"+
      (!local && !rows && q.desk ? "link.数字 只指当前屏幕位置，切屏后会变化。":""),
    verbs:available(),
  };
  if (action!=="inspect") return null;
  const list=objects(l,now,scope,true);
  if (object===undefined) return {objects:list,verbs:available()};
  const item=list.find(x=>x.id===object);
  return item ? {...item,verbs:available(object)} : null;
}

function version(l) {
  const a=l.habitat;
  return [a.revision,a.layout,l.dwelling.rev,a.at,a.hand,l.activity,l.since];
}

export function observe(l,now,held,req={}) {
  const scope={held,local:true};
  if (req.action==="describe" || req.object!==undefined) return inspect(l,now,req,scope);
  const medium=device.project(l,now*1000,held);
  const {current,last}=l.dwelling;
  const activity=current ? (current.id==="sleep"&&medium?.via==="phone"?"短暂醒来查看手机":d.LABEL[current.id])
    : {reading:"读书",resting:"休息",browsing:"浏览资料"}[l.activity]??"空闲";
  return l.world.frame(Math.trunc(now*1000),version(l),{place:h.PLACES[l.habitat.at],activity},
    objects(l,now,scope,req.action==="inspect"),last && {id:last.id,label:d.LABEL[last.id],status:last.status});
}

export function act(l,{req,key,held},now,clock) {
  // Resolve against live state inside the same write lease as the receipt.
  let step;
  function inspect(at,action,object) {
    const p=resolve(question(l,now),action,object,{local:true});
    return {revision:l.world.revision(at,version(l)),step:can(l,p,now,{held,local:true}) ? p : undefined};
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
