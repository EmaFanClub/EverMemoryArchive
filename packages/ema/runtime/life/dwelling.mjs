// This port owns persistence, not object mechanics. Mutating visitor writes work
// on a private copy, because residentCommand is now an in-process call.
import { residentCommand } from "../../src/worlds/resident.ts";
import { hd0Labels } from "../../src/worlds/hd0-actions.ts";
import { exact, reject } from "./io.mjs";

export const { durations: DURATION, land: LAND, lamps: LAMPS, curtains: DRAPES, soil: POTS } =
  residentCommand({op:"catalog"});
export const IDS = Object.freeze(Object.keys(DURATION));
export const LABEL = Object.freeze({...hd0Labels, brew:"泡茶", drink:"喝茶", sleep:"睡觉", refill:"给对方续茶"});
const world = (op, dwelling, now, data) => residentCommand({op, dwelling, now, ...data});
const use = (l,op,now,data) => world(op,l.dwelling,now,{held:l.habitat.hand != null,...data});
export const initial = now => world("initial",null,now);
export const levels = (w,now) => world("levels",w,now);
export const cups = w => world("cups",w);
export const plates = w => world("plates",w);
export const bites = w => world("bites",w);
export const deltas = (previous,w,now) => world("deltas",w,now,{previous});
export const responses = (l,now,rows) => use(l,"responses",now,{
  resting:l.activity==="resting", changed:rows.map(row=>row.object)
});
export const shared = (w,now,who) => world("shared",w,now,{who});
export const resource = skill => residentCommand({op:"resource",skill});
export const visitor = (w,now) => world("visitor",w,now);
export const choices = (l,now) => use(l,"choices",now);
export const summary = (w,now) => world("summary",w,now);
export function project(l,now) {
  const view = use(l,"project",now), pulse = l.pulse?.status(l,now);
  if (pulse) view.pulse = pulse;
  return view;
}

export function begin(l, skill, now, seconds, {origin="timer",key=null}={}) {
  const {current} = use(l,"begin",now,{skill,origin,key,seconds,...(origin==="studio" && {next:l.next})});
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
  const result = use(l,"finish",now,{cancel});
  if (!result) return false;
  if (result.landing != null) l.habitat.at = result.landing;
  l.habitat.revision++;
  const {id,at,status,key} = l.dwelling.last;
  l.event(at,(cancel?"中断":"完成")+LABEL[id]);
  l.pose(at,"resting");
  l.record(id,status,at,"home",key);
  if (commit) { l.persist(); report(l); }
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
  const result = world("serve",structuredClone(previous),now,{skill:req.skill,bite:req.bite});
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
  const skill = req.skill;
  const reason = use(l,"studio",now,{skill,next:l.next,stale:stale(l,req)});
  if (reason) return reject(reason);
  const j = l.journal, cancel = skill === "break_activity";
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
