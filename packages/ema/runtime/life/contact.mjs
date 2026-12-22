// Presence is a short, client-bound lease, not speech, consent or an alarm.
import { isHD0VisitorActivity } from "../../src/worlds/hd0-actions.ts";
import { residentCommand } from "../../src/worlds/resident.ts";
import { exact, record, reject } from "./io.mjs";
import { FAULTS, LOCAL, continuity, number, one } from "./memory.mjs";
import { habitat } from "./reading.mjs";
import * as dwelling from "./dwelling.mjs";
import * as course from "./course.mjs";
import * as eyes from "./eyes.mjs";

export const LEASE = 25, COOLDOWN = 45, VISIT_GAP = 15*60;
const nearby = cue => cue === "near" || cue === "beside";
const focus = ["glance","listen","stay"];
export const pick = p => record(p) ? one(p.focus,focus) : null;
export function length(p) {
  const f = pick(p);
  if (f !== "listen" && f !== "glance") return 0;
  return Math.max(2, number(p.hold,9) || (f === "listen" ? 6 : 3));
}

// Only a named, optional public utterance. No copied private passages, notes,
// reasoning or dialogue history, even if the proposal calls them public.
export function publicLine(q,p) {
  if (!q.contact || !pick(p) || typeof p.publicLine !== "string") return null;
  const raw = p.publicLine;
  if (!raw || [...raw].length > 108 || /[\p{C}\p{Z}]/u.test(raw.replaceAll(" ","")) ||
      /[<>{}\[\]/*\x60]|https?:|www\.|@|\p{Nd}{6}/iu.test(raw)) return null;
  const text = raw.trim(), chars = [...text];
  if (!text || /^[（(]/u.test(text)) return null;
  const privateInputs = [q.onMind,q.lines,q.items,q.previous,q.events,q.review?.previous?.feeling,
    p.review?.feeling,p.note,p.wish];
  while (privateInputs.length) {
    const item = privateInputs.pop();
    if (typeof item === "string") {
      if (([...item].length >= 4 && text.includes(item)) || (chars.length >= 4 && item.includes(text))) return null;
      for (let i=0; i+8 <= chars.length; i++) {
        if (item.includes(chars.slice(i,i+8).join(""))) return null;
      }
    } else if (item && typeof item === "object") {
      for (const value of Object.values(item)) privateInputs.push(value);
    }
  }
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
  constructor(view = eyes) {
    this.view = view;
    this.receipts = new Map();
    this.departureWitness = null;
    this.clear();
  }

  clear() {
    this.lens = this.enabled = this.occupied = false;
    this.eye = this.view_session = this.client = this.place = null;
    this.sky = this.freeSince = this.cue = this.effect = this.visitor = this.room_activity = null;
    this.sampled = this.until = this.freeze = 0; // A gaze never suspends the reader.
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

  commit(l,q,p,now,{key = l.journal.key} = {}) {
    if (!q.contact || !this.client) return;
    this.effect = null;
    this.freeze = 0;
    const focus = pick(p);
    if (this.place !== l.habitat.at || this.until <= now || !focus || key == null) return;
    const f = this.effect = {id:key, focus, revision:l.habitat.revision, end:now+(length(p)||8), cue:q.contact};
    // A one-shot action or caption may outlive a glance by one polling
    // interval, but never widen the original permission or extend the lease.
    const expires = Math.min(this.until,now+9);
    if (focus !== "stay" && ["rest","attention"].includes(p.action) && l.habitat.hand === null) {
      if (q.touches?.includes(p.touch)) Object.assign(f,{touch:p.touch, touch_until:expires});
      else if (!p.to && q.nearbySkills?.includes(p.skill)) Object.assign(f,{skill:p.skill, skill_until:expires});
    }
    const remark = publicLine(q,p);
    if (remark) Object.assign(f,{remark,expires});
  }

  reply(l,now) {
    const f = this.effect;
    if (!f || f.revision !== l.habitat.revision || this.until <= now) return {ok:true};
    const free = l.habitat.hand === null;
    const remark = now < f.expires && f.remark;
    const touch = free && this.allow.includes(f.touch) && now < f.touch_until && f.touch;
    const skill = free && this.local.includes(f.skill) && now < f.skill_until && f.skill;
    delete f.remark;
    delete f.touch;
    delete f.skill;
    if (f.end <= now && !remark && !touch && !skill) return {ok:true};
    const remaining = end => Math.max(0,Math.min(9000,Math.trunc((end-now)*1000)));
    const out = {ok:true, id:f.id, focus:f.focus, revision:f.revision, cue:f.cue, remaining:remaining(f.end)};
    if (touch || skill) out.actionRemaining = remaining(touch ? f.touch_until : f.skill_until);
    if (touch) out.touch = touch;
    if (skill) out.skill = skill;
    if (remark) {
      for (const [id,r] of this.receipts) if (r.until <= now) this.receipts.delete(id);
      this.receipts.set(f.id,{until:Math.min(now+22,this.until), client:this.client, revision:f.revision, remark});
      out.remark = remark;
    }
    return out;
  }

  seated(l,req,now) {
    if (l.dwelling.current) return reject("busy");
    if (!exact(req,["op","client","revision","seat","kind"]) ||
        !["sofaInner","sofaWindow"].includes(req.seat) ||
        !["sit","tea","listen","read"].includes(req.kind)) return reject("invalid");
    this.available(l,now);
    if (this.client && this.client !== req.client) return reject("busy");
    if (number(req.revision) !== l.habitat.revision) return reject("stale");
    if (l.pause || l.prevent || l.errors || l.habitat.hand !== null) return reject("busy");
    // A receipt for an observed arrival. No inference, reading progress,
    // visitor book, new clock, or action until both servings have arrived.
    if (req.seat !== l.habitat.at) {
      const plan = {action:"move",to:req.seat};
      habitat.validate_target(l,plan);
      habitat.commit(l,plan,now);
      l.until = false;
      l.outcome = "move";
      habitat.mark(l);
    }
    if (req.kind === "tea") l.dwelling = residentCommand({op:"shared-tea",dwelling:l.dwelling,now});
    l.habitat.revision++;
    this.clear();
    l.persist();
    l.emit(now);
    return {ok:true};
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
      course.receipt(l,key,"displayed",now);
      continuity.publish(l,now,proof.remark);
      return {ok:true};
    }
    const f = this.effect;
    if (!f || f.focus === "stay" || f.end < now || key !== f.id) return reject("stale");
    const ok = j.safe(j.shown,key,now);
    this.effect = null;
    return ok ? {ok:true} : reject("unconfirmed");
  }

  async signal(l,req,now,clock = () => now) {
    if (!record(req) || typeof req.client !== "string" || !/^[a-f0-9-]{36}$/.test(req.client))
      return reject("invalid");
    const {op,client,cue,visitor} = req;
    if (op === "house") return dwelling.studio(l,req,now);
    if (op === "serve") return dwelling.serve(l,req,now);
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
      l.onceAway = 0;
      l.lastPresence = Math.trunc(now);
      if (l.departed) {
        l.departed = 0;
        l.persist();
      }
    }
    if (number(req.revision) !== l.habitat.revision) return reject("stale");
    if (op === "shown" || op === "spoken") return this.acknowledge(l,req,now);
    if (op === "visit") {
      if (cue !== "arrival") return reject("invalid");
      // Check a live busy indication before replacing its lease.
      if (l.dwelling.current?.id === "sleep" || this.occupied) return reject("busy");
      if (now-l.last_visit < VISIT_GAP) return reject("cooldown");
      if (l.errors || now-l.last_attention < COOLDOWN) return reject("busy");
    } else if (!nearby(cue) && cue !== (op === "call" ? "voice" : "room")) return reject("invalid");
    if (cue === "beside" && !["sofaWindow","sofaInner","desk","bed"].includes(l.habitat.at))
      return reject("invalid");
    if (l.pause || l.prevent || (op === "call" && l.errors)) return reject("busy");
    if (op === "call" && now-l.last_attention < COOLDOWN) return reject("cooldown");

    const trail = [];
    if (visitor && nearby(cue)) {
      if (this.client === client && this.visitor && nearby(this.cue)) {
        trail.push(...this.changes);
        if (cue !== this.cue) trail.push([now,cue]);
        if (visitor.activity !== this.visitor.activity) trail.push([now,visitor.activity]);
      } else trail.push([now,cue]);
    }
    if (this.cue !== cue) {
      // A scoped view can survive arrival -> room -> near, not a visibility
      // gap or a change of client. Never carry over a prior action grant.
      const frame = lens && this.client === client && this.view.sweep(l,now);
      this.clear();
      if (frame) {
        frame.session = this.session;
        this.eye = frame;
      }
    }
    this.lens = lens;
    if (!lens) this.eye = null;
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
    if (op !== "near") return this.call(l,now,clock);

    this.departureWitness = {client,at:now};
    this.enabled = req.ambient === true;
    this.occupied = req.ambient === false;
    if (!this.enabled) this.freeSince = null;
    else if (this.freeSince === null || now-this.sampled > 11) this.freeSince = now;
    this.sampled = now;
    const before = l.habitat.revision;
    l.pulse?.sample(l,now);
    // New work changed the revision. Do not attach its receipt to an old heartbeat.
    return l.habitat.revision === before ? this.reply(l,now) : {ok:true};
  }

  async call(l,now,clock) {
    // No run_plan: attention cannot take a book, consume a wish, stop the
    // clock or steal the scheduled turn. Only confirmed usage settles a hold.
    const j = l.journal, visit = this.cue === "arrival", session = this.session;
    this.effect = null;
    j.safe(j.begin,l,now,visit ? "visit" : "call");
    if (j.key == null) return reject("unconfirmed");
    let result = "interrupted", failure = null;
    const previous = l.fault;
    try {
      if (visit) l.last_visit = Math.trunc(now);
      else l.last_attention = Math.trunc(now);
      l.persist();
      const rid = l.energy.hold(now);
      if (rid == null) {
        result = "budget";
        return reject("budget");
      }
      failure = "transport";
      const q = l.question(now);
      l.pulse?.discard(now);
      Object.assign(q,{contact:this.cue, allowed:["attention"], event:visit ? "arrival" : "call"});
      const encounter = () => visit && l.dwelling.current?.id !== "sleep" && !this.occupied;
      if (visit) {
        delete q.visitor;
        delete q.touches;
        delete q.nearbySkills;
        if (encounter()) {
          course.attach(l,q,now,j.key,false);
          if (q.courseFrame) q.courseFrame.company = "present";
        }
      }
      j.offered(l,q);
      const revision = l.habitat.revision;
      const answer = await l.attention_decision(this.view.offer(l,q,now));
      j.safe(j.context,answer);
      failure = one(answer?.cause,FAULTS) ?? "usage";
      if (!answer?.usage) throw Error("usage");
      l.energy.settle(rid,answer.usage);
      if (answer.error) throw Error("decision failed");
      failure = "format";
      const p = answer.plan;
      if (!pick(p) || p.action !== "attention") throw Error("invalid decision");
      const clean = {action:"attention", focus:p.focus, hold:length(p)};
      const line = publicLine(q,p);
      if (line) clean.publicLine = line;
      if (p.focus !== "stay") {
        if (q.touches?.includes(p.touch)) clean.touch = p.touch;
        else if (q.nearbySkills?.includes(p.skill)) clean.skill = p.skill;
      }
      j.selected(clean);
      const done = clock();
      if (done >= this.until || session !== this.session || revision !== l.habitat.revision) {
        result = "expired";
        return reject("expired");
      }
      this.commit(l,q,clean,done);
      this.view.resolve(l,q,answer,done);
      if (encounter()) course.finish(l,q,answer,clean,j,done,false);
      result = "ok";
      return this.reply(l,done);
    } catch (error) {
      if (error?.blocked === true) {
        l.prevent = true;
        result = "blocked";
        return reject("budget");
      }
      result = "failed";
      return reject("unconfirmed");
    } finally {
      const done = clock();
      if (result === "failed" || result === "blocked") l.fault = failure;
      j.safe(j.finish,l,done,result);
      if (!l.prevent) l.fault = previous;
      l.persist();
      l.emit(done);
    }
  }
}
