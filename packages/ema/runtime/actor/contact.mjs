// Presence is a short, client-bound lease, not speech, consent or an alarm.
import { randomBytes } from "node:crypto";
import { readHD0Contact, hd0PresenceMenu, hd0Nearby as nearby, hd0SkillObject,
  isHD0Destination } from "../../src/worlds/hd0-actions.ts";
import { reject } from "../io.mjs";
import { hd0CallDuringBackoff, hd0Remark } from "../../src/worlds/hd0-view.ts";
import { copies } from "../../src/cognition/private-quote.ts";

export const LEASE = 25, COOLDOWN = 45, VISIT_GAP = 15*60;
const HANDOFF = 9; // Room deducts round-trip time from the remaining milliseconds.
const IDLE = 9; // One positive report covers the next Room heartbeat, not the whole visit.

const present=(c,l,now)=>!!c.client && now<c.until && c.place===l.habitat.at;
const recent=(changes,now)=>changes.filter(([t])=>now>=t && now-t<18);
const handsFree=l=>!l.dwelling.current && l.habitat.hand===null;
const situated=(l,cue)=>cue!=="beside" || ["sofaWindow","sofaInner","desk","bed"].includes(l.habitat.at);

export function copiesPrivate(text,q,note) {
  return copies(text,[q.onMind,q.lines,q.items,q.book,q.previous,q.memories,q.review,q.events,note]);
}

// A line of speech is optional, independent of any gesture.
export function publicLine(q,raw,note) {
  if (!q.contact || !hd0Remark(raw) || /\p{Z}/u.test(raw.replaceAll(" ","")) || /[\x60]|\p{Nd}{6}/u.test(raw)) return null;
  const text = raw.trim();
  if (/^[（(]/u.test(text)) return null;
  if ([...text].length >= 4 && copiesPrivate(text,q,note)) return null;
  return text;
}

export class Contact {
  constructor() {
    this.receipts = new Map();
    this.report = null;
    this.clear();
  }

  clear() {
    this.offer = undefined;
    this.client = this.place = null;
    this.sky = this.cue = this.visitor = this.room_activity = null;
    this.until = 0;
    this.changes = [];
    this.#retire();
  }

  #retire(witness = {}) {
    this.session = {witness};
    this.effect = null;
    this.receipts.clear();
    this.grant = hd0PresenceMenu({});
  }

  available(l,now) {
    if (this.client && !present(this,l,now)) this.clear();
    // A direct reply has its own deadline; it never extends a prior heartbeat.
    return this.cue && now<this.report.at+LEASE ? this.cue : null;
  }

  #open(now) {
    return (this.offer==="shared" || this.offer==="local") &&
      now>=this.report.at && now<this.report.at+IDLE;
  }

  company(l,now) {
    if (this.available(l,now)) {
      if (this.offer==="busy" || l.dwelling.current?.id==="sleep") return "occupied";
      if (this.offer==="shared" && this.#open(now))
        return this.cue==="room" ? "present" : "near";
    }
    const away=l.departed;
    return Number.isSafeInteger(away) && away>0 && !this.client && away<=now && now-away<86400 ? "away" : "unknown";
  }

  observe(l,q,now,turn) {
    const request=turn?.request;
    const cue = request?.cue ?? this.available(l,now);
    const visitor=request ? request.visitor : this.visitor;
    q.event=cue?"presence":"clock";
    if (cue) q.contact=cue;
    if (cue==="room" && this.room_activity) q.roomActivity=this.room_activity;
    if (cue && visitor) {
      q.visitor = {...visitor};
      const trail=recent(this.changes,now);
      if (trail.length) q.recentNearby = trail.map(([,v]) => v);
    }
    if (!turn?.kind) return;
    const {kind}=turn;
    turn.session=this.session;
    turn.receiver=request??this.session.witness;
    turn.company=this.company(l,now);
    if (turn.company==="near") turn.sky=this.sky??undefined;
    if (request) {
      this.effect=null;
      q.event=kind==="visit"?"arrival":"call";
      if (kind==="visit") l.last_visit=Math.trunc(now);
      else l.last_attention=Math.trunc(now);
    } else if (!cue || turn.company==="occupied") return;
    if (request || this.#open(now)) turn.contact=cue;
    if ((kind==="call" || kind==="timer") && nearby(cue) && handsFree(l))
      turn.grant=request ? hd0PresenceMenu(request) : this.grant;
  }

  reply(l,now,receiver=this.session.witness) {
    const f = this.effect;
    if (!f || f.receiver!==receiver || f.revision !== l.habitat.revision || !present(this,l,now)) return {ok:true};
    const grant=f.grant??this.grant;
    const free = handsFree(l) && now < f.expires;
    const remark = now < f.expires && f.remark;
    const touch = free && grant.touches.includes(f.touch) && f.touch;
    const skill = free && grant.local.includes(f.skill) && f.skill;
    if ((f.touch || f.skill) && !touch && !skill) {
      this.effect=null;
      if (!remark) return {ok:true};
      f.focus="stay";
    }
    this.effect=null;
    if (f.end <= now && !remark && !touch && !skill) return {ok:true};
    const remaining = end => Math.max(0,Math.min(HANDOFF*1000,Math.trunc((end-now)*1000)));
    const out = {ok:true, id:f.id, focus:f.focus, revision:f.revision, cue:f.cue, remaining:remaining(f.end)};
    if (f.focus!=="stay" && f.end>now)
      this.effect={id:f.id,revision:f.revision,end:f.end,delivered:true};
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
    this.available(l,now);
    if (this.client && this.client !== req.client) return reject("busy");
    if (req.revision !== l.habitat.revision) return reject("stale");
    if (l.pause || l.habitat.hand !== null) return reject("busy");
    // A receipt for an observed arrival. No inference, reading progress,
    // visitor book, new clock, or action until both servings have arrived.
    const res=await l.interact({...req,op:"seat"},now);
    if (res?.ok) this.clear();
    return res;
  }

  #acknowledge(l,req,now) {
    const key = req.id, j = l.journal;
    // A caption belongs to its original frame. A pose must still be current.
    const spoken = req.op === "spoken";
    const proof = spoken ? this.receipts.get(key) : this.effect;
    if (spoken) {
      if (!proof || proof.until <= now || proof.revision !== req.revision)
        return reject("stale");
      this.receipts.delete(key);
    } else {
      if (!proof?.delivered || key!==proof.id || now>=proof.end ||
          proof.revision!==req.revision || req.revision!==l.habitat.revision) return reject("stale");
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

  signal(l,input,now) {
    // All physical writes, including direct ones, pass through serve before World I/O.
    if (Object.getOwnPropertyDescriptor(input??{},"op")?.value==="serve") return l.interact(input,now);
    const req=readHD0Contact(input);
    if (!req) return reject("invalid");
    const {op,client,cue} = req;
    if (op === "house") return l.interact(req,now);
    if (op === "seated") return this.seated(l,req,now);
    const available=this.available(l,now);
    if (this.client && this.client !== client) return reject("busy");
    if (op === "gone") {
      const w = this.report;
      if (req.depart === true && w?.client === client && now >= w.at && now-w.at < 35) {
        l.departed = Math.trunc(now);
        this.report = null;
        l.persist();
      }
      this.clear();
      return {ok:true};
    }
    if (op === "spoken" || op === "shown") return this.#acknowledge(l,req,now);
    if (req.revision !== l.habitat.revision) return reject("stale");
    if (op !== "near" && (l.turn || l.stepping)) return reject("busy");
    if (op === "visit") {
      if (l.dwelling.current?.id === "sleep" || available && this.offer==="busy") return reject("busy");
      if (now-l.last_visit < VISIT_GAP) return reject("cooldown");
      if (l.errors || now-l.last_attention < COOLDOWN) return reject("busy");
    }
    if (!situated(l,cue)) return reject("invalid");
    if (op === "call") {
      if (l.errors && (cue !== "voice" || !hd0CallDuringBackoff(l.fault))) return reject("busy");
      if (now-l.last_attention < COOLDOWN) return reject("cooldown");
    }

    if (l.departed) {
      l.departed=0;
      l.persist();
    }
    // A direct invitation binds the audience for this reply only. It is not
    // a heartbeat, and cannot replace an existing busy or sharing declaration.
    this.client=client;
    this.place=l.habitat.at;
    this.until=now+LEASE;
    if (op!=="near") return {request:req};
    this.#share(l,req,now,available);
    this.report = {client,at:now};
    const result=this.reply(l,now);
    if (req.visitor && req.ambient!==undefined)
      result.witness=this.session.witness.id??=randomBytes(16).toString("hex");
    return result;
  }

  // A write can attest its own scene, never start a visit or extend an offer.
  // Return the original witness by identity; a later client cannot inherit it.
  serve(l,now,input) {
    const packet=readHD0Contact(input);
    if (packet?.op!=="serve") return;
    const {cue,ambient,visitor,witness,...req}=packet;
    if (!witness || this.available(l,now)!==cue || this.visitor?.seat!==visitor.seat || this.client!==req.client ||
        this.session.witness.id!==witness || now<this.report.at) return {req};
    const {session,report}=this, shared=session.witness;
    const seen=l.dwelling.current?.id!=="sleep";
    return {req,witness:()=>{
      // World accepted the operation. A late result cannot veto a newer report.
      if (this.report===report && this.session===session) {
        if (this.#changed(visitor) || !ambient && this.offer==="shared") this.#retire(shared);
        if (!ambient) this.offer="busy";
      }
      return seen ? shared : undefined;
    }};
  }

  #changed(visitor) {
    return this.visitor?.seat!==visitor?.seat || this.visitor?.activity!==visitor?.activity;
  }

  #share(l,req,now,available) {
    const {cue,visitor,ambient}=req;
    const sameVisitor = available && this.visitor && visitor;
    const trail = sameVisitor ? recent(this.changes,now) : [];
    if (visitor && (!sameVisitor || cue !== this.cue)) trail.push([now,cue]);
    if (sameVisitor && visitor.activity !== this.visitor.activity) trail.push([now,visitor.activity]);
    // A new distance or a withdrawn offer retires any pending caption, not
    // what the same visitor and actor still see together at this place.
    const offer=ambient===false ? "busy" : ambient ? "shared" : req.receive ? "local" : undefined;
    if (this.cue && (this.cue!==cue || this.#changed(visitor) || offer!==this.offer))
      this.#retire(sameVisitor && ambient !== undefined ? this.session.witness : undefined);
    // A heartbeat gap ends the shared view, not a later explicit call.
    else if (!available) this.session.witness={};
    this.changes = trail.slice(-3);
    this.cue = cue;
    this.visitor = visitor ? {...visitor} : null;
    this.room_activity = req.roomActivity ?? null;
    this.offer=offer;
    this.sky = req.sky ?? null;
    this.grant=hd0PresenceMenu(req);
    // An in-flight proposal can only lose rights, even if later offered again.
    const grant=l.turn?.grant??this.effect?.grant;
    if (grant) {
      grant.touches=grant.touches.filter(id=>this.grant.touches.includes(id));
      grant.local=grant.local.filter(id=>this.grant.local.includes(id));
    }
  }

  interaction(l,turn,now,{action,object,scene}) {
    if (turn.contact==="room" || turn.receipt || !l.here(turn,now)) return scene;
    const grant=handsFree(l) && turn.grant;
    const touches=grant?.touches??[];
    // During a regular turn only World can operate a fixture or move to a
    // place. Standing up is a local pose, not a second physical writer.
    const local=(grant?.local??[]).filter(id=>turn.kind==="call" || id==="stand");
    if (!turn.contact && !touches.length && !local.length) return scene;
    if (action!==undefined) {
      if (turn.contact && (action==="glance" || action==="listen") && (!object || object==="visitor"))
        return {id:"room."+action,focus:action};
      if (object==="visitor" && touches.includes(action)) return {id:"room."+action,touch:action,focus:"glance"};
      const skill=action==="move"?object:action;
      if (local.includes(skill) && isHD0Destination(skill)===(action==="move") &&
          (!object || hd0SkillObject(skill)?.id===object)) return {id:"room."+skill,skill,focus:"glance"};
      return;
    }
    const visitor=turn.contact || touches.length ? {id:"visitor",label:"现场交流",state:turn.q.contact,
      verbs:turn.contact ? ["glance","listen",...touches] : touches} : undefined;
    if (object==="visitor") return visitor;
    const objects=new Map(), verbs=[...(scene?.verbs??[])];
    for (const skill of local) {
      const ref=hd0SkillObject(skill);
      if (!ref) { verbs.push(skill); continue; }
      if (!objects.has(ref.id)) objects.set(ref.id,{...ref,verbs:[]});
      objects.get(ref.id).verbs.push(isHD0Destination(skill)?"move":skill);
    }
    if (object) return objects.get(object);
    return {...(scene??{description:"inspect 查看本次到访的对象。动作只排入现场，执行以回执为准。"}),verbs,
      objects:[...(scene?.objects??[]),...objects.values(),...(visitor?[visitor]:[])]};
  }

  valid(l,turn,now) {
    const {kind,session,start}=turn;
    if (!turn.q.contact) return kind==="timer";
    if (session!==this.session || now<start) return false;
    if (turn.request) return present(this,l,now) && now<start+LEASE;
    if (!this.available(l,now) || turn.receiver!==this.session.witness) return false;
    if (kind==="timer") return !turn.contact || this.offer!=="busy";
    // A heartbeat renews presence, not the decision already in flight.
    return kind!=="ambient" || this.offer==="shared" && now-start<21 && l.dwelling.current?.id!=="sleep";
  }

  async accept(l,turn,answer,clock) {
    const {q,pending,receipt,revision,serial}=turn, j=l.journal;
    if (!turn.contact && !pending?.touch && !pending?.skill) return "ok";
    let now=clock();
    if (!l.here(turn,now)) return "expired";
    const remark=turn.contact && publicLine(q,answer.speech,answer.note);
    // Speech alone never selects from the household menu.
    if (!receipt && (revision!==l.habitat.revision ||
        (pending || !remark) && serial!==l.dwelling.rev)) return "expired";
    const {action,focus="stay",touch,skill}=pending??{};
    const pose={focus};
    if (handsFree(l)) {
      if (turn.grant?.touches.includes(touch)) pose.touch=touch;
      if (turn.grant?.local.includes(skill)) pose.skill=skill;
    }
    if ((touch || skill) && !pose.touch && !pose.skill) {
      if (!remark) return "expired";
      pose.focus="stay";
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
      if (!l.here(turn,now)) return "expired";
    }
    const duration=pose.focus==="listen"?6:pose.focus==="glance"?3:8;
    // Only the initiating request can collect a direct reply, even if a
    // subscriber polls synchronously during the final frame notification.
    if (j.key!=null) this.effect={id:j.key,...pose,revision:l.habitat.revision,cue:q.contact,
      receiver:turn.receiver,grant:turn.request && turn.grant,
      end:now+duration,expires:Math.min(this.until,now+HANDOFF),remark};
    return "ok";
  }
}
