// One managed actor per archive. UseEma holds the writer until all turns drain.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual as same } from "node:util";
import { resumeAttention, planInterval, planDeadline, pageDeadline } from "../../src/cognition/attention.ts";
import { acquireLifeLease } from "../../src/life-lease.ts";
import { read, save, record, reject } from "../io.mjs";
import { perception, lingering, readingNote, retireShelf } from "./reading-awareness.mjs";
import { worldCheckpoint } from "../hd0/checkpoint.mjs";
import { Energy } from "./energy.mjs";
import { FAULTS, Journal, reflection, continuity } from "./memory.mjs";
import { Attention } from "./attention.mjs";
import { Contact } from "./contact.mjs";
import * as course from "./course.mjs";
import { focus } from "./decision.mjs";

const clock=()=>Date.now()/1000;
const defaults=()=>({
  fault:null,until:false,last_call:0,errors:0,seen:[],outcome:"",prevent:false,
  memo:null,lingering:{},sight:{},last_attention:0,last_visit:0,retrospect:{},pulseSlots:[],attended:[],
  associations:{},course:{},courseTurn:0,offeredIdea:0,lineAttempt:0,departed:0,
});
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
      l=new ActorRuntime(home,now,options,lease);
      if (saved) l.restore(saved,now);
      l.scene=await options.openScene(home,worldCheckpoint(saved),frame=>{
        if (l.closed || l.active && !l.active()) return;
        const at=l.clock();
        l.receive(frame,at);
        l.persist();
        l.emit(at);
        l.arm();
      },options.offline);
      l.view=l.scene.frame;
      if (l.view.catalogChanged) retireShelf(l);
      if (l.view.lost) l.memo=null;
      l.retrospect=reflection.clean(l.retrospect,now);
      l.attended=(Array.isArray(l.attended)?l.attended:[]).filter(x=>Number.isSafeInteger(x?.until) &&
        x.until>now && x.until<=now+86400 && typeof x.key==="string" && x.key.length<40)
        .slice(-24).map(({key,until})=>({key,until}));
      l.journal=new Journal(home,now);
      options.restore?.(l,saved,now);
      course.recover(l,now);
      l.receive(l.view,now);
      const last=l.dwelling.last;
      if (!l.view.events.length && last?.key) l.journal.safe(l.journal.result,last);
      if (l.view.catalogChanged || l.view.events.length) l.persist();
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
    Object.assign(this,defaults(),{next:resumeAttention(now),pause:"",notice:"",projected:0,
      channel:null,pendingLine:null,glance:null});
    this.clock=opts.clock??clock;
    this.brain=opts.brain??(()=>{throw Error("missing planner")});
    this.contact=new Contact(opts.eyes);
    this.attention=new Attention();
    this.turn=null;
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
  get bili() { return this.view.state.bili; }

  restore(saved,now) {
    const pending=Object.hasOwn(saved,"pending")?saved.pending:false;
    if (typeof pending!=="boolean") throw Error("bad checkpoint");
    for (const k of keys) if (Object.hasOwn(saved,k)) this[k]=saved[k];
    if (!Number.isFinite(this.next) || this.next<0 ||
        !Number.isSafeInteger(this.errors) || this.errors<0) throw Error("bad checkpoint");
    this.next=resumeAttention(now,{next:Math.ceil(this.next),pending});
    this.sight=perception.clean(this.sight);
    this.lingering=lingering.live(this.lingering,now);
    if (pending) {
      this.until=false;
      this.notice="上次操作中断，保留已预扣的额度";
    }
  }

  receive(frame,now,client) {
    if (frame.state.edition!==this.view.state.edition || frame.display.room.spread!==this.view.display.room.spread)
      this.memo=null;
    this.view=frame;
    if (frame.changes.length) this.attention.changed(this,client,now,frame.changes);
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
    const {value,frame}=await this.scene.send(input,now);
    this.receive(frame,now,input.req?.client);
    if (frame.events.length) this.persist();
    return value;
  }

  interact(req,now) { return this.#using(()=>this.#interact(req,now)); }
  async #interact(req,now) {
    const {op}=req;
    if (this.closed || (this.turn && op!=="serve" && op!=="view")) return reject("busy");
    if (op==="medium" && (this.prevent || this.pendingLine)) return reject("busy");
    const change=(op==="house"||op==="select") && (req.skill??req.selection?.id)!=="break_activity";
    const j=change ? this.journal.fork() : null;
    if (change) j.safe(j.begin,this,now,"studio");
    const held=op==="view" || op==="select" ? course.heldDevice(this,Math.trunc(now*1000)) : undefined;
    const result=await this.command({op,held,key:change?j.key:null,req:req.selection??req},now);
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
      fault:limited||FAULTS.includes(this.fault)?this.fault:null};
  }
  emit(now) {
    this.emitted=now;
    this.contact.view.sweep(this,now);
    const {home,...display}=structuredClone(this.view.display), waking=continuity.respond_in_bed(this,home,now);
    const pulse=this.attention.status(this,now);
    if (pulse) home.pulse=pulse;
    const medium=course.deviceView(this,Math.trunc(now*1000));
    if (medium) home.device=medium;
    else delete home.device;
    const changed=waking||!same(this.projected_device,medium);
    this.projected_device=medium;
    const planner=this.health();
    this.report?.({activity:this.dwelling.current?.id??this.activity,nextAt:this.next,planner:planner.mode,reason:planner.fault??undefined});
    const frame={schema:1,at:Math.trunc(now),seq:++this.seq,status:["blocked","deferred"].includes(planner.mode)?"deferred":"active",
      activity:this.activity,planner,home,...display,since:this.since,next_at:Math.trunc(this.next),
      untilEnd:this.until,history:this.history,budget:this.energy?.meter(now),memo:this.memo,bili:this.bili,busy:this.pause,notice:this.notice||this.view.state.notice};
    save(this.out,frame);
    this.viewer?.(frame);
    if (!this.pause && (changed || now-this.projected>=(this.glance?3:55))) this.publish(now);
  }
  actions() { return this.view.question.allowed; }
  question(now,turn) {
    const q=structuredClone(this.view.question), m=this.energy?.meter(now);
    if (m) q.budgetCNY={剩余元:m.left,饥饿百分比:m.hunger,本次上限元:this.energy.ceiling,距重置分钟:Math.floor((m.renew-now)/60)};
    if (this.notice) q.notice=this.notice;
    q.previous=q.book?this.memo:null;
    q.habitat.changes=perception.compare(this.sight,perception.snapshot(this.habitat));
    q.onMind=lingering.question(this,now);
    this.contact.observe(this,q,now);
    this.attention.observe(this,q,now,turn);
    q.event=q.contact?"presence":"clock";
    return q;
  }

  async run_plan(p,now,{offered,interval,serial=this.dwelling.rev}={}) {
    const seconds=interval??planInterval(p);
    const before=perception.snapshot(this.habitat);
    const thoughts=lingering.before(this,p,now,offered);
    const memo=readingNote(this,p,now);
    const {action,to,index,untilEnd,target,revision=this.habitat.revision}=p;
    const reading=await this.command({op:"perform",req:{action,to,index,untilEnd,target,revision},
      seconds,serial,key:this.journal.key},now);
    this.notice="";
    if (memo) this.memo=memo;
    this.until=reading!=null;
    this.next=planDeadline(seconds,{now,reading});
    this.outcome=action;
    lingering.commit(this,thoughts,now);
    perception.remember(this.sight,before);
    if (["take","put","lower","moveVase"].includes(action))
      perception.remember(this.sight,perception.snapshot(this.habitat));
    return interval==null ? thoughts[3] : [thoughts[3],reading];
  }
  move_book(req,now) { return this.#using(()=>this.#moveBook(req,now)); }
  async #moveBook(req,now) {
    if (this.closed || this.pause) throw Error("busy");
    const layout=await this.command({op:"moveBook",req},now);
    this.persist();
    this.emit(now);
    return layout;
  }
  // Wait for live IPC and actor callbacks before releasing the writer.
  #active=0;
  #drained;
  #closing;
  async #using(fn) {
    if (this.closed) return reject("busy");
    this.#active++;
    try { return await fn(); }
    finally {
      if (--this.#active===0) { this.#drained?.(); this.arm(); }
    }
  }
  signal(req,now,clock=this.clock) {
    return this.#using(async()=>{
      if (req?.op==="outcome") return reflection.outcome(this,req,now);
      const result=await this.contact.signal(this,req,now,clock);
      if (result?.attention) return focus(this,result.attention,now,clock);
      if (result?.ok && ["near","gone"].includes(req.op)) {
        this.attention.visible(this,now);
        if (!this.contact.enabled && this.turn?.kind==="ambient") this.turn.interrupted=true;
      }
      return result;
    });
  }

  // World pushes completions. Wait for the next *real* deadline, not for a
  // sampled frame. The lightweight 55s refresh only keeps read-only projections
  // fresh; it neither reads the World nor creates a decision.
  start(fail) {
    this.fail=fail;
    this.arm();
  }

  arm() {
    if (!this.fail || this.closed || this.#active) return;
    const now=this.clock();
    const {at}=this.attention.next(this,now);
    const wake=Math.min(at,course.deadline(this));
    const next=Math.min(wake,this.emitted+(this.viewer?25:55),course.displayDeadline(this));
    if (next===this.alarm) return;
    clearTimeout(this.timer);
    this.alarm=next;
    this.timer=setTimeout(()=>{
      this.alarm=undefined;
      if (this.#active || this.closed) return;
      const at=this.clock();
      if (this.active && !this.active()) return this.fail("invalid_binding");
      if (at>=wake) void this.step(at,this.clock).catch(err=>this.fail(err.message));
      else {
        try { this.emit(at); this.arm(); }
        catch { this.fail("storage"); }
      }
    },Math.max(1,Math.ceil((next-now)*1000)));
    this.timer.unref?.();
  }

  // Inbound foreground messages already have their own admitted session turn.
  // They supersede a pending distraction, never enqueue an extra inference.
  input(ref,stage) {
    this.attention.input(ref,stage);
    if (this.attention.foreground.size && this.turn?.kind==="ambient") this.turn.interrupted=true;
    this.arm();
  }

  async step(now,clock,invited=false) {
    if (this.closed || this.turn || this.stepping) return;
    return this.#using(async()=>{
      this.stepping=true;
      try {
        if (this.active && !this.active()) throw Error("invalid_binding");
        this.journal.prune(now);
        this.contact.available(this,now);
        await this.command({op:"sense"},now);
        if (this.closed) return;
        if (!invited) await course.dispatch(this,now);
        const {at,trigger,idea}=this.attention.next(this,now);
        if (invited && !this.prevent && !this.dwelling.current && !this.attention.foreground.size)
          return await focus(this,"timer",now,clock);
        if (at<=now && !invited) return await focus(this,trigger,now,clock,idea);
        this.emit(now);
      } finally { this.stepping=false; }
    });
  }

  close() { return this.#closing??=this.#shutdown(); }
  async #shutdown() {
    this.closed=true;
    this.viewer?.(null);
    this.viewer=null;
    clearTimeout(this.timer);
    if (this.#active) await new Promise(resolve=>{this.#drained=resolve;});
    try { if (!this.active || this.active()) this.persist(); }
    finally { try { await this.scene.close(); } finally { this.energy?.close(); this.lease.close(); } }
  }
}
