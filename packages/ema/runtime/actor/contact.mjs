// Presence is a short, client-bound lease, not speech, consent or an alarm.
import { hd0Labels, isHD0VisitorActivity } from "../../src/worlds/hd0-actions.ts";
import { exact, record, reject } from "../io.mjs";
import { responses } from "../hd0/dwelling.mjs";
import { LOCAL, continuity, number, reflection } from "./memory.mjs";

export const LEASE = 25, COOLDOWN = 45, VISIT_GAP = 15*60;
const nearby = cue => cue === "near" || cue === "beside";

// A line of speech is optional, independent of any gesture.
export function publicLine(q,raw,note) {
  if (!q.contact || typeof raw!=="string") return null;
  if (!raw || [...raw].length > 108 || /[\p{C}\p{Z}]/u.test(raw.replaceAll(" ","")) ||
      /[<>{}\[\]/*\x60]|https?:|www\.|@|\p{Nd}{6}/iu.test(raw)) return null;
  const text = raw.trim();
  if (!text || /^[（(]/u.test(text)) return null;
  if ([...text].length >= 4 && reflection.copiesPrivate(text,q,note)) return null;
  return text;
}

function valid(req,lens) {
  const {op,cue,visitor:v} = req;
  if (!["call","visit","near","gone","shown","spoken"].includes(op)) return false;
  const keys = ["op","client","revision"];
  if (lens || req.lens === true) keys.push("lens");
  if (op === "gone") {
    if (req.depart === true) keys.push("depart");
  } else if (op === "shown" || op === "spoken") {
    keys.push("id");
  } else keys.push("cue");

  if (op === "near" && cue === "room") {
    if (typeof req.ambient !== "boolean") return false;
    keys.push("ambient");
    if ("roomActivity" in req) {
      if (!isHD0VisitorActivity(req.roomActivity)) return false;
      keys.push("roomActivity");
    }
  } else if ((op === "near" || op === "call") && "visitor" in req) {
    if (!nearby(cue) || !exact(v,["seat","activity"]) ||
        !["sofa","bed","desk","away"].includes(v.seat) || !isHD0VisitorActivity(v.activity)) return false;
    keys.push("visitor");
    if (op === "near" && "ambient" in req) {
      if (typeof req.ambient !== "boolean") return false;
      keys.push("ambient");
      if ("sky" in req) {
        if (!req.ambient || !["clear","cloudy","fog","rain","snow","storm"].includes(req.sky)) return false;
        keys.push("sky");
      }
    }
    if ("touch" in req) {
      if (req.touch !== "gentle" && !(req.touch === "all" &&
          ["sofa","away"].includes(v.seat) && v.activity !== "read")) return false;
      keys.push("touch");
    }
    if ("localV2" in req) {
      if (!Number.isInteger(req.localV2) || req.localV2 <= 0 || req.localV2 >= 2**LOCAL.length) return false;
      keys.push("localV2");
    }
  }
  return exact(req,keys);
}

export class Contact {
  constructor() {
    this.receipts = new Map();
    this.departureWitness = null;
    this.clear();
  }

  clear(witness = {}) {
    this.enabled = this.occupied = false;
    this.client = this.place = null;
    this.sky = this.cue = this.effect = this.visitor = this.room_activity = null;
    this.sampled = this.until = this.freeze = 0; // A gaze never suspends the reader.
    this.witness = witness;
    this.session = {};
    this.receipts.clear();
    this.changes = [];
    this.local = [];
    this.allow = [];
  }

  available(l,now) {
    this.changes = this.changes.filter(([t]) => now >= t && now-t < 18);
    if (this.until <= now || (this.client && this.place !== l.habitat.at)) this.clear();
    return nearby(this.cue) || this.cue === "room" ? this.cue : null;
  }

  observe(l,q,now) {
    const cue = this.available(l,now);
    if (!cue) return;
    q.contact = cue;
    if (cue === "room") {
      if (this.room_activity) q.roomActivity = this.room_activity;
      return;
    }
    if (this.visitor) {
      q.visitor = {...this.visitor};
      if (this.changes.length) q.recentNearby = this.changes.map(([,v]) => v);
    }
    if (l.dwelling.current || l.habitat.hand !== null) return;
    if (this.allow.length) q.touches = [...this.allow];
    if (this.local.length) q.nearbySkills = [...this.local];
  }

  reply(l,now) {
    const f = this.effect;
    if (!f || f.revision !== l.habitat.revision || this.until <= now) return {ok:true};
    const free = l.habitat.hand === null && !l.dwelling.current && now < f.expires;
    const remark = now < f.expires && f.remark;
    const touch = free && this.allow.includes(f.touch) && f.touch;
    const skill = free && this.local.includes(f.skill) && f.skill;
    delete f.remark;
    delete f.touch;
    delete f.skill;
    if (f.end <= now && !remark && !touch && !skill) return {ok:true};
    const remaining = end => Math.max(0,Math.min(9000,Math.trunc((end-now)*1000)));
    const out = {ok:true, id:f.id, focus:f.focus, revision:f.revision, cue:f.cue, remaining:remaining(f.end)};
    if (touch || skill) out.actionRemaining = remaining(f.expires);
    if (touch) out.touch = touch;
    if (skill) out.skill = skill;
    if (remark) {
      for (const [id,r] of this.receipts) if (r.until <= now) this.receipts.delete(id);
      this.receipts.set(f.id,{until:Math.min(now+22,this.until), client:this.client, revision:f.revision, remark});
      out.remark = remark;
    }
    return out;
  }

  async seated(l,req,now) {
    if (l.dwelling.current) return reject("busy");
    if (!exact(req,["op","client","revision","seat","kind"]) ||
        !["sofaInner","sofaWindow"].includes(req.seat) ||
        !["sit","tea","listen","read"].includes(req.kind)) return reject("invalid");
    this.available(l,now);
    if (this.client && this.client !== req.client) return reject("busy");
    if (number(req.revision) !== l.habitat.revision) return reject("stale");
    if (l.pause || l.habitat.hand !== null) return reject("busy");
    // A receipt for an observed arrival. No inference, reading progress,
    // visitor book, new clock, or action until both servings have arrived.
    const res=await l.interact({...req,op:"seat"},now);
    if (res?.ok) this.clear();
    return res;
  }

  acknowledge(l,req,now) {
    const key = number(req.id), j = l.journal;
    if (req.op === "spoken") {
      // Only the matching display receipt can publish a line. The packet
      // contains an id, never visitor text; a pose is insufficient.
      const proof = this.receipts.get(key);
      if (!proof || proof.until <= now || proof.client !== req.client || proof.revision !== req.revision)
        return reject("stale");
      this.receipts.delete(key);
      if (!j.safe(j.shown,key,now,"displayed")) return reject("unconfirmed");
      continuity.publish(l,now,proof.remark);
      return {ok:true};
    }
    const f = this.effect;
    if (!f || f.focus === "stay" || f.end < now || key !== f.id) return reject("stale");
    const ok = j.safe(j.shown,key,now);
    this.effect = null;
    return ok ? {ok:true} : reject("unconfirmed");
  }

  async signal(l,req,now) {
    if (!record(req) || typeof req.client !== "string" || !/^[a-f0-9-]{36}$/.test(req.client))
      return reject("invalid");
    const {op,client,cue,visitor} = req;
    if (op === "house" || op === "serve") return l.interact(req,now);
    if (op === "seated") return this.seated(l,req,now);
    const lens = ["visit","near","call"].includes(op) && req.lens === "quad-v1";
    if (!valid(req,lens)) return reject("invalid");
    this.available(l,now);
    if (this.client && this.client !== client) return reject("busy");
    if (op === "gone") {
      const w = this.departureWitness;
      if (req.depart === true && w?.client === client && now >= w.at && now-w.at < 35) {
        l.departed = Math.trunc(now);
        this.departureWitness = null;
        l.persist();
      }
      this.clear();
      return {ok:true};
    }
    if (["call","visit","near"].includes(op)) {
      if (l.departed) {
        l.departed = 0;
        l.persist();
      }
    }
    // The caption belongs to its original scene, not the latest frame.
    if (op === "spoken") return this.acknowledge(l,req,now);
    if (number(req.revision) !== l.habitat.revision) return reject("stale");
    if (op === "shown") return this.acknowledge(l,req,now);
    if (op === "visit") {
      if (cue !== "arrival") return reject("invalid");
      // Check a live busy indication before replacing its lease.
      if (l.dwelling.current?.id === "sleep" || this.occupied) return reject("busy");
      if (now-l.last_visit < VISIT_GAP) return reject("cooldown");
      if (l.errors || now-l.last_attention < COOLDOWN) return reject("busy");
    } else if (!nearby(cue) && cue !== (op === "call" ? "voice" : "room")) return reject("invalid");
    if (cue === "beside" && !["sofaWindow","sofaInner","desk","bed"].includes(l.habitat.at))
      return reject("invalid");
    if (op !== "near" && (l.turn || l.stepping || op === "call" && l.errors)) return reject("busy");
    if (op === "call" && now-l.last_attention < COOLDOWN) return reject("cooldown");

    const trail = [];
    const sameVisitor = this.client===client && this.visitor && visitor && nearby(this.cue) && nearby(cue);
    if (visitor && nearby(cue)) {
      if (sameVisitor) {
        trail.push(...this.changes);
        if (cue !== this.cue) trail.push([now,cue]);
        if (visitor.activity !== this.visitor.activity) trail.push([now,visitor.activity]);
      } else trail.push([now,cue]);
    }
    // A new distance or a withdrawn offer retires any pending caption, not
    // what the same visitor and actor still see together at this place.
    const changed = this.visitor?.seat !== visitor?.seat || this.visitor?.activity !== visitor?.activity;
    const paused = req.ambient === false && !this.occupied;
    const withdrawn = req.ambient === undefined && (this.enabled || this.occupied);
    if (this.cue !== cue || op === "near" && (changed || paused || withdrawn))
      this.clear(sameVisitor && req.ambient !== undefined ? this.witness : undefined);
    this.changes = trail.slice(-3);
    this.client = client;
    this.cue = cue;
    this.visitor = visitor ? {...visitor} : null;
    this.room_activity = req.roomActivity ?? null;
    this.local = LOCAL.filter((_,i) => req.localV2 & (1<<i));
    this.allow = req.touch === "all" ? ["hug","pat","kiss"] : req.touch === "gentle" ? ["pat","kiss"] : [];
    this.place = l.habitat.at;
    this.sky = req.sky ?? null;
    this.until = now+LEASE;
    if (op !== "near") return {attention:op};

    this.departureWitness = {client,at:now};
    this.enabled = req.ambient === true;
    this.occupied = req.ambient === false;
    this.sampled = now;
    return this.reply(l,now);
  }

  // Only this visit supplies its own gestures. A brief change may also
  // suggest a physical response; arriving or calling never grants one.
  offer(l,turn,now) {
    const {kind,q}=turn;
    turn.contact=q.contact=this.cue;
    if (kind!=="timer") {
      if (kind==="ambient") {
        q.window=true;
        q.allowed=responses(l,now,q.nearbyChanges??[],q.allowed);
      } else {
        this.effect=null;
        q.allowed=[];
        q.event=kind==="visit"?"arrival":"call";
        if (kind==="visit") l.last_visit=Math.trunc(now);
        else l.last_attention=Math.trunc(now);
      }
      q.offers=q.offers.filter(o=>q.allowed.includes(o.action));
      if (kind!=="call") {
        delete q.touches;
        delete q.nearbySkills;
      }
    }
    if (q.contact!=="room") q.offers.push(
      {id:"room.glance",label:"看一眼",focus:"glance"},
      {id:"room.listen",label:"留心听一会儿",focus:"listen"},
      ...(q.touches??[]).map(touch=>({id:"room."+touch,label:hd0Labels[touch],touch,focus:"glance"})),
      ...(q.nearbySkills??[]).map(skill=>({id:"room."+skill,label:hd0Labels[skill],skill,focus:"glance"})),
    );
  }

  valid(l,turn,now) {
    const {kind,q,session,start,contact}=turn;
    if (l.closed || l.active && !l.active() || turn.interrupted || !this.client || session!==this.session ||
        now<start || now>=this.until || this.place!==l.habitat.at || this.cue!==contact ||
        q.visitor?.seat!==this.visitor?.seat || q.visitor?.activity!==this.visitor?.activity) return false;
    if (kind==="timer") return !this.occupied;
    return kind!=="ambient" || this.enabled && now-start<21 && l.dwelling.current?.id!=="sleep";
  }

  async accept(l,turn,answer,clock) {
    const {q,pending,receipt,revision,serial}=turn, j=l.journal;
    let now=clock();
    if (!this.valid(l,turn,now)) return "expired";
    const remark=publicLine(q,answer.speech,answer.note);
    // Speech alone never selects from the household menu.
    if (!receipt && (revision!==l.habitat.revision ||
        (pending || !remark) && serial!==l.dwelling.rev)) return "expired";
    const {action,focus="stay",touch,skill}=pending??{};
    const pose={focus};
    if (l.habitat.hand===null && !l.dwelling.current) {
      if (this.allow.includes(touch)) pose.touch=touch;
      if (this.local.includes(skill)) pose.skill=skill;
    }
    // "stay" keeps the Room camera still. Silence is not a chosen action.
    if (!receipt && (pending || remark)) j.safe(j.selected,{...pose,action,publicLine:remark});
    if (action) {
      const res=await l.command({op:"respond",key:j.key,serial,
        req:{action,revision,rows:q.nearbyChanges??[]}},now);
      if (!res.ok) return "expired";
      // World has started the action. Its revision is now different. The
      // original audience and permission, however, must still be the same.
      turn.receipt={id:pending.id,stage:res.execution.stage};
      l.persist(res.execution);
      now=clock();
      if (!this.valid(l,turn,now)) return "expired";
    }
    const duration=focus==="listen"?6:focus==="glance"?3:8;
    if (j.key!=null) this.effect={id:j.key,...pose,revision:l.habitat.revision,cue:turn.contact,
      end:now+duration,expires:Math.min(this.until,now+9),remark};
    return "ok";
  }
}

export function company(l,now) {
  const c=l.contact;
  // A stale availability hint cannot grant contact or lift an explicit busy lease.
  if (c.client && c.until>now && c.place===l.habitat.at && ["room","near","beside"].includes(c.cue) &&
      now>=c.sampled && (c.occupied || now-c.sampled<10)) {
    if (c.occupied || l.dwelling.current?.id==="sleep") return "occupied";
    if (!c.enabled) return "unknown";
    if (c.cue==="room") return "present";
    if (c.visitor) return "near";
  }
  const away=l.departed;
  return Number.isSafeInteger(away) && away>0 && !c.client && away<=now && now-away<86400 ? "away" : "unknown";
}
