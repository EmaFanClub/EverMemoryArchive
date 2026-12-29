// Presence is a short, client-bound lease, not speech, consent or an alarm.
import { hd0ContactFields, hd0PresenceCue, hd0Nearby as nearby, hd0SkillObject,
  isHD0Destination } from "../../src/worlds/hd0-actions.ts";
import { exact, record, reject } from "../io.mjs";
import { hd0CallDuringBackoff } from "../../src/worlds/hd0-view.ts";
import { copies } from "../../src/cognition/private-quote.ts";
import { LOCAL, number } from "./journal.mjs";

export const LEASE = 25, COOLDOWN = 45, VISIT_GAP = 15*60;
const HANDOFF = 9; // Room deducts round-trip time from the remaining milliseconds.

const present=(c,l,now)=>!!c.client && now<c.until && c.place===l.habitat.at;
const handsFree=l=>!l.dwelling.current && l.habitat.hand===null;

// Both idle and busy visitors can be seen. Neither grants a gesture.
export function visibleVisitor(l,now) {
  const c=l.contact;
  return present(c,l,now) && c.enabled!==undefined && nearby(c.cue) && c.visitor!=null;
}

export function copiesPrivate(text,q,note) {
  return copies(text,[q.onMind,q.lines,q.items,q.book,q.previous,q.memories,q.review,q.events,note]);
}

// A line of speech is optional, independent of any gesture.
export function publicLine(q,raw,note) {
  if (!q.contact || typeof raw!=="string") return null;
  if (!raw || [...raw].length > 108 || /[\p{C}\p{Z}]/u.test(raw.replaceAll(" ","")) ||
      /[<>{}\[\]/*\x60]|https?:|www\.|@|\p{Nd}{6}/iu.test(raw)) return null;
  const text = raw.trim();
  if (!text || /^[（(]/u.test(text)) return null;
  if ([...text].length >= 4 && copiesPrivate(text,q,note)) return null;
  return text;
}

function valid(req) {
  const {op} = req;
  const keys = ["op","client","revision"];
  if (req.lens === true) keys.push("lens");
  if (op === "gone") {
    if (req.depart === true) keys.push("depart");
  } else if (op === "shown" || op === "spoken") {
    keys.push("id");
  } else if (op === "call" || op === "visit" || op === "near") {
    keys.push("cue");
    if (req.lens === "quad-v1") keys.push("lens");
  } else return false;

  if (op === "near" || op === "call") {
    const fields = hd0ContactFields(req,req.sky);
    if (!fields || "visitor" in req && !exact(req.visitor,["seat","activity"])) return false;
    // The direct port can see inherited or hidden grants that Object.keys omits.
    for (const key of ["visitor","touch","localV2","ambient","sky","roomActivity"]) {
      if (!(key in req)) continue;
      if (!Object.hasOwn(fields,key)) return false;
      keys.push(key);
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
    this.enabled = undefined; // The reported ambient bit: false = busy, absent = no offer.
    this.client = this.place = null;
    this.sky = this.cue = this.effect = this.visitor = this.room_activity = null;
    this.sampled = this.until = 0;
    this.session = {witness};
    this.receipts.clear();
    this.changes = [];
    this.local = [];
    this.allow = [];
  }

  available(l,now) {
    if (this.client && !present(this,l,now)) this.clear();
    if (!this.client) return null;
    this.changes = this.changes.filter(([t]) => now >= t && now-t < 18);
    return hd0PresenceCue("near",this.cue) ? this.cue : null;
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
  }

  reply(l,now) {
    const f = this.effect;
    if (!f || f.revision !== l.habitat.revision || !present(this,l,now)) return {ok:true};
    const free = handsFree(l) && now < f.expires;
    const remark = now < f.expires && f.remark;
    const touch = free && this.allow.includes(f.touch) && f.touch;
    const skill = free && this.local.includes(f.skill) && f.skill;
    delete f.remark;
    delete f.touch;
    delete f.skill;
    if (f.end <= now && !remark && !touch && !skill) return {ok:true};
    const remaining = end => Math.max(0,Math.min(HANDOFF*1000,Math.trunc((end-now)*1000)));
    const out = {ok:true, id:f.id, focus:f.focus, revision:f.revision, cue:this.cue, remaining:remaining(f.end)};
    if (touch || skill) out.actionRemaining = remaining(f.expires);
    if (touch) out.touch = touch;
    if (skill) out.skill = skill;
    if (remark) {
      for (const [id,r] of this.receipts) if (r.until <= now) this.receipts.delete(id);
      // The display receipt starts at handoff, not at the original observation.
      this.receipts.set(f.id,{until:Math.min(now+22,this.until), revision:f.revision, remark});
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

  #acknowledge(l,req,now) {
    const key = number(req.id), j = l.journal;
    // A caption belongs to its original frame. A pose must still be current.
    const spoken = req.op === "spoken";
    const proof = spoken ? this.receipts.get(key) : this.effect;
    if (spoken) {
      if (!proof || proof.until <= now || proof.revision !== req.revision)
        return reject("stale");
      this.receipts.delete(key);
    } else {
      if (number(req.revision) !== l.habitat.revision || !proof || proof.focus === "stay" ||
          proof.end < now || key !== proof.id) return reject("stale");
      this.effect = null;
    }
    if (!j.safe(j.shown,key,now,spoken ? "displayed" : "shown")) return reject("unconfirmed");
    if (spoken) {
      l.displayed.push({at:Math.trunc(now*1000),text:proof.remark});
      if (l.displayed.length>4) l.displayed.shift();
      l.persist();
    }
    return {ok:true};
  }

  async signal(l,req,now) {
    if (!record(req) || typeof req.client !== "string" || !/^[a-f0-9-]{36}$/.test(req.client))
      return reject("invalid");
    const {op,client,cue,visitor} = req;
    if (op === "house" || op === "serve") return l.interact(req,now);
    if (op === "seated") return this.seated(l,req,now);
    if (!valid(req)) return reject("invalid");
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
    if (op === "spoken" || op === "shown") return this.#acknowledge(l,req,now);
    if (l.departed) {
      l.departed = 0;
      l.persist();
    }
    if (number(req.revision) !== l.habitat.revision) return reject("stale");
    if (op === "visit") {
      if (cue !== "arrival") return reject("invalid");
      // Check a live busy indication before replacing its lease.
      if (l.dwelling.current?.id === "sleep" || this.enabled===false) return reject("busy");
      if (now-l.last_visit < VISIT_GAP) return reject("cooldown");
      if (l.errors || now-l.last_attention < COOLDOWN) return reject("busy");
    } else if (!hd0PresenceCue(op,cue)) return reject("invalid");
    if (cue === "beside" && !["sofaWindow","sofaInner","desk","bed"].includes(l.habitat.at))
      return reject("invalid");
    if (op !== "near" && (l.turn || l.stepping)) return reject("busy");
    if (op === "call") {
      if (l.errors && (cue !== "voice" || req.lens || !hd0CallDuringBackoff(l.fault))) return reject("busy");
      if (now-l.last_attention < COOLDOWN) return reject("cooldown");
    }

    const sameVisitor = this.client === client && this.visitor && visitor;
    const trail = sameVisitor ? this.changes : [];
    if (visitor && (!sameVisitor || cue !== this.cue)) trail.push([now,cue]);
    if (sameVisitor && visitor.activity !== this.visitor.activity) trail.push([now,visitor.activity]);
    // A new distance or a withdrawn offer retires any pending caption, not
    // what the same visitor and actor still see together at this place.
    const changed = this.visitor?.seat !== visitor?.seat || this.visitor?.activity !== visitor?.activity;
    const withdrawn = req.ambient !== true && req.ambient !== this.enabled;
    if (this.cue !== cue || op === "near" && (changed || withdrawn))
      this.clear(sameVisitor && req.ambient !== undefined ? this.session.witness : undefined);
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
    this.enabled = req.ambient;
    this.sampled = now;
    return this.reply(l,now);
  }

  // Keep this contact's grant, not an action list. Later grants cannot
  // extend it and a withdrawn permission is checked again at delivery.
  admit(l,turn,now) {
    const {kind,q}=turn;
    turn.contact=q.contact=this.cue;
    if (kind==="visit" || kind==="call") {
      this.effect=null;
      q.event=kind==="visit"?"arrival":"call";
      if (kind==="visit") l.last_visit=Math.trunc(now);
      else l.last_attention=Math.trunc(now);
    }
    if ((kind==="call" || kind==="timer") && nearby(this.cue) && handsFree(l)) {
      turn.touches=this.allow;
      turn.local=this.local;
    }
  }

  interaction(l,turn,now,{action,object,scene}) {
    if (!turn.contact || turn.contact==="room" || turn.receipt || !this.valid(l,turn,now)) return scene;
    const free=handsFree(l);
    const touch=id=>free && turn.touches?.includes(id) && this.allow.includes(id);
    // During a regular turn only World can operate a fixture or move to a
    // place. Standing up is a local pose, not a second physical writer.
    const local=id=>free && turn.local?.includes(id) && this.local.includes(id) &&
      (turn.kind==="call" || id==="stand");
    if (action!==undefined) {
      if ((action==="glance" || action==="listen") && (!object || object==="visitor"))
        return {id:"room."+action,focus:action};
      if (object==="visitor" && touch(action)) return {id:"room."+action,touch:action,focus:"glance"};
      const skill=action==="move"?object:action;
      if (local(skill) && isHD0Destination(skill)===(action==="move") &&
          (!object || hd0SkillObject(skill)?.id===object)) return {id:"room."+skill,skill,focus:"glance"};
      return;
    }
    const visitor={id:"visitor",label:"现场交流",state:turn.contact,
      verbs:["glance","listen",...this.allow.filter(touch)]};
    if (object==="visitor") return visitor;
    const objects=new Map(), verbs=[...(scene?.verbs??[])];
    for (const skill of this.local.filter(local)) {
      const ref=hd0SkillObject(skill);
      if (!ref) { verbs.push(skill); continue; }
      if (!objects.has(ref.id)) objects.set(ref.id,{...ref,verbs:[]});
      objects.get(ref.id).verbs.push(isHD0Destination(skill)?"move":skill);
    }
    if (object) return objects.get(object);
    return {...(scene??{description:"inspect 查看本次到访的对象。动作只排入现场，执行以回执为准。"}),verbs,
      objects:[...(scene?.objects??[]),...objects.values(),visitor]};
  }

  valid(l,turn,now) {
    const {kind,session,start}=turn;
    if (l.closed || l.active && !l.active() || turn.interrupted || session!==this.session ||
        now<start || !present(this,l,now)) return false;
    if (kind==="timer") return this.enabled!==false;
    // A heartbeat renews presence, not the decision already in flight.
    return kind!=="ambient" || this.enabled===true && now-start<21 && l.dwelling.current?.id!=="sleep";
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
    if (handsFree(l)) {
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
    if (j.key!=null) this.effect={id:j.key,...pose,revision:l.habitat.revision,
      end:now+duration,expires:Math.min(this.until,now+HANDOFF),remark};
    return "ok";
  }
}

export function company(l,now) {
  const c=l.contact;
  // A stale availability hint cannot grant contact or lift an explicit busy lease.
  if (present(c,l,now) && hd0PresenceCue("near",c.cue) &&
      now>=c.sampled && (c.enabled===false || now-c.sampled<10)) {
    if (c.enabled===false || l.dwelling.current?.id==="sleep") return "occupied";
    if (!c.enabled) return "unknown";
    if (c.cue==="room") return "present";
    if (c.visitor) return "near";
  }
  const away=l.departed;
  return Number.isSafeInteger(away) && away>0 && !c.client && away<=now && now-away<86400 ? "away" : "unknown";
}
