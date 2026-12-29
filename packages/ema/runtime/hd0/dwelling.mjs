// The owner commits writes. Timing, occupancy and object effects come from
// the same household rules for timers, Studio and short attention windows.
import * as house from "../../src/worlds/resident.ts";
import { hd0Labels } from "../../src/worlds/hd0-actions.ts";
import { exact, reject } from "../io.mjs";

export { initial, validate, levels, cups, plates, deltas, summary, local, responds, durations as DURATION }
  from "../../src/worlds/resident.ts";
export const IDS = Object.freeze(Object.keys(house.durations));
export const LABEL = Object.freeze({...hd0Labels, brew:"泡茶", drink:"喝茶", sleep:"睡觉", refill:"给对方续茶"});
export const can = (l,id,now) => house.can(l.dwelling,id,now,l.habitat.hand != null);
export const canRespond = (l,id,now,rows) => l.activity==="resting" && Array.isArray(rows) &&
  house.responds(id,rows) && can(l,id,now);

export function project(l,now) {
  return house.project(l.dwelling,now,l.habitat.hand != null);
}

export function begin(l, skill, now, seconds, {origin="timer",key=null}={}) {
  seconds??=house.durations[skill];
  const current=house.begin(l.dwelling,skill,now,seconds,l.habitat.hand != null,{origin,key});
  l.pose(current.start,"resting");
  l.event(current.start,"开始"+LABEL[skill]);
  l.habitat.revision++;
  return {action:current.id,stage:"started",start:current.start,until:current.end};
}

export function finish(l, now, cancel=false) {
  const result = house.finish(l.dwelling,now,cancel);
  if (!result) return false;
  if (result.landing != null) l.habitat.at = result.landing;
  l.habitat.revision++;
  const {id,at} = l.dwelling.last;
  l.event(at,(cancel?"中断":"完成")+LABEL[id]);
  l.pose(at,"resting");
  l.events.push(l.dwelling.last);
  return true;
}

// A stop settles the original lease. It never creates an execution of its own.
export function control(l,skill,now,trace) {
  if (skill==="break_activity") {
    if (!finish(l,now,true)) throw Error("expired");
    return {stage:"cancelled"};
  }
  const execution=begin(l,skill,now,undefined,trace);
  return {stage:execution.stage,execution};
}

export const stale = (l,revision,serial) => l.habitat.revision !== revision || l.dwelling.rev !== serial;
const valid = (r,extra=[]) => exact(r,["op","client","revision","serial","skill",...extra]) &&
  Number.isSafeInteger(r.revision) && Number.isSafeInteger(r.serial) && typeof r.skill === "string";

export function serve(l,req,now) {
  const bite = Object.hasOwn(req,"bite");
  if (!valid(req,bite?["bite"]:[]) || req.op!=="serve" ||
      bite && (req.skill!=="meal" || !Number.isInteger(req.bite) || req.bite<1 || req.bite>4)) return reject("invalid");
  if (stale(l,req.revision,req.serial)) return reject("stale");
  const previous = l.dwelling;
  const result = house.serve(structuredClone(previous),now,req.skill,req.bite);
  if (!result) return reject("stale");
  l.dwelling=result.dwelling;
  const receipt={ok:true,serial:l.dwelling.rev};
  if (!result.pulse) return receipt;
  // Only the World can attest which handoff this particular write consumed.
  const changes=house.deltas(previous,l.dwelling,now);
  for (const delta of changes) {
    const {fixture,field,before,after}=delta, gift=previous.handoffs?.[fixture];
    if (field==="otherCupMl" && after>before) delta.delivery=null;
    if (gift && !l.dwelling.handoffs?.[fixture] &&
        (field==="otherCupMl" && after<before || field==="guestPlate" && before===1 && after===2))
      delta.delivery={instance:"g"+gift.rev,since:gift.at};
  }
  if (changes.length) receipt.changes=changes;
  return receipt;
}

export function studio(l,req,now,key) {
  if (!valid(req) || req.op!=="house" || !(IDS.includes(req.skill)||req.skill==="break_activity")) return reject("invalid");
  if (stale(l,req.revision,req.serial)) return reject("stale");
  const {skill}=req, cancel=skill==="break_activity";
  if (cancel ? !(l.dwelling.current?.end>now) : !can(l,skill,now)) return reject("stale");
  const {execution}=control(l,skill,now,{origin:"studio",key});
  return {ok:true,serial:l.dwelling.rev,...(execution && {execution})};
}
