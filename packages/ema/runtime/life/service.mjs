// Headless reader port. The schedule, action mechanics, intentions and
// medium selection are the same EMA modules the in-process adapter imports.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual as same } from "node:util";
import { driveLife, nextPulse, resumeLife } from "../../src/life-cycle.ts";
import { acquireLifeLease } from "../../src/life-lease.ts";
import { ACTOR, INSTALLED } from "./identity.mjs";
import { read, save, record, key, reject } from "./io.mjs";
import { Room, loadLibrary, chapter, habitat as h, perception, lingering } from "./reading.mjs";
import { Energy, midnight } from "./energy.mjs";
import { Journal, reflection, continuity } from "./memory.mjs";
import { Pulse } from "./ambient.mjs";
import { Contact, publicLine } from "./contact.mjs";
import * as course from "./course.mjs";
import * as device from "./device.mjs";
import * as d from "./dwelling.mjs";
import * as scene from "./home.mjs";
import * as activity from "./activity.mjs";

const clock=()=>Date.now()/1000;
const faults=new Set(["setup","stream","format","auth","quota","rate","upstream","request","timeout","connection","usage","action","transport"]);
const defaults=()=>({
  fault:null,until:false,activity:"resting",last_web:0,last_shelf:0,last_call:0,errors:0,
  history:[],notice:"",bili:"unverified",memo:null,failed_until:0,seen:[],outcome:"",prevent:false,
  lingering:{},sight:{},last_attention:0,last_visit:0,retrospect:{},pulseSlots:[],attended:[],
  associations:{},course:{},courseTurn:0,offeredIdea:0,lineAttempt:0,departed:0,
});
const keys=[...Object.keys(defaults()),"since","next"];
export class Life {
  static async open(home,now=clock(),options={}) {
    const lease=acquireLifeLease(home);
    let l;
    try {
      const file=join(home,"resume.json"), saved=read(file,null);
      if (existsSync(file) && (!record(saved) || !Object.hasOwn(saved,"next") ||
          (Object.hasOwn(saved,"source") && saved.source!==options.binding?.source)))
        throw Error("foreign checkpoint");
      if (!options.binding) loadLibrary({actor:ACTOR,installed:INSTALLED});
      l=new Life(home,now,options,lease);
      const changed=saved && await l.restore(saved,now);
      l.retrospect=reflection.clean(l.retrospect,now);
      l.attended=(Array.isArray(l.attended)?l.attended:[]).filter(x=>Number.isSafeInteger(x?.until) &&
        x.until>now && x.until<=now+86400 && typeof x.key==="string" && x.key.length<40)
        .slice(-24).map(({key,until})=>({key,until}));
      l.journal=new Journal(home,now);
      options.restore?.(l,saved,now);
      course.recover(l,now);
      if (!d.finish(l,now)) d.report(l);
      if (changed) l.persist();
      return l;
    } catch (error) {
      l?.energy?.close();
      lease.close();
      throw error;
    }
  }

  constructor(home,now,opts,lease) {
    if (!lease) throw Error("lease required");
    this.home=home;
    this.scope=opts.scope??course.SCOPE;
    this.binding=opts.binding;
    this.active=opts.active;
    this.report=opts.report;
    this.lease=lease;
    this.out=join(home,"now.json");
    this.store=join(home,"resume.json");
    this.seq=read(this.out).seq??0;
    Object.assign(this,defaults(),{since:Math.floor(now),next:resumeLife(now),pause:"",pumped:0,projected:0,
      device_use:null,channel:null,pendingLine:null,glance:null});
    this.clock=opts.clock??clock;
    this.brain=opts.brain??(()=>{throw Error("missing planner")});
    this.pump_calls=opts.pumpCalls??false;
    this.can_browse=typeof opts.bili==="function";
    this.r=new Room(join(home,"reader"),opts);
    const item=this.r.tab.links.find(x=>x.op==="bili");
    if (item) item.by="Penguin  /  只读";
    this.world=scene.create(now);
    this.contact=new Contact(opts.eyes);
    this.pulse=new Pulse();
    this.energy=opts.binding ? null : new Energy(home);
  }

  get habitat() { return this.world.parts.habitat; }
  set habitat(habitat) { this.world.parts.habitat=habitat; }
  get dwelling() { return this.world.parts.dwelling; }
  set dwelling(dwelling) { this.world.parts.dwelling=dwelling; }

  async restore(saved,now) {
    const pending=Object.hasOwn(saved,"pending")?saved.pending:false;
    if (typeof pending!=="boolean") throw Error("bad checkpoint");
    const migrated=h.reconcile(saved);
    this.world.restore(saved);
    d.validate(this.dwelling,now,this.habitat.hand!=null);
    for (const k of keys) if (Object.hasOwn(saved,k)) this[k]=saved[k];
    if (!Number.isFinite(this.next) || this.next<0 ||
        !Number.isSafeInteger(this.errors) || this.errors<0 || !Array.isArray(this.history) ||
        !["resting","reading","browsing"].includes(this.activity)) throw Error("bad checkpoint");
    this.next=resumeLife(now,{next:Math.ceil(this.next),pending});
    const r=this.r;
    if (saved.tab) r.tab=saved.tab;
    if (!saved.habitat && this.activity==="browsing") this.habitat.at="desk";
    h.upgrade(this.habitat);
    h.validate(this.habitat);
    this.sight=perception.clean(this.sight);
    this.lingering=lingering.live(this.lingering,now);
    // A returned volume may not be mounted again until long after startup.
    for (const {id,version} of h.CATALOG) {
      const mark=this.habitat.marks[id];
      if (mark?.version===version) r.recovery.set(h.printed(id).edition,mark);
    }
    const point={at:saved.at,clock:saved.clock,end:saved.end};
    if (this.habitat.mounted!=null) {
      const b=h.printed(this.habitat.mounted);
      if (b.edition!==saved.edition) throw Error("room edition mismatch");
      if (!this.habitat.marks[this.habitat.mounted]) r.recovery.set(b.edition,point);
      r.mount(b);
    } else if (saved.link) {
      r.recovery.set(saved.edition,point);
      try {
        const b=await chapter(saved.link,r.fetch);
        if (b.edition!==saved.edition) throw Error("changed edition");
        r.mount(b,saved.link);
      } catch {
        this.lost=saved.link;
        this.lostEdition=saved.edition;
        this.activity="resting";
        this.notice="上次的章节暂时打不开，保留原书签";
        this.memo=null;
      }
    } else if (saved.edition===r.book.edition && !Object.hasOwn(r.marks,r.book.edition)) {
      r.recovery.set(saved.edition,point);
      r.mount(r.book);
    }
    if (!this.lost && saved.edition===r.book.edition) r.restoreClock(point);
    r.shot=this.activity==="browsing"?2:0;
    if (pending) {
      // Keep reading the current spread, but retire its obsolete early alarm.
      this.until=false;
      this.notice="上次操作中断，保留已预扣的额度";
    }
    return migrated;
  }

  persist() {
    const r=this.r;
    h.mark(this);
    const data=Object.fromEntries(keys.map(k=>[k,this[k]]));
    const tab=r.tab.links.length>250?{...r.tab,offset:0,links:r.tab.links.slice(r.tab.offset,r.tab.offset+80)}:r.tab;
    const world=this.world.fields();
    // The wire always exposes all surfaces. Older checkpoints omit the
    // unused sofa bin; keep them reversible until a book actually lands there.
    const {sofa,...bins}=world.habitat.bins;
    if (!sofa.length) world.habitat={...world.habitat,bins};
    const point=this.lost?r.recovery.get(this.lostEdition):{at:r.cursor.a,clock:r.clock,end:r.end};
    if (this.binding) data.source=this.binding.source;
    if (this.legacy) data.legacy=this.legacy;
    save(this.store,{...data,...world,pending:!!this.pause,tab,
      edition:this.lostEdition??r.book.edition,link:this.lost??r.marks[r.book.edition]?.link??null,
      ...point});
    if (!this.pause && !this.turn) this.publish(this.clock());
  }
  publish(now) { return continuity.publish(this,now); }
  record(...args) { reflection.record(this,...args); }
  event(now,what) { this.history=[...this.history,{at:Math.floor(now),what:activity.short(what)}].slice(-10); }
  health() {
    const limited=this.fault==="budget_limit";
    return {mode:this.prevent?"blocked":this.pause?"deciding":this.errors||limited?"deferred":"ready",
      fault:limited||faults.has(this.fault)?this.fault:null};
  }
  emit(now) {
    this.contact.view.sweep(this,now);
    const r=this.r, home=d.project(this,now), waking=continuity.respond_in_bed(this,home,now);
    const medium=device.project(this,Math.trunc(now*1000));
    if (medium) home.device=medium;
    const changed=waking||!same(this.projected_device,medium);
    this.projected_device=medium;
    const planner=this.health();
    this.report?.({activity:this.dwelling.current?.id??this.activity,nextAt:this.next,planner:planner.mode,reason:planner.fault??undefined});
    save(this.out,{schema:1,at:Math.trunc(now),seq:++this.seq,status:["blocked","deferred"].includes(planner.mode)?"deferred":"active",
      activity:this.activity,planner,home,title:r.book.title,edition:r.book.edition,room:r.observe(),
      habitat:h.public(this),cursor:r.tick(),clock:r.clock,duration:r.duration,since:this.since,next_at:Math.trunc(this.next),
      untilEnd:this.until,history:this.history,budget:this.energy?.meter(now),memo:this.memo,bili:this.bili,busy:this.pause,notice:this.notice});
    if (!this.pause && (changed || now-this.projected>=(this.glance?3:55))) this.publish(now);
  }
  pose(now,what) {
    this.activity=what;
    this.r.shot=what==="browsing"?2:0;
    this.since=Math.floor(now);
  }
  actions(now) { return activity.actions(this,now); }
  question(now) { return activity.question(this,now); }
  run_plan(p,now,options) { return activity.runPlan(this,p,Math.floor(now),options); }
  advance_world(now,elapsed) { return activity.advanceWorld(this,now,elapsed); }
  move_book(req,now) {
    if (this.closed || this.pause) throw Error("busy");
    const before=this.habitat;
    this.habitat=h.relocate(before,req);
    try { this.persist(); }
    catch (e) { this.habitat=before; throw e; }
    this.emit(now);
    return this.habitat.layout;
  }
  // The listen loop can be waiting on an invitation while a frame or a
  // contact is already in flight. Keep the lease until all writers return.
  #active=0;
  #drained;
  #closing;
  async #using(fn) {
    if (this.closed) return reject("busy");
    this.#active++;
    try { return await fn(); }
    finally { if (--this.#active===0) this.#drained?.(); }
  }
  signal(req,now,clock=this.clock) {
    return this.#using(()=>req?.op==="outcome" ? reflection.outcome(this,req,now) : this.contact.signal(this,req,now,clock));
  }

  async attention_decision(q) {
    if (!this.pump_calls || !this.dwelling.current && this.activity!=="reading") return this.brain(q);
    let prior=performance.now(), emitted=prior, failed;
    const timer=setInterval(()=>{
      if (failed) return;
      try {
        const t=performance.now(), dt=(t-prior)/1000, now=this.clock();
        prior=t;
        this.pumped+=dt;
        if (this.advance_world(now,dt) || t-emitted>=1000) { this.emit(now); emitted=t; }
      } catch (e) { failed=e; }
    },200);
    try {
      const result=await this.brain(structuredClone(q));
      if (failed) throw failed;
      return result;
    } finally { clearInterval(timer); }
  }

  // No local alarm loop. driveLife serializes these effect callbacks and
  // owns every deadline, including retry, budget and interrupted restart.
  async frame() {
    const {mode,clock,stopped}=this.input;
    if (this.closed || stopped?.() || this.pause) return null;
    if (this.active && !this.active()) throw Error("invalid_binding");
    const now=mode==="serve"?clock():this.input.now;
    this.at=now;
    if (mode!=="invited") {
      this.journal.prune(now);
      this.contact.available(this,now);
      const elapsed=mode==="serve"?(performance.now()-this.lastWait)/1000:this.input.elapsed;
      this.advance_world(now,Math.max(0,elapsed-this.pumped));
      this.pumped=0;
      this.pulse.poll(this,now);
      await course.dispatch(this,now);
    }
    return {now,next:this.next,errors:this.errors,prevent:this.prevent,occupiedUntil:this.dwelling.current?.end};
  }
  idle() { this.emit(this.at); }
  begin() {
    const now=this.at, j=this.journal;
    this.turn={};
    j.safe(j.begin,this,now);
    this.turn.rid=this.energy?.hold(now);
    if (this.energy && this.turn.rid==null) return {now,error:"budget_limit",renew:midnight(now)};
    this.last_call=Math.floor(now);
    this.pause="在想下一件事";
    this.persist();
    this.emit(now);
    return null;
  }
  async choose() {
    const {clock}=this.input, now=this.at, j=this.journal, c=this.contact;
    this.fault="transport";
    try {
      const q=this.turn.q=this.question(now);
      this.pulse.discard(now);
      reflection.offer(this,q,now);
      this.turn.offered=new Set(Object.keys(q.onMind));
      j.safe(j.offered,this,q);
      const bank={now:Math.floor(now),graph:this.associations};
      if (c.sky && c.enabled && c.visitor && ["near","beside"].includes(q.contact) && c.place===this.habitat.at &&
          now>=c.sampled && now-c.sampled<9 && c.until>now && this.dwelling.current?.id!=="sleep") bank.sky=c.sky;
      course.attach(this,q,now,j.key,true);
      const packet=c.view.offer(this,{...q,associationBook:bank},now);
      const answer=this.turn.answer=await this.brain(structuredClone(packet));
      if (this.closed && this.active) return null;
      if (this.active && !this.active()) throw Error("invalid_binding");
      if (answer.error && answer.renew) return {now:clock(),error:answer.error,renew:answer.renew};
      j.safe(j.context,answer);
      const reason=answer?.cause??answer?.error;
      this.fault=faults.has(reason)?reason:"usage";
      this.energy?.settle(this.turn.rid,answer.usage);
      if (answer.error) throw Error("model");
      const plan=answer.plan;
      this.fault="action";
      if (!record(plan)) throw Error("action");
      return {action:plan.action,seconds:plan.seconds,untilEnd:plan.untilEnd,now:clock()};
    } catch (e) {
      if (this.closed && this.active) return null;
      if (this.binding && ["invalid_binding","disconnected","budget_limit","pricing_missing","model_missing"].includes(e.message)) throw e;
      return {now:clock(),error:this.fault,blocked:e.blocked===true};
    }
  }
  async apply(interval) {
    const {q,answer,offered}=this.turn, {clock}=this.input, plan=answer.plan, j=this.journal;
    this.fault="action";
    this.pause="正在翻看";
    try {
      if (Object.hasOwn(plan,"publicLine")) {
        const line=publicLine(q,plan);
        if (line) plan.publicLine=line;
        else delete plan.publicLine;
      }
      if (typeof plan.note==="string" && reflection.copies(plan.note,[...this.retrospect.memories.map(m=>m.feeling),plan.review]))
        delete plan.note;
      const proposal=reflection.accept(this,q,answer,j.key);
      j.safe(j.selected,plan,answer.lifeUpdate?.audit);
      const [edit,reading]=await this.run_plan(plan,clock(),{offered,interval});
      this.turn.edit=edit;
      const now=clock();
      this.contact.commit(this,q,plan,now);
      this.contact.view.resolve(this,q,answer,now);
      const audit=course.finish(this,q,answer,plan,j,now,true);
      const info=reflection.commit(this,proposal,edit,now,q);
      if (info) j.safe(j.reviewed,info);
      if (!d.IDS.includes(plan.action)) this.record(plan.action,"applied",now,"life",j.key);
      const linked=answer.associationUpdate, graph=linked?.graph;
      if (graph?.v===1 && Array.isArray(graph.links) && graph.links.length<=32 && key(graph.scope) &&
          Buffer.byteLength(JSON.stringify(graph))<=32768) {
        this.associations=graph;
        j.safe(j.associated,linked.audit);
      }
      const job=this.dwelling.current;
      return job && job.key===j.key && job.id===plan.action ? {now,reading,duration:job.end-job.start,audit}:{now,reading};
    } catch (e) { return {now:clock(),error:"action",blocked:e.blocked===true}; }
  }
  finish({next,errors,fault,stage}) {
    Object.assign(this,{next,errors,fault,pause:""});
    if (stage!=="ok") {
      this.until=false;
      if (stage==="budget") this.notice="今日额度预留不足，明天再想";
      else {
        this.outcome="deferred";
        if (stage==="blocked") { this.prevent=true; this.notice="用量超出预留，已暂停自主请求"; }
        else if (!this.notice || fault!=="action") this.notice="自主决定暂时不可用，保留上次位置";
      }
    }
    this.persist();
    const at=this.input.clock();
    this.journal.safe(this.journal.finish,this,at,stage,this.turn.edit);
    this.turn=null;
    this._continuous_at=undefined;
    this.publish(at);
    this.emit(at);
  }
  async wait() {
    this.waiting=true;
    try { return await this.waitForInput(); }
    finally { this.waiting=false; }
  }
  async waitForInput() {
    const {gate,clock,stopped}=this.input;
    this.lastWait=performance.now();
    if (stopped()) return false;
    const job=this.dwelling.current;
    if (this.pendingLine) await gate.wait(1);
    else if (job) {
      const timeout=Math.min(4,Math.max(.1,job.end-clock()));
      if (job.id!=="sleep") await gate.wait(timeout);
      else {
        const until=performance.now()+timeout*1000;
        while (!stopped() && performance.now()<until) {
          await gate.wait(Math.min(.35,Math.max(0,(until-performance.now())/1000)));
          if (job!==this.dwelling.current || !same(continuity.response(this,Math.trunc(clock()*1000)),this.glance)) break;
        }
      }
    } else {
      const cap=this.activity==="reading"&&!this.r.end?1:8;
      await gate.wait(Math.max(.1,nextPulse({now:clock(),next:this.next,prevent:this.prevent},cap)));
    }
    return !stopped();
  }
  async drive(input) {
    if (this.closed || this.pause) return;
    const previous=this.input;
    if (previous && !(this.waiting && previous.mode==="serve" && input.mode==="invited")) return;
    this.input=input;
    try { await this.#using(()=>driveLife(this,input.mode)); }
    finally { this.input=previous; }
  }
  tick(now,elapsed,clock=()=>now) { return this.drive({mode:"tick",now,elapsed,clock}); }
  decide(now,clock=()=>now) { return this.drive({mode:"invited",now,clock}); }
  serve(gate,stopped) {
    this.lastWait=performance.now();
    return this.drive({mode:"serve",gate,stopped:()=>this.closed||stopped(),clock:this.clock});
  }

  close() { return this.#closing??=this.#shutdown(); }
  async #shutdown() {
    this.closed=true;
    this.input?.gate?.interrupt?.();
    if (this.#active) await new Promise(resolve=>{this.#drained=resolve;});
    try { if (!this.active || this.active()) { await this.pulse.close(this,this.clock()); this.persist(); this.r.mark(); } }
    finally { try { this.energy?.close(); } finally { this.lease.close(); } }
  }
}
