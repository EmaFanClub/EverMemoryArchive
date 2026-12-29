import {preparing,cancelPreparation} from "./intent.mjs";
import {WorldActionRegistry} from "../../../../packages/ema/src/world-actions.ts";
import {beginJoint,advanceJoint} from "../../../../packages/ema/src/cognition/joint-session.ts";
import {dayIntent,leaveDay} from "./activities.mjs";
import {mealIntent} from "./meal.mjs";
import {sofaIntent} from "./sofa.mjs";
import {hd0Company,hd0Catalog,hd0Gestures,hd0Join,hd0Local,hd0Plants,hd0Places,hd0CanGesture,hd0DeviceBusy,hd0HandsFree,hd0Writes} from "../../../../packages/ema/src/worlds/hd0-actions.ts";
import {trackTurn} from "./action-trace.mjs";
import {residentDevice} from "./household-state.mjs";
import {createPerformance,wasShown} from "./performance.mjs";
import {contactPosture,scopeFor,beginAffection,cancelAffection} from "./affection.mjs";
import {permits,touches} from "./affection-policy.mjs";
import {blocked,service} from "./service.mjs";
import {assignLeg,legReady,ownsLeg,retireJourney} from "./places.mjs";
import {garden,moist,clean} from "./plant-state.mjs";
import {plantIntent} from "./plants.mjs";
import {home,lightIntent} from "./home.mjs";
import {setCurtains} from "./indoor.mjs";

const registry=new WorldActionRegistry("hd0");
registry.register(hd0Catalog);
const body=createPerformance(), face=createPerformance();
// The existing Escape handler checks this before consuming a key in the UI.
export const soloPending=s=>preparing(s)||!!body.active(s)?.local || !!s?.house?.joint;
export function jointPhase(s){
  const phase=s.house?.joint?.phase;
  // A screen may still be in use by one person after the other walks away.
  if(phase&&s.activities?.shared?.day&&s.activities.shared.away!=null)return "blocked";
  return phase==="leaving"?"blocked":phase;
}
const route={sofa:"herSofa",desk:"herDeskSeat",bed:"herBedSeat",stand:"herUp"};
const lamps={lamp_dim:1,lamp_bright:2,lamp_off:0};
const curtains={curtain_open:1,curtain_close:0,curtain_auto:"auto"};
const has=(list,id)=>list.some(x=>x.id===id);
export function setWorldObjects(s,enabled){
  if(!s?.house)return;
  s.house.objectsGranted=enabled===true;
  if (!s.house.objectsGranted) {
    cancelPreparation(s);
    if (body.active(s)?.local || s.house.joint) stopSkill(s,"changed");
  }
}

function directGesture(s,id) {
  const {dwelling,foreground,held}=s.house;
  return hd0CanGesture(id,{doing:dwelling?.active?.[0],activity:foreground,hand:held,device:residentDevice(s)});
}

// A menu is only an observation. Both entry points consult the same live
// resources again at selection; speech, a phase label or an elapsed interval
// never grant the body.
function allowed(s, context, id, confirming = false) {
  const {seat,activity,fish,free,seated} = context;
  const h = s.house;
  if (!context.live || !h || h.local || s.rehearsal) return "offline";
  if (h.withdrawn || h.changed) return "paused";
  const world = h.dwelling;
  if (id === "leave") return (h.pair || h.joint) && h.joint?.phase !== "leaving" || "not_needed";
  if (has(hd0Gestures,id)) {
    if (!directGesture(s,id) || ["sleep","wash"].includes(s.daily?.id) ||
        s.activities?.actors[1].task === "nap" ||
        (h.affection && h.affection.phase !== "walking")) return "busy";
    if (id === "wave" && (s.daily || s.activities?.actors[1].book || h.pair || s.tea || s.meal || s.sofa?.pillow ||
        s.objects?.job || s.hug || s.pat || s.places?.active >= 0 ||
        s.sofa?.pads?.some(p => p.who === 1))) return "busy";
    return true;
  }
  if (hd0DeviceBusy(residentDevice(s)) && !hd0HandsFree(id)) return "busy";
  if (preparing(s)) return "busy";
  if (id === "break_activity") return world?.active ? h.objectsGranted || "permission" : "not_needed";
  if (world?.active || body.active(s) || (!confirming && h.ask) || h.joint || h.moving ||
      h.affection || s.night?.slots?.some(Boolean)) return "busy";
  if (touches.includes(id)) {
    if (!h.allowAffection || h.touchStopped) return "permission";
    return permits(scopeFor(s,id),id) || "location";
  }
  if (id === "invite") return !h.pair || "busy";
  if (Object.hasOwn(hd0Join,id)) {
    if (!free || h.pair) return "busy";
    if (seat !== "sofa" || !seated) return "location";
    if (id === "tea" && s.tea) return "busy";
    if (id === "sit_with" && fish === "sofa") return "not_needed";
    return ["tea","sit_with"].includes(id) || hd0Join[id] === activity || "requires_partner";
  }
  const writer = world && hd0Writes(id);
  const company = world && has(hd0Company,id);
  if (!writer && !company && !has(hd0Local,id)) return "unsupported";
  if (!h.objectsGranted) return "permission";
  if (writer && id === "refill" && h.pair?.kind === "tea" && s.tea?.phase === "served")
    return world.available.includes(id) || "not_needed";
  if (!free || h.pair || blocked(s,1) || service(s)) return "busy";
  if (writer) {
    if (id.startsWith("curtain_") && s.windowPreview) return "busy";
    return world.available.includes(id) || "not_needed";
  }
  if (company) return companyReady(s,context,id);
  if (has(hd0Places,id)) return (id === "stand" ? fish !== "away" : fish !== id) || "not_needed";
  if (has(hd0Plants,id)) {
    const [action,pot] = id.split("_"), item = garden(s).pots[pot];
    if (!item) return "location";
    return !(action === "water" && moist(item) || action === "wipe" && clean(item)) || "not_needed";
  }
  if (Object.hasOwn(lamps,id)) return home(s).levels.floor !== lamps[id] || "not_needed";
  if (Object.hasOwn(curtains,id)) return !s.windowPreview && s.curtains !== curtains[id] || "not_needed";
  return "unsupported";
}
function companyReady(s,{seated,fish,activity},id) {
  if (id === "pillow")
    return seated && fish === "sofa" && s.places.roles[1].down > .93 && !s.sofa?.pillow || "location";
  if (activity === "read" || s.activities?.actors[0].book || blocked(s,0) || s.meal || s.sofa?.pillow) return "busy";
  return true;
}

export const stillAvailable = (s, context, id) => allowed(s, context, id, true) === true;

// Possible destinations after a real release. No hypothetical scene, no
// execution here. The changed room has to offer the action in its own right.
export function nextSkills(s, context) {
  const h = s.house;
  if (!h.dwelling?.active || !h.objectsGranted || !context.live || !context.free ||
      h.changed || h.local || h.moving || h.withdrawn || h.ask || h.joint || h.pair ||
      body.active(s) || hd0DeviceBusy(residentDevice(s)) || blocked(s,1) || service(s)) return [];
  const goals = touches.filter(kind => permits(contactPosture(s,kind),kind));
  if (context.fish !== "away") goals.push("stand");
  for (const seat of ["sofa","desk","bed"]) if (context.fish !== seat) goals.push(seat);
  if (companyReady(s,context,"sleep_with") === true) goals.push("sleep_with");
  return goals;
}

export function residentMenu(s,context) {
  // Studio can arrange to rest a book first; an immediate offer cannot.
  const menu = registry.inspect({actor:"resident",revision:context.revision,availability:id =>
    has(hd0Gestures,id) || (s.house.dwelling ? id === "stand" : has(hd0Local,id)) ||
      touches.includes(id) && directGesture(s,id)
      ? allowed(s,context,id) : "unsupported"});
  const eyes = menu.available.includes("look") && !s.house.affection && !s.house.speechFocus;
  return eyes ? [...menu.available,"glance","listen"] : menu.available;
}

export function openSkills(s,read,source="studio",only,onTrace) {
  let trace = onTrace;
  const port = registry.open(() => {
    const c = read();
    return {actor:"resident",revision:c.revision,availability:id =>
      only && !only.includes(id) ? "unsupported" : allowed(s,c,id)};
  }, {onReceipt:r => trace?.({...r, shown:wasShown(port)})});
  if (source !== "preview") trace ??= trackTurn(port.menu,source,!!s.house.dwelling);
  return {port,trace};
}

export function startSkill(s,id,port,nonce,join,source="studio") {
  const h = s.house;
  if (has(hd0Gestures,id)) {
    face.interrupt(s,"interrupted");
    const beat = {start:s.now, kind:id, duration:2.27};
    return face.start(s,{port,beat,cancel() {
      if (h.beat === beat) beat.out ??= s.now;
    }}, () => {
      h.beat = beat;
      return true;
    });
  }
  if (id === "invite") return true; // spoken invitation only, no partner movement
  if (id === "leave") {
    if (!h.joint) return join(id);
    stopSkill(s,"interrupted","resident");
    return true;
  }
  if (Object.hasOwn(lamps,id)) {
    lightIntent(s,"home:light:floor:"+lamps[id]);
    return home(s).levels.floor === lamps[id];
  }
  if (Object.hasOwn(curtains,id)) return setCurtains(s,curtains[id]) && s.curtains === curtains[id];
  const job = {id,port,owner:h,local:has(hd0Local,id) || has(hd0Company,id)};
  return body.start(s,job,() => {
    if (has(hd0Company,id)) {
      if (id === "pillow") {
        sofaIntent(s,"sofa:pillow:1",()=>{});
        job.pillow = s.sofa?.pillow;
        if (!job.pillow) return false;
      } else if (id === "meal_with") {
        mealIntent(s,"meal:cook:1");
        job.meal = s.meal;
        if (job.meal?.maker !== 1) return false;
      } else {
        const kind = ({game_with:"game",tv:"tv",web_with:"web",sleep_with:"sleep"})[id];
        dayIntent(s,"life:"+kind);
        job.day = s.daily;
        if (job.day?.id !== kind) return false;
      }
      h.joint = beginJoint(job.day ?? job.pillow ?? job.meal,["visitor","resident"]);
    } else if (touches.includes(id)) {
      if (!beginAffection(s,id,{id:nonce,source})) return false;
      job.touch = h.affection;
      job.cancel = () => { if (s.house.affection === job.touch) cancelAffection(s,false); };
    } else if (Object.hasOwn(hd0Join,id)) {
      if (!join(id)) return false;
      job.pair = h.pair;
      job.cancel = () => { if (s.house === h && h.pair === job.pair) join("leave"); };
    } else if (has(hd0Plants,id)) {
      const [action,pot] = id.split("_");
      plantIntent(s,"plant:"+action+":1:"+pot);
      const p = s.plants?.job;
      if (!p || p.id !== pot || p.maker !== 1 || p.action !== action) return false;
      job.plant = p;
      job.cancel = () => { if (s.plants?.job === p) plantIntent(s,"plant:stop"); };
    } else if (has(hd0Places,id)) {
      job.place = id;
      job.cancel = () => retireJourney(s,job);
      if (!assignLeg(s,job,route[id])) {
        retireJourney(s,job);
        return false;
      }
    } else return false;
    return true;
  });
}

export function immediate(s,port) {
  if (port.receipt.stage === "started" && body.active(s)?.port !== port && face.active(s)?.port !== port)
    port.report("completed");
}
// Entry can complete while the activity is still running. Track its exact
// instance independently; a later solo task must never be stopped by an old job.
function syncJoint(s){
  const h=s.house, session=h.joint;
  if(!session)return;
  const v=session.witness;
  let signal;
  if(v===s.daily&&!v.night){
    if(v.phase==="leaving")signal="superseded";
    else if(v.phase==="doing")signal="arrived";
  }else if(v===s.sofa?.pillow){
    if(v.next!==v.guest)signal="superseded";
    else if(v.k>.99)signal="arrived";
  }else if(v===s.meal&&!v.stopped&&v.phase!=="done"){
    if(v.phase==="eat")signal="arrived";
  }else signal="departed";
  if(!signal)return;
  const next=advanceJoint(session,v,{type:signal});
  if(next.phase==="ended")delete h.joint;
  else h.joint=next;
}
function withdrawJoint(s,why,member){
  const h=s.house, session=h?.joint;
  if(!session)return;
  const v=session.witness;
  const next=advanceJoint(session,v,why==="interrupted"?{type:"withdraw",member}:{type:"superseded"});
  if(next===session)return;
  h.joint=next;
  if(v===s.daily&&!v.night&&v.phase!=="leaving"){
    const shared=s.activities?.shared;
    // Do not send an already detached visitor through the joint rise routine.
    if(shared?.day===v.serial&&shared.away===0)leaveDay(s,"herUp");
    else dayIntent(s,"life:end");
  }
  if(v===s.meal&&v.phase!=="done")mealIntent(s,"release");
  if(v===s.sofa?.pillow)sofaIntent(s,"sofa:rise",()=>{});
}
export function stopSkill(s,why="interrupted",member="visitor",port) {
  if (!port) cancelPreparation(s);
  face.interrupt(s,why,port);
  if (!port) withdrawJoint(s,why,member);
  body.interrupt(s,why,port);
}

// Called only after the page successfully paints the live rig. The same
// pose cannot confirm a second take, or a stand which finished off screen.
export function presentedSkill(s,shot) {
  const h = s?.house;
  if (!h || shot?.body !== h || shot.now !== s.now ||
      h.local || h.changed || s.rehearsal || h.withdrawn) return;
  const e = face.active(s);
  if (e && e.beat === h.beat && shot.gesture === e.beat && e.beat.out == null)
    face.presented(s,e);
  const j = body.active(s);
  if (!j || j.owner !== h) return;
  if (j.touch) {
    if (h.allowAffection && !h.touchStopped && !j.touch.cancelled && j.touch.contact &&
        j.touch === h.affection && shot.touch === j.touch) body.presented(s,j);
    return;
  }
  if (j.place && ownsLeg(s,j,1) && s.places && s.places.roles[1].phase !== "idle" ||
      j.plant && s.plants?.job === j.plant || j.day && s.daily === j.day ||
      j.meal && s.meal === j.meal || j.pillow && s.sofa?.pillow === j.pillow ||
      j.pair && h.pair === j.pair) body.presented(s,j);
}

export function watchSkill(s) {
  syncJoint(s);
  const h = s.house;
  if (h.beat && s.now-h.beat.out >= .29) delete h.beat;
  if (h.local || s.rehearsal || h.changed || h.withdrawn || (h.joint && !h.objectsGranted))
    return stopSkill(s,"changed");
  const e = face.active(s);
  if (e) {
    if (e.beat !== h.beat || e.beat.out != null) face.interrupt(s,"interrupted");
    else if (s.now-e.beat.start >= e.beat.duration) face.finish(s,e);
  }
  if (h.beat && s.now-h.beat.start >= h.beat.duration) delete h.beat;
  const j = body.active(s);
  if (!j) return;
  if (h !== j.owner || j.local && !h.objectsGranted ||
      hd0DeviceBusy(residentDevice(s)) && !hd0HandsFree(j.id)) return stopSkill(s,"changed");
  const cancel = () => body.interrupt(s,"interrupted",j.port);
  if (j.day) {
    if (j.day !== s.daily || j.day.phase === "leaving" || j.day.night) return cancel();
    if (j.day.phase === "doing" && (["game_with","sleep_with"].includes(j.id) || j.day.live))
      body.finish(s,j,true);
  } else if (j.meal) {
    if (j.meal !== s.meal || j.meal.stopped) return cancel();
    if (j.meal.phase === "done") body.finish(s,j,true);
  } else if (j.pillow) {
    if (j.pillow !== s.sofa?.pillow || j.pillow.next !== j.pillow.guest) return cancel();
    if (j.pillow.k > .99) body.finish(s,j,true);
  } else if (j.touch) {
    if (j.touch.cancelled) return cancel();
    if (j.touch.contact) j.port.report("contact");
    if (h.affection !== j.touch) body.finish(s,j);
  } else if (j.pair) {
    if (h.pair !== j.pair) return cancel();
    if (j.pair.phase === "joined") body.finish(s,j,true);
  } else if (j.plant) {
    const v = j.plant;
    if (v.cancelled) return cancel();
    if (s.plants?.job !== v) {
      const last = s.plants?.last;
      body.finish(s,j,last?.actor === 1 && last.id === v.id && last.action === v.action && !last.cancelled &&
        (v.action === "check" || v.action === "water" && last.ml > 0 || v.action === "wipe" && last.wiped));
    }
  } else if (j.place) {
    if (!ownsLeg(s,j,1)) return cancel();
    const r = s.places?.roles[1];
    const reached = legReady(s,j,1) && (j.place === "stand" ? !r?.seat && !r?.want :
      r?.seat === j.place && r.want === j.place && r.phase === "idle" && r.down > .93);
    if (reached || s.places?.blocked > s.now) {
      retireJourney(s,j);
      body.finish(s,j,reached);
    }
  }
}
