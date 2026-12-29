import { blocks, clear, hdZone } from "../scene/floor.mjs";
import { residentLabel } from "../scene/label.mjs";
import { createEncounter } from "./encounter.mjs";
import { observeResident } from "./resident-feed.mjs";
import { visitSettings } from "./visit.mjs";

// A pose is not evidence that anyone was looking. Only the rig can acknowledge it.
const occluders=blocks.filter(x=>x[6]>=.77);
export function proximity(s) {
  const {p,a}=s, [me,her]=s.places?.roles??[];
  const d=Math.hypot(p.x-a.x,p.z-a.z);
  if (!Number.isFinite(d)||d>1.55) return null;
  if ([me,her].every(r=>r?.seat==="sofa" && (r.slot===0||r.slot===1) &&
      r.down>.93 && r.phase==="idle") && me.slot!==her.slot) return "beside";
  const u=[p.x,p.z], v=[a.x,a.z];
  if (hdZone(u)!==hdZone(v)||!clear(u,v,occluders)) return null;
  const front=Math.sin(a.yaw)*(p.x-a.x)-Math.cos(a.yaw)*(p.z-a.z);
  return front>-.15*d?"near":null;
}

export function contactView({current, synced, client, toast, remark, busy, connect, observe, closeStudio}) {
  const enabled=name=>document.documentElement?.hasAttribute?.("data-"+name)===true;
  if (!enabled("together")) return null;
  const studio=enabled("studio-chat");
  const prefs={studio,visit:studio && enabled("visit"),share:studio,chat:true,actions:true,busy:false};
  let looking, paintedScene, suspended=false;
  const foreground=()=>!document.hidden && document.hasFocus?.()!==false;
  const live=s=>foreground() && !!s?.house && !s.house.local && !s.rehearsal && synced(s);

  function read() {
    const {s,ai}=current();
    if (!live(s)) return null;
    const h=s.house, visitor=ai.surroundings?.(s);
    const near=proximity(s), [me,her]=s.places?.roles??[];
    const share=prefs.share && enabled(near?"attune":"life-link");
    const occupied=!!(prefs.busy || busy?.() || h.chatPending || h.ask ||
      s.night?.slots?.[0] || ["nap","sleep","wash","groom"].includes(visitor?.activity));
    const actions=prefs.actions && near && !occupied ? ai.residentActions?.(s)??[] : [];
    return {
      near, at:near==="beside"?"seat":near?"near":"room",
      ...(near==="beside"?{seat:me.slot===0?"sofaWindow":"sofaInner"}:{}),
      busy:occupied, share, chat:prefs.chat, actions, enabled:prefs.actions,
      ...(share&&visitor?{activity:visitor.activity}:{}),
      ...(share&&near&&!occupied&&enabled("sky-link")?{weather:true}:{}),
      // These keys stay local. Never pass coordinates, input text or room objects.
      place:[me?.seat,me?.slot,me?.want,me?.phase,s.p.speed>.045].join("/"),
      resident:[h.support,her?.seat,her?.slot,her?.want,her?.phase,h.discontinuity].join("/"),
    };
  }

  function stopLooking(relax=false) {
    if (!looking) return;
    const {s,pose,finish}=looking;
    looking=undefined;
    if (s.house?.attention===pose) {
      delete s.house.attention;
      if (relax && pose.kind==="listen") s.house.settling={id:pose.id,at:s.now};
    }
    finish?.(false);
  }
  function look(s,offer,{signal,current:valid}) {
    stopLooking();
    const pose={id:Number(offer.id),kind:offer.kind,start:s.now,
      duration:offer.kind==="listen"?4:1.6};
    delete s.house.settling;
    s.house.attention=pose;
    return new Promise(resolve=>{
      const abort=()=>{if (looking?.pose===pose) stopLooking();};
      const finish=shown=>{signal.removeEventListener("abort",abort);resolve(shown);};
      looking={s,pose,finish,valid};
      signal.addEventListener("abort",abort,{once:true});
    });
  }
  function rendered(id) {
    if (!looking?.finish || looking.pose.id!==id) return;
    const {s,pose,finish,valid}=looking;
    if (s!==current().s || !live(s) || s.house.attention!==pose || !valid()) return stopLooking();
    delete looking.finish;
    finish(true);
  }
  function present(offer, lease) {
    const {s,ai}=current(), {kind,id}=offer, {signal}=lease;
    if (!live(s)) return false;
    if (kind==="say") return remark?.({id:"encounter:"+id,say:offer.text,voice:offer.voice===true,
      requested:offer.replyTo!==undefined,started:performance.now(),signal,current:lease.current});
    if (kind==="glance"||kind==="listen") return look(s,offer,lease);
    if (!ai.residentSkill || !lease.started()) return "rejected";
    return new Promise(resolve=>{
      const end=(status,detail,shown)=>resolve(status==="completed"?shown===true:status);
      if (!ai.residentSkill(s,[kind],kind,id,end,signal)) resolve("rejected");
    });
  }

  const changed=visitSettings(document,prefs,{enter,leave,retry,sample(key) {
    if (key==="share" && !prefs.share) {
      closeStudio?.();
      const {s,ai}=current();
      if (s?.house) ai?.endCompany?.(s);
    }
    if (key==="actions" && !prefs.actions) stopLooking();
    sample();
  }});
  const feed=observeResident({client,connect,observe,connected:sample,disconnected,
    receive:msg=>page.receive(msg),replaced:()=>disconnected("replaced")});
  const page=createEncounter({read,present,changed,close:feed.restart,send:feed.send});
  delete current().s?.house?.visitorInput;
  changed(page);

  function release() {
    stopLooking();
    const {s,ai}=current();
    if (s?.house) {
      delete s.house.visitorInput;
      delete s.house.settling;
      ai?.endCompany?.(s);
    }
  }
  function disconnected(reason) {
    paintedScene=undefined;
    page.disconnected(reason);
    release();
  }
  function retry() { if (!suspended) feed.retry(); }
  function enter() {
    if (suspended || !prefs.visit || !foreground() || page.here) return;
    retry();
    page.enter();
  }
  function leave() {
    page.leave();
    release();
  }
  function sample() {
    if (page.online) page.sample();
    else if (feed.stream && paintedScene===current().s && live(paintedScene)) page.connected();
  }
  function frame(visible=true) {
    const {s}=current();
    const input=s?.house?.visitorInput;
    if (input) delete s.house.visitorInput;
    if (!visible) {
      if (!suspended) feed.stop();
      suspended=true;
      return;
    }
    if (suspended) {
      suspended=false;
      feed.start();
    }
    if (!live(s)) {
      paintedScene=undefined;
      if (page.online) page.sample();
      return;
    }
    paintedScene=s;
    if (input) enter();
    sample();
    if (looking) {
      const {pose}=looking;
      if (s!==looking.s || s.house.attention!==pose || !proximity(s))
        stopLooking();
      else if (s.now>=pose.start+pose.duration) stopLooking(true);
    }
  }
  function call() {
    if (!live(current().s)) return toast("实况尚未同步 · 没有呼唤");
    retry();
    const id=page.call(residentLabel+"？");
    toast(id?"已呼唤"+residentLabel:"当前无法呼唤 · 没有自动重发");
    return id;
  }
  addEventListener("blur",()=>{if(page.online || page.here)feed.stop();});
  addEventListener("focus",()=>{if (!suspended) feed.start();});
  feed.start();

  return {feed,frame,sample,call,enter,leave,rendered,reset:feed.restart,
    get near(){return page.online && page.here && page.reading?.share ? page.reading.near : null;},
    get sharing(){return prefs.share;},
    get stream(){return page.online?feed.stream:undefined;},
    use:page.use,seat:page.seat,activate:page.activate,outcome:page.outcome};
}
