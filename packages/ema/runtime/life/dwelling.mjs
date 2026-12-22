// The owner commits writes. Timing, occupancy and object effects come from
// the same household rules for timers, Studio and short attention windows.
import * as house from "../../src/worlds/resident.ts";
import { hd0Labels } from "../../src/worlds/hd0-actions.ts";
import { exact, reject } from "./io.mjs";

export { initial, validate, levels, cups, plates, deltas, summary, local, durations as DURATION }
  from "../../src/worlds/resident.ts";
export const IDS = Object.freeze(Object.keys(house.durations));
export const LABEL = Object.freeze({...hd0Labels, brew:"泡茶", drink:"喝茶", sleep:"睡觉", refill:"给对方续茶"});
export const choices = (l,now) => house.choices(l.dwelling,now,l.habitat.hand != null);
export const responses = (l,now,rows,allowed=choices(l,now)) => l.activity!=="resting" ? [] :
  allowed.filter(id => house.responds(id,rows) && house.fits(id,now,l.next));

export function project(l,now) {
  const view = house.project(l.dwelling,now,l.habitat.hand != null), pulse = l.pulse?.status(l,now);
  if (pulse) view.pulse = pulse;
  return view;
}

export function begin(l, skill, now, seconds, {origin="timer",key=null}={}) {
  if (origin==="studio") seconds=Math.min(l.next-Math.trunc(now),600);
  const current=house.begin(l.dwelling,skill,now,seconds,l.habitat.hand != null,{origin,key});
  l.pose(current.start,"resting");
  l.event(current.start,"开始"+LABEL[skill]);
  l.until=false;
  if (origin==="studio") l.habitat.revision++;
  return current;
}

export function report(l) {
  const last = l.dwelling.last;
  if (last?.key) l.journal.safe(l.journal.result,last);
}
export function finish(l, now, cancel=false, {commit=true}={}) {
  if (!l.dwelling.current) return false;
  const result = house.finish(l.dwelling,now,cancel);
  if (!result) return false;
  if (result.landing != null) l.habitat.at = result.landing;
  l.habitat.revision++;
  const {id,at,status,key} = l.dwelling.last;
  l.event(at,(cancel?"中断":"完成")+LABEL[id]);
  l.pose(at,"resting");
  l.record(id,status,at,"home",key);
  if (commit) { l.persist(); report(l); l._continuous_at=undefined; l.publish(now); }
  return true;
}
const stale = (l,r) => l.habitat.revision !== r.revision || l.dwelling.rev !== r.serial;
const busy = l => l.pause || l.prevent || l.errors || l.pending;
const valid = (r,extra=[]) => exact(r,["op","client","revision","serial","skill",...extra]) &&
  Number.isSafeInteger(r.revision) && Number.isSafeInteger(r.serial) && typeof r.skill === "string";

export function serve(l,req,now) {
  const bite = Object.hasOwn(req,"bite");
  if (!valid(req,bite?["bite"]:[]) || req.op!=="serve" ||
      bite && (req.skill!=="meal" || !Number.isInteger(req.bite) || req.bite<1 || req.bite>4)) return reject("invalid");
  if (busy(l)) return reject("busy");
  if (stale(l,req)) return reject("stale");
  const previous = l.dwelling;
  const result = house.serve(structuredClone(previous),now,req.skill,req.bite);
  if (!result) return reject("stale");
  l.dwelling=result.dwelling;
  try { l.persist(); } catch (e) { l.dwelling=previous; throw e; }
  if (result.pulse) l.pulse?.changed(l,req.client,previous,now);
  l.emit(now);
  return {ok:true,serial:l.dwelling.rev};
}

export function studio(l,req,now) {
  if (!valid(req) || req.op!=="house" || !(IDS.includes(req.skill)||req.skill==="break_activity")) return reject("invalid");
  if (busy(l)) return reject("busy");
  if (l.next-now<3) return reject("busy");
  if (stale(l,req)) return reject("stale");
  const {skill}=req, j=l.journal, cancel=skill==="break_activity";
  if (cancel ? !(l.dwelling.current?.end>now) : !choices(l,now).includes(skill)) return reject("stale");
  if (!cancel && !house.fits(skill,now,l.next)) return reject("busy");
  const prior = structuredClone({habitat:l.habitat,dwelling:l.dwelling,since:l.since,activity:l.activity,
    history:l.history,until:l.until,retrospect:l.retrospect}), shot=l.r.shot;
  try {
    if (cancel) finish(l,now,true,{commit:false});
    else {
      j.safe(j.begin,l,now,"studio");
      j.safe(j.selected,{action:skill});
      begin(l,skill,now,undefined,{origin:"studio",key:j.key});
    }
    l.persist();
  } catch (error) {
    Object.assign(l,prior); l.r.shot=shot;
    if (!cancel) j.safe(j.finish,l,now,"failed");
    throw error;
  }
  if (cancel) report(l);
  else j.safe(j.finish,l,now,"ok");
  l.emit(now);
  return {ok:true,serial:l.dwelling.rev};
}
