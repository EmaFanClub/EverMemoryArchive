// One managed actor per archive. UseEma holds the writer until all turns drain.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual as same } from "node:util";
import { resumeAttention, attentionDeadline, pageDeadline } from "../../src/cognition/attention.ts";
import { acquireArchiveWriter } from "../../src/archive-writer.ts";
import { readAssociations } from "../../src/cognition/semantic-memory.ts";
import { read, save, record, reject, digest } from "../io.mjs";
import { perception, lingering, impression, readingNote, retireShelf } from "./reading-awareness.mjs";
import { worldCheckpoint } from "../hd0/checkpoint.mjs";
import { FAULTS, Journal, reflection, continuity } from "./memory.mjs";
import { Attention, focus } from "./attention.mjs";
import { Contact, company } from "./contact.mjs";

const clock=()=>Date.now()/1000;
const defaults=()=>({
  fault:null,until:false,last_call:0,errors:0,seen:[],outcome:"",prevent:false,
  memo:null,lingering:{},sight:{},last_attention:0,last_visit:0,retrospect:{},pulseSlots:[],attended:[],
  outbound:null,lineAttempt:0,departed:0,
});
const keys=[...Object.keys(defaults()),"next"];
export class ActorRuntime {
  static async open(home,now=clock(),options={}) {
    const lease=acquireArchiveWriter(home);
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
      // Interrupted device work is a receipt, never something to replay.
      const old=saved?.course?.scope===l.scope && saved.course.last;
      const pending=l.outbound ?? (old?.via && old.result==="attempt" &&
        {key:saved.courseTurn,phase:old.phase});
      if (pending) {
        const status=pending.phase==="submitting"?"uncertain":"cancelled";
        l.journal.safe(l.journal.delivery,pending.key,status,Math.floor(now));
        l.outbound=null;
      }
      l.receive(l.view,now);
      const last=l.dwelling.last;
      if (!l.view.events.length && last?.key) l.journal.safe(l.journal.result,last);
      if (pending || saved?.course || l.view.catalogChanged || l.view.events.length) l.persist();
      return l;
    } catch (error) {
      await l?.scene?.close().catch(()=>{});
      lease.close();
      throw error;
    }
  }

  constructor(home,now,opts,lease) {
    if (!lease) throw Error("lease required");
    this.home=home;
    this.scope=opts.scope;
    this.binding=opts.binding;
    this.active=opts.active;
    this.report=opts.report;
    this.lease=lease;
    this.out=join(home,"now.json");
    this.store=join(home,"resume.json");
    this.seq=read(this.out).seq??0;
    Object.assign(this,defaults(),{next:resumeAttention(now),pause:"",notice:"",projected:0,
      channel:null,delivery:null,glance:null});
    this.clock=opts.clock??clock;
    this.observe=opts.observe;
    this.idleUntil=opts.idleUntil;
    this.contact=new Contact();
    this.attention=new Attention();
    this.turn=null;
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
    if (this.binding && saved.associations) {
      const {persona,project,space}=this.binding;
      const scope=digest(JSON.stringify(["personas/"+persona,project,space,"hd0"]));
      const graph=readAssociations({scope,now:Math.floor(now),graph:saved.associations,cues:[]});
      if (graph.links.length) this.associations=graph;
    }
    const prior=saved.course?.scope===this.scope && saved.course.social;
    if (prior && lingering.safe(prior.theme) && Number.isSafeInteger(prior.born) && prior.born<=now &&
        now-prior.born<86400 && record(this.lingering)) {
      const key="w"+prior.born.toString(16);
      this.lingering[key]??={kind:"wish",text:prior.theme,born:prior.born};
    }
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
    if (this.associations?.links.length) data.associations=this.associations;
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
    if (op==="medium" && (this.prevent || this.delivery)) return reject("busy");
    const change=(op==="house"||op==="select") && (req.skill??req.selection?.id)!=="break_activity";
    const j=change ? this.journal.fork() : null;
    if (change) j.safe(j.begin,this,now,"studio");
    const held=op==="view" || op==="select" ? continuity.heldDevice(this,Math.trunc(now*1000)) : undefined;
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
    const {home,...display}=structuredClone(this.view.display), waking=continuity.respond_in_bed(this,home,now);
    const pulse=this.attention.status(this,now);
    if (pulse) home.pulse=pulse;
    const medium=continuity.deviceView(this,Math.trunc(now*1000));
    if (medium) home.device=medium;
    else delete home.device;
    const changed=waking||!same(this.projected_device,medium);
    this.projected_device=medium;
    const attention=this.health();
    this.report?.({activity:this.dwelling.current?.id??this.activity,nextAt:this.next,attention:attention.mode,reason:attention.fault??undefined});
    const frame={schema:1,at:Math.trunc(now),seq:++this.seq,status:["blocked","deferred"].includes(attention.mode)?"deferred":"active",
      activity:this.activity,attention,home,...display,since:this.since,next_at:Math.trunc(this.next),
      untilEnd:this.until,history:this.history,memo:this.memo,bili:this.bili,busy:this.pause,notice:this.notice||this.view.state.notice};
    save(this.out,frame);
    this.viewer?.(frame);
    if (!this.pause && (changed || now-this.projected>=(this.glance?3:55))) this.publish(now);
  }
  actions() { return this.view.question.allowed; }
  question(now,turn) {
    const q=structuredClone(this.view.question);
    if (this.notice) q.notice=this.notice;
    q.previous=q.book?this.memo:null;
    q.habitat.changes=perception.compare(this.sight,perception.snapshot(this.habitat));
    q.onMind=lingering.question(this,now);
    this.contact.observe(this,q,now);
    this.attention.observe(this,q,now,turn);
    q.event=q.contact?"presence":"clock";
    return q;
  }

  async performWorld(step,clock) {
    const {serial,revision,view}=this.turn, j=this.journal;
    const q=this.turn.current??this.turn.q;
    const {action,to,index,untilEnd,target}=step;
    const now=clock();
    if (revision!==this.habitat.revision || serial!==this.dwelling.rev) throw Error("stale");
    j.safe(j.selected,step);
    const before=perception.snapshot(this.habitat);
    const thoughtsAt=lingering.capture(this,now,q.onMind);
    const source=action==="read" && {view:this.view,r:{cursor:{...this.r.cursor},spanText:this.r.spanText??this.r.span()}};
    let result;
    if (action!=="attention") {
      result=await this.command({op:"perform",req:{action,to,index,untilEnd,target,revision},serial,key:j.key},now);
      if (result.stage==="failed") return result.stage;
      this.until=result.reading!=null;
      this.outcome=action;
      this.notice="";
    }
    // Preserve the pre-action page and objects for an optional personal note.
    // Nothing in the note can cause (or repeat) a World operation.
    if (!view.outgoing) this.turn.remember=(os,at)=>{
      const thoughts=thoughtsAt(impression({...step,os}));
      const memo=source && readingNote(source,{action,os},now);
      const review=reflection.accept(this,q,thoughts.concern?undefined:os,j.key);
      if (memo) this.memo=memo;
      lingering.commit(this,thoughts,at);
      if (this.turn.recalled) this.associations=this.turn.recalled;
      const info=reflection.commit(this,review,at,q);
      if (info) j.safe(j.reviewed,info);
    };
    perception.remember(this.sight,before);
    if (["take","put","lower","moveVase"].includes(action))
      perception.remember(this.sight,perception.snapshot(this.habitat));
    const at=clock();
    if (action!=="attention" && !this.dwelling.current) this.record(action,"applied",at,"hd0",j.key);
    if (result) this.next=attentionDeadline(at,this.idleUntil(at),this.dwelling.current?.end,result.reading);
    this.persist();
    return result?.stage;
  }

  async apply(step,clock) {
    const {q,session,revision,view,receipt}=this.turn;
    if (this.turn.interrupted) {
      this.next=attentionDeadline(clock(),this.idleUntil(clock()),this.dwelling.current?.end);
      return "expired";
    }
    if (step.via) {
      const now=clock();
      this.journal.safe(this.journal.selected,step);
      if (!await this.channel.start(this,step.via,step.text,revision,now,company(this,now))) throw Error("action");
      this.until=false;
    } else {
      if (!receipt && await this.performWorld(step,clock)==="failed") throw Error("action");
      const at=clock();
      this.turn.remember?.(step.os,at);
      if (!view.outgoing && this.contact.session===session) this.contact.commit(this,q,step,at);
    }
    const at=clock(), end=this.dwelling.current?.end;
    if ((!receipt && !this.until) || this.next<=at) this.next=attentionDeadline(at,this.idleUntil(at),end);
    this.persist();
    return "ok";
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
    // An expired device may be available again. Refresh its World projection too.
    const wake=Math.min(at,this.delivery?.at??Infinity,continuity.displayDeadline(this));
    const next=Math.min(wake,this.emitted+(this.viewer?25:55));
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
    if (this.attention.foreground.size) {
      if (this.turn?.kind==="ambient" || this.turn?.view?.outgoing) this.turn.interrupted=true;
      if (this.delivery) {
        this.delivery.interrupted=true;
        this.delivery.at=this.clock();
      }
    }
    this.arm();
  }

  async step(now,clock) {
    if (this.closed || this.turn || this.stepping) return;
    return this.#using(async()=>{
      this.stepping=true;
      try {
        if (this.active && !this.active()) throw Error("invalid_binding");
        this.journal.prune(now);
        this.contact.available(this,now);
        await this.command({op:"sense"},now);
        if (this.closed) return;
        if (this.delivery) await this.delivery.advance(now,company(this,now));
        const {at,trigger}=this.attention.next(this,now);
        if (at<=now) return await focus(this,trigger,now,clock);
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
    finally { try { await this.scene.close(); } finally { this.lease.close(); } }
  }
}
