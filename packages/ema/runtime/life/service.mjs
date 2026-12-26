// Life is a managed object in UseEma. Only its owner opens and closes the writer.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual as same } from "node:util";
import { driveLife, nextPulse, resumeLife, lifeInterval, lifeDeadline, pageDeadline } from "../../src/life-cycle.ts";
import { acquireLifeLease } from "../../src/life-lease.ts";
import { read, save, record, key, reject } from "../io.mjs";
import { perception, lingering } from "./reading-awareness.mjs";
import { reconcile } from "../hd0/reading-habitat.mjs";
import { Energy, midnight } from "./energy.mjs";
import { Journal, reflection, continuity } from "./memory.mjs";
import { Pulse } from "./ambient.mjs";
import { Contact, publicLine } from "./contact.mjs";
import * as course from "./course.mjs";
import * as device from "../hd0/device.mjs";
import * as d from "../hd0/dwelling.mjs";

const clock=()=>Date.now()/1000;
const faults=new Set(["setup","stream","format","auth","quota","rate","upstream","request","timeout","connection","usage","action","transport"]);
const defaults=()=>({
  fault:null,until:false,last_call:0,errors:0,seen:[],outcome:"",prevent:false,
  lingering:{},sight:{},last_attention:0,last_visit:0,retrospect:{},pulseSlots:[],attended:[],
  associations:{},course:{},courseTurn:0,offeredIdea:0,lineAttempt:0,departed:0,
});
const physicalFields=["habitat","dwelling","worldState","activity","history","since","last_web","last_shelf",
  "bili","failed_until","memo","notice","tab","edition","link","at","clock","end"];
const keys=[...Object.keys(defaults()),"next"];
export class ActorRuntime {
  static async open(home,now=clock(),options={}) {
    const lease=acquireLifeLease(home);
    let l;
    try {
      const file=join(home,"resume.json"), saved=read(file,null);
      if (existsSync(file) && (!record(saved) || !Object.hasOwn(saved,"next") ||
          (Object.hasOwn(saved,"source") && saved.source!==options.binding?.source)))
        throw Error("foreign checkpoint");
      const changed=saved && reconcile(saved);
      l=new ActorRuntime(home,now,options,lease);
      if (saved) l.restore(saved,now);
      const snapshot=saved && Object.fromEntries(physicalFields.filter(k=>Object.hasOwn(saved,k)).map(k=>[k,saved[k]]));
      l.scene=await options.openScene(home,snapshot,frame=>{
        if (l.closed || l.active && !l.active()) return;
        const at=l.clock();
        l.receive(frame,at);
        l.persist();
        l.emit(at);
        l.input?.gate?.interrupt?.();
      },options.offline);
      l.view=l.scene.frame;
      l.retrospect=reflection.clean(l.retrospect,now);
      l.attended=(Array.isArray(l.attended)?l.attended:[]).filter(x=>Number.isSafeInteger(x?.until) &&
        x.until>now && x.until<=now+86400 && typeof x.key==="string" && x.key.length<40)
        .slice(-24).map(({key,until})=>({key,until}));
      l.journal=new Journal(home,now);
      options.restore?.(l,saved,now);
      course.recover(l,now);
      l.receive(l.view,now);
      const last=l.dwelling.last;
      if (last?.key) l.journal.safe(l.journal.result,last);
      if (changed || l.view.events.length) l.persist();
      return l;
    } catch (error) {
      await l?.scene?.close().catch(()=>{});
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
    Object.assign(this,defaults(),{next:resumeLife(now),pause:"",notice:"",projected:0,
      device_use:null,channel:null,pendingLine:null,glance:null});
    this.clock=opts.clock??clock;
    this.brain=opts.brain??(()=>{throw Error("missing planner")});
    this.contact=new Contact(opts.eyes);
    this.pulse=new Pulse();
    this.energy=opts.binding ? null : new Energy(home);
  }

  // Projection only. No physical reducer is constructed in the actor process.
  get habitat() { return this.view.state.habitat; }
  get dwelling() { return this.view.state.dwelling; }
  get activity() { return this.view.state.activity; }
  get history() { return this.view.state.history; }
  get since() { return this.view.state.since; }
  get r() { return this.view.reader; }
  get lost() { return this.view.lost; }
  get memo() { return this.view.state.memo; }
  get bili() { return this.view.state.bili; }

  restore(saved,now) {
    const pending=Object.hasOwn(saved,"pending")?saved.pending:false;
    if (typeof pending!=="boolean") throw Error("bad checkpoint");
    for (const k of keys) if (Object.hasOwn(saved,k)) this[k]=saved[k];
    if (!Number.isFinite(this.next) || this.next<0 ||
        !Number.isSafeInteger(this.errors) || this.errors<0) throw Error("bad checkpoint");
    this.next=resumeLife(now,{next:Math.ceil(this.next),pending});
    this.sight=perception.clean(this.sight);
    this.lingering=lingering.live(this.lingering,now);
    if (pending) {
      this.until=false;
      this.notice="上次操作中断，保留已预扣的额度";
    }
  }

  receive(frame,now) {
    this.view=frame;
    for (const event of frame.events) {
      this.record(...event);
      if (event[0]==="read" && this.until) {
        this.next=pageDeadline(now,this.next,this.last_call);
        this.until=false;
      }
    }
    if (frame.events.length) {
      const last=this.dwelling.last;
      if (last?.key) this.journal.safe(this.journal.result,last);
      this._continuous_at=undefined;
    }
  }

  persist() {
    const data=Object.fromEntries(keys.map(k=>[k,this[k]]));
    if (this.binding) data.source=this.binding.source;
    if (this.legacy) data.legacy=this.legacy;
    save(this.store,{...this.view.state,...data,pending:!!this.pause});
    if (!this.pause && !this.turn) this.publish(this.clock());
  }

  async command(input,now) {
    const prior=this.dwelling;
    const {value,frame}=await this.scene.send(input,now);
    this.receive(frame,now);
    if (frame.changes.length)
      this.pulse.changed(this,input.req.client,prior,now,frame.changes);
    return value;
  }

  async interact(req,now) {
    const {op}=req;
    if (this.closed || (this.pause && op!=="serve")) return reject("busy");
    const change=(op==="house"||op==="select") && (req.skill??req.selection?.id)!=="break_activity";
    const j=change ? this.journal.fork() : null;
    if (change) j.safe(j.begin,this,now,"studio");
    const result=await this.command({op,key:change?j.key:null,req:req.selection??req},now);
    if (result?.ok && !result.duplicate && op!=="view") {
      if (op==="seat" || change) this.until=false;
      this.persist();
      this.emit(now);
    }
    if (change) {
      if (result?.ok) j.safe(j.selected,{action:(result.id||req.skill).split(".")[0]});
      j.safe(j.finish,this,now,result?.ok?"ok":"failed");
    }
    return result;
  }
  publish(now) { return continuity.publish(this,now); }
  record(...args) { reflection.record(this,...args); }
  health() {
    const limited=this.fault==="budget_limit";
    return {mode:this.prevent?"blocked":this.pause?"deciding":this.errors||limited?"deferred":"ready",
      fault:limited||faults.has(this.fault)?this.fault:null};
  }
  emit(now) {
    this.contact.view.sweep(this,now);
    const {home,...display}=structuredClone(this.view.display), waking=continuity.respond_in_bed(this,home,now);
    const pulse=this.pulse.status(this,now);
    if (pulse) home.pulse=pulse;
    const medium=device.project(this,Math.trunc(now*1000));
    if (medium) home.device=medium;
    const changed=waking||!same(this.projected_device,medium);
    this.projected_device=medium;
    const planner=this.health();
    this.report?.({activity:this.dwelling.current?.id??this.activity,nextAt:this.next,planner:planner.mode,reason:planner.fault??undefined});
    save(this.out,{schema:1,at:Math.trunc(now),seq:++this.seq,status:["blocked","deferred"].includes(planner.mode)?"deferred":"active",
      activity:this.activity,planner,home,...display,since:this.since,next_at:Math.trunc(this.next),
      untilEnd:this.until,history:this.history,budget:this.energy?.meter(now),memo:this.memo,bili:this.bili,busy:this.pause,notice:this.notice||this.view.state.notice});
    if (!this.pause && (changed || now-this.projected>=(this.glance?3:55))) this.publish(now);
  }
  actions() { return this.view.question.allowed; }
  question(now) {
    const q=structuredClone(this.view.question), m=this.energy?.meter(now);
    if (m) q.budgetCNY={剩余元:m.left,饥饿百分比:m.hunger,本次上限元:this.energy.ceiling,距重置分钟:Math.floor((m.renew-now)/60)};
    if (this.notice) q.notice=this.notice;
    q.habitat.changes=perception.compare(this.sight,perception.snapshot(this.habitat));
    q.onMind=lingering.question(this,now);
    this.contact.observe(this,q,now);
    this.pulse.observe(this,q,now);
    q.event=q.contact?"presence":"clock";
    return q;
  }

  async run_plan(p,now,{offered,interval,serial=this.dwelling.rev}={}) {
    const seconds=interval??lifeInterval(p);
    const before=perception.snapshot(this.habitat);
    const thoughts=lingering.before(this,p,now,offered);
    const {action,to,index,untilEnd,line,note,target,revision=this.habitat.revision}=p;
    const reading=await this.command({op:"perform",req:{action,to,index,untilEnd,line,note,target,revision},
      seconds,serial,key:this.journal.key},now);
    this.notice="";
    this.until=reading!=null;
    this.next=lifeDeadline(seconds,{now,reading});
    this.outcome=action;
    lingering.commit(this,thoughts,now);
    perception.remember(this.sight,before);
    if (["take","put","lower","moveVase"].includes(action))
      perception.remember(this.sight,perception.snapshot(this.habitat));
    return interval==null ? thoughts[3] : [thoughts[3],reading];
  }
  async move_book(req,now) {
    if (this.closed || this.pause) throw Error("busy");
    const layout=await this.command({op:"moveBook",req},now);
    this.persist();
    this.emit(now);
    return layout;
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
      await this.command({op:"sense"},now);
      await this.pulse.poll(this,now);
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
      this.turn.serial=this.dwelling.rev;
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
      const [edit,reading]=await this.run_plan(plan,clock(),{offered,interval,serial:this.turn.serial});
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
    try { if (!this.active || this.active()) { await this.pulse.close(this,this.clock()); this.persist(); } }
    finally { try { await this.scene.close(); } finally { this.energy?.close(); this.lease.close(); } }
  }
}
