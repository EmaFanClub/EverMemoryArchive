// One managed actor per archive. UseEma holds the writer until all turns drain.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { resumeAttention, attentionDeadline, pageDeadline } from "../../src/cognition/attention.ts";
import { acquireArchiveWriter } from "../../src/archive-writer.ts";
import { exact, reject } from "../io.mjs";
import { resolve } from "../hd0/activity.mjs";
import { canRespond } from "../hd0/dwelling.mjs";
import { retireShelf } from "./reading-awareness.mjs";
import { worldCheckpoint } from "../hd0/checkpoint.mjs";
import { busy as deviceBusy } from "../hd0/device.mjs";
import { installedLibrary } from "../hd0/reading-habitat.mjs";
import { FAULTS, Journal, NAME as JOURNAL, continuity, bindMemory } from "./memory.mjs";
import { Attention, focus } from "./attention.mjs";
import { Contact, copiesPrivate } from "./contact.mjs";

const clock=()=>Date.now()/1000;
const frameInterval=25; // Both the paired feed and the local viewer expire at 32s.
const rejected=(reason="unavailable")=>({stage:"rejected",reason});
// Only the public result crosses the tool boundary. start/key identify the
// World lease; neither a second job nor a journal row owns live progress.
const publicReceipt=({id,stage,reason})=>reason ? {id,stage,reason} : {id,stage};
const defaults=()=>({
  fault:null,until:false,errors:0,outcome:"",
  memo:null,lingering:{},sight:{},associations:undefined,last_attention:0,last_visit:0,retrospect:{},pulseSlots:[],attended:[],
  outbound:null,lineAttempt:0,departed:0,displayed:[],bedside:null,
});
const keys=[...Object.keys(defaults()),"next"];
// Both a dry handoff and a live restore must be able to resume this clock.
export function restorableClock({next, pending=false, errors=0}) {
  return typeof pending==="boolean" && Number.isFinite(next) && next>=0 &&
    Number.isSafeInteger(errors) && errors>=0;
}

export class ActorRuntime {
  static async open(home,now=clock(),options={}) {
    const lease=acquireArchiveWriter(home,options.binding?.source);
    let l;
    try {
      const saved=lease.read(), legacy=lease.legacy;
      if (options.binding?.resident && !saved?.source) throw Error("invalid_binding");
      // Only the original archive may predate World receipts or reader marks.
      if (!legacy && (!saved?.worldState || !Object.hasOwn(saved,"bookmarks"))) throw Error("storage");
      // Check before Journal opens or creates the archive.
      if (!saved && existsSync(join(home,JOURNAL))) throw Error("missing checkpoint");
      l=new ActorRuntime(home,now,options,lease);
      l.library=installedLibrary(home,saved,options.binding?.persona);
      const course=legacy && options.scope && saved?.course?.scope===options.scope ? saved.course : null;
      if (saved) l.restore(saved,now);
      l.scene=await options.openScene(home,worldCheckpoint(saved),frame=>{
        if (l.closed || l.active && !l.active()) return;
        const at=l.clock();
        l.receive(frame,at);
        l.emit(at);
      },options.offline);
      l.view=l.scene.frame;
      if (l.view.catalogChanged) retireShelf(l);
      if (l.view.lost) l.memo=null;
      l.attended=(Array.isArray(l.attended)?l.attended:[]).filter(x=>Number.isSafeInteger(x?.until) &&
        x.until>now && x.until<=now+86400 && typeof x.key==="string" && x.key.length<40)
        .slice(-24).map(({key,until})=>({key,until}));
      l.journal=new Journal(home,now);
      if (legacy) options.restore?.(l,saved,now);
      l.memory?.restore?.(now,course?.social);
      // Interrupted device work is a receipt, never something to replay.
      const old=course?.last;
      const pending=l.outbound ?? (old?.via && old.result==="attempt" &&
        {key:saved.courseTurn,phase:old.phase});
      if (pending) l.outbound=null;
      if (l.dwelling.last?.key) l.#unsettled=l.dwelling.last;
      l.receive(l.view,now,!!(pending || course || l.view.catalogChanged));
      if (pending) l.journal.safe(l.journal.delivery,pending.key,
        pending.phase==="submitting"?"uncertain":"cancelled",Math.floor(now));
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
    this.binding=opts.binding;
    this.active=opts.active;
    this.report=opts.report;
    this.lease=lease;
    this.memory=bindMemory(this,opts.memory);
    this.seq=0;
    Object.assign(this,defaults(),{next:resumeAttention(now),notice:"",
      channel:null,delivery:null,glance:null});
    this.clock=opts.clock??clock;
    this.observe=opts.observe; // submitted() consumes the snapshot on host acceptance, not on reply or World success.
    this.idleUntil=opts.idleUntil;
    this.contact=new Contact();
    this.attention=new Attention();
    this.turn=null;
  }

  // Projection only. No physical reducer is constructed in the actor process.
  get pause() { return this.turn?.kind==="timer"; }
  get habitat() { return this.view.state.habitat; }
  get dwelling() { return this.view.state.dwelling; }
  get activity() { return this.view.state.activity; }
  get history() { return this.view.state.history; }
  get since() { return this.view.state.since; }
  get r() { return this.view.reader; }
  get lost() { return this.view.lost; }
  get bili() { return this.view.state.bili; }

  restore(saved,now) {
    if (!restorableClock(saved)) throw Error("bad checkpoint");
    const {pending=false}=saved;
    for (const k of keys) if (Object.hasOwn(saved,k)) this[k]=saved[k];
    this.next=resumeAttention(now,{next:Math.ceil(this.next),pending});
    const recent=at=>Number.isSafeInteger(at) && at>0 && at<=now*1000 && at>=(now-86400)*1000;
    this.displayed=(Array.isArray(this.displayed)?this.displayed:[]).filter(e=>
      recent(e?.at) && typeof e.text==="string" && e.text.trim() && Array.from(e.text).length<=108)
      .slice(-4).map(({at,text})=>({at,text}));
    const {at,posted}=this.bedside??{};
    this.bedside=recent(at) && typeof posted==="boolean" ? {at,posted} : null;
    if (pending) {
      this.until=false;
      this.notice="上次操作中断，保留已预扣的额度";
    }
  }

  // An observer cannot reject or invalidate an already applied World action.
  #record(event) {
    try { this.memory?.record(event); }
    catch { /* The physical checkpoint and its journal still own the receipt. */ }
  }

  receive(frame,now,write=true,witness) {
    // The same command can finish a spread and start a different activity.
    const since=this.view.state.since;
    if (frame.state.edition!==this.view.state.edition || frame.display.room.spread!==this.view.display.room.spread)
      this.memo=null;
    this.view=frame;
    this.contact.available(this,now);
    if (frame.changes.length) this.attention.changed(this,witness,now,frame.changes);
    const turn=this.turn;
    for (const event of frame.events) {
      const {id,status,at,key}=event;
      this.#record({action:id,status,at,source:id==="read"?"hd0":"home",turn:key});
      if (id==="read") {
        if (!this.until) continue;
        if (turn?.receipt?.stage==="started")
          turn.receipt={id:turn.receipt.id,stage:"completed",reason:status};
        this.next=pageDeadline(now,this.next,since);
        this.until=false;
        continue;
      }
      const receipt=turn?.receipt;
      if (receipt?.id!==id || receipt.start!==event.start || receipt.key!==key) continue;
      turn.receipt={id,stage:status};
      if (this.dwelling.rev===turn.serial+1 && this.habitat.revision===turn.revision+1) {
        turn.serial=this.dwelling.rev;
        turn.revision=this.habitat.revision;
      }
    }
    if (write || frame.events.length) this.persist();
    else this.#settle();
  }

  // The same checkpoint settles the job live, after a busy journal, or on
  // restart. Retrying this write never issues another World command.
  #settled;
  #unsettled;
  #settle(last=this.#unsettled) {
    if (!last?.key || last.key===this.#settled) return;
    if (this.journal.safe(this.journal.result,last)===null) this.#unsettled=last;
    else {
      this.#settled=last.key;
      this.#unsettled=null;
    }
  }

  persist(execution,j=this.journal) {
    const data=Object.fromEntries(keys.map(k=>[k,this[k]]));
    data.pending=this.pause;
    this.lease.commit(this.view.state,data);
    if (execution) j.safe(j.executed,this,execution);
    this.#settle(this.dwelling.last);
  }

  #commands=0;
  async command(input,now) {
    // Bind the witness before World I/O. A later visitor cannot inherit this write.
    let witness;
    if (input.op==="serve") {
      const serving=this.contact.serve(this,now,input.req);
      if (!serving) return reject("invalid");
      witness=serving.witness;
      input={...input,req:serving.req};
    }
    this.#commands++;
    try {
      const {value,frame}=await this.scene.send(input,now);
      // HD0 advances before inspecting a command. A read or refusal has no
      // subsequent action commit, but a newly reached line still belongs to it.
      const advanced=frame.state.at!==this.view.state.at &&
        (input.op==="view" || input.op==="sense" || input.op==="room" || value?.ok===false || value?.duplicate===true);
      this.receive(frame,now,advanced,value?.ok && !value.duplicate ? witness?.() : undefined);
      return value;
    } finally {
      if (--this.#commands===0 && this.turn && this.alarm===undefined) this.arm();
    }
  }

  interact(req,now) { return this.#using(()=>this.#interact(req,now)); }
  async #interact(req,now) {
    const {op}=req;
    if (this.closed || (this.turn && op!=="serve" && op!=="view")) return reject("busy");
    if (op==="medium" && this.delivery) return reject("busy");
    const command=op==="select" || op==="medium" ? req.selection : req;
    const stop=op==="house" && req.skill==="break_activity" || op==="select" && command?.action==="break_activity";
    const change=(op==="house"||op==="select") && !stop;
    const j=change ? this.journal.fork() : null;
    if (change) j.safe(j.begin,this,now,"studio");
    const held=continuity.heldDevice(this,Math.trunc(now*1000));
    let result;
    try {
      result=await this.command({op,held,key:j?.key??null,req:command},now);
      const applied=result?.ok && !result.duplicate && op!=="view";
      if (applied && (op==="seat" || change)) this.until=false;
      // A stop only settles the previous job, already saved with the frame.
      if (applied && !stop) this.persist(result.execution,j);
      if (applied || this.view.events.length) this.emit(now);
      if (!result?.execution) return result;
      const {execution,...reply}=result;
      return reply;
    } finally {
      // A committed Studio step already closed its journal with the receipt.
      if (j?.key!=null) {
        if (result?.duplicate) j.safe(j.discard);
        else j.safe(j.finish,this,now,result?.ok===false?"failed":"interrupted");
      }
    }
  }
  health() {
    const limited=this.fault==="budget_limit";
    return {mode:this.turn?"deciding":this.errors||limited?"deferred":"ready",
      fault:limited||FAULTS.includes(this.fault)?this.fault:null};
  }
  #viewers=new Set();
  watch(listener) {
    if (this.closed) throw Error("disconnected");
    const leave=()=>{
      if (!this.#viewers.delete(send) || this.#viewers.size || this.closed) return;
      this.contact.clear();
      this.arm();
    };
    const send=frame=>{
      try { listener(frame); }
      catch { leave(); } // A broken display must not interrupt another viewer or the writer.
    };
    this.#viewers.add(send);
    try {
      this.emit(this.clock());
    } catch (error) {
      this.#viewers.delete(send);
      throw error;
    }
    return leave;
  }
  emit(now) {
    this.emitted=now;
    this.#settle();
    const attention=this.health();
    this.report?.({activity:this.dwelling.current?.id??this.activity,nextAt:this.next,attention:attention.mode,reason:attention.fault??undefined});
    if (this.#viewers.size) {
      const {habitat,home:house}=this.view.display, home={...house};
      continuity.respond_in_bed(this,home,now);
      const pulse=this.attention.status(this,now);
      if (pulse) home.pulse=pulse;
      const medium=continuity.deviceView(this,Math.trunc(now*1000));
      if (medium) home.device=medium;
      else delete home.device;
      const frame={schema:1,at:Math.trunc(now),seq:++this.seq,status:attention.mode==="deferred"?"deferred":"active",
        activity:this.activity,attention,home,habitat,since:this.since,next_at:Math.trunc(this.next),untilEnd:this.until};
      for (const viewer of this.#viewers) viewer(frame);
    }
    // While deciding only the viewer heartbeat is armed. Other active
    // operations rearm on drain, once their last World frame is committed.
    if (this.turn || !this.#active) this.arm();
  }
  question(now,turn) {
    const q=structuredClone(this.view.question);
    if (this.notice) q.notice=this.notice;
    this.contact.observe(this,q,now,turn);
    this.memory?.orient?.(q,now);
    this.attention.observe(this,q,now,turn);
    return q;
  }

  live(turn) {
    return this.turn===turn && !this.closed && !turn.interrupted && (!this.active || this.active());
  }

  here(turn,now) {
    return this.live(turn) && this.contact.valid(this,turn,now);
  }

  // A contact adds speech targets, not extra actions or a new observation.
  observation(turn,clock) {
    const {kind,start:now}=turn, timer=kind==="timer", j=this.journal;
    const q=turn.q=this.question(now,turn);
    j.safe(j.begin,this,now,timer?null:kind,q);
    if (!timer && j.key==null) throw Error("storage");
    if (timer && j.key && this.channel) q.targets=this.channel.offers(this,now,turn.company);
    const {habitat,book,current,time,position,home,lines,items,desk,notice,atEndOfSpread,
      previous,heard,nearbyChanges,recentNearby,visitor,roomActivity,onMind}=q;
    const facts={time,current,home,habitat,book,position,atEndOfSpread,desk,notice,
      lines:lines?.slice(0,24).map(x=>x.slice(0,120)),items,heard,nearbyChanges,
      recentNearby,visitor,roomActivity,company:turn.company,sky:turn.sky};
    try { q.memories=this.memory?.observe({at:now,kind,facts}); }
    catch { /* Unavailable recall does not remove the live scene. */ }
    const {review}=q;
    // A visitor can leave without revoking the actor's own work.
    const live=()=>timer ? this.live(turn) : this.here(turn,clock());
    const currentFrame=()=>turn.revision===this.habitat.revision && turn.serial===this.dwelling.rev;
    const post=(target,text)=>{
      if (!live() || !currentFrame() || turn.pending || turn.receipt || !q.targets?.includes(target)) return rejected();
      if (!this.channel.accepts(text) || copiesPrivate(text,q)) return rejected("message");
      turn.pending={via:target.via,text};
      return {stage:"queued"};
    };
    const room=async(action,args,check)=>{
      if (!live() || !currentFrame() && !turn.receipt) return rejected("expired");
      const object=action!==undefined && exact(args,["object"]) ? args.object : undefined;
      if (turn.pending || !exact(args,[]) && !(typeof object==="string" && object)) return rejected();
      check();
      if (action!==undefined && action!=="inspect")
        return currentFrame() ? this.act(turn,clock,action,object) : rejected("expired");
      // World can finish our action just before checking the frame. A stale
      // query retires that view, not the receipt delivered with it.
      const info=currentFrame() && await this.inspect(turn,clock,action,object);
      check();
      if (!live()) return rejected("expired");
      const progress=turn.receipt && {receipt:publicReceipt(turn.receipt)};
      if (!currentFrame() || info?.ok===false) return progress ?? rejected("expired");
      return info ? {...info,...progress} : rejected();
    };
    const association=turn.change && this.memory?.cue?.(turn.change);
    return {
      event:q.event,room,contact:turn.contact,
      association,associationUntil:association ? turn.change.expiresAt*1000 : undefined,
      recipient:q.targets?.length ? {
        current:this.channel.audience,
        targets:q.targets.map(t=>({label:t.label,post:text=>post(t,text)})),
      } : undefined,
      valid:()=>this.live(turn) && this.attention.valid(this,turn,clock()),
      submitted:()=>this.attention.attended(this,turn,clock()),
      facts:{...facts,previous,onMind:onMind && Object.values(onMind),memories:q.memories,
        review:review && {events:review.events.map(({id,...fact})=>fact),
          previous:review.previous && {feeling:review.previous.feeling,ago:review.previous.ago}}},
    };
  }

  async inspect(turn,clock,action,object) {
    const {kind,serial,revision,q}=turn;
    let scene;
    if (object!=="visitor" && (kind==="timer" || kind==="ambient")) {
      const req={action,object,revision};
      if (kind==="ambient") req.rows=q.nearbyChanges??[];
      scene=await this.command({op:"room",req,serial},clock());
      if (object || scene?.ok===false) return scene;
    }
    return this.contact.interaction(this,turn,clock(),{object,scene});
  }

  async act(turn,clock,action,object) {
    const now=clock();
    let step;
    if (turn.kind==="call" || object==="visitor" || !object && ["glance","listen","stand"].includes(action)) {
      step=this.contact.interaction(this,turn,now,{action,object});
    } else if (turn.kind==="timer") {
      step=resolve(this.view.question,action,object);
      return step ? this.performWorld(step,clock) : rejected();
    } else if (turn.kind==="ambient" && canRespond(this,action,now,turn.q.nearbyChanges)) {
      step=resolve(turn.q,action,object);
    }
    if (!step) return rejected();
    turn.pending=step;
    return {id:step.id,stage:"queued"};
  }

  schedule(now,reading) {
    this.next=attentionDeadline(now,this.idleUntil,this.dwelling.current?.end,reading);
  }

  async performWorld(step,clock) {
    const turn=this.turn, j=this.journal, now=clock();
    const {serial,revision}=turn, {id,action,to,index,untilEnd,target}=step;
    j.safe(j.selected,step,this,now);
    const applied=this.memory?.capture?.(step,now);
    const key=j.key;
    const result=await this.command({op:"perform",req:{action,to,index,untilEnd,target,revision},serial,key},now);
    if (result?.ok===false) return rejected(result.reason==="stale"?"expired":"unavailable");
    const {stage,reading,execution}=result;
    turn.memory=undefined;
    turn.receipt={id,stage,start:execution.start,key};
    turn.serial=this.dwelling.rev;
    turn.revision=this.habitat.revision;
    const at=clock();
    if (execution.stage!=="failed") {
      turn.memory=applied?.(at);
      this.until=reading!=null;
      this.outcome=action;
      this.notice="";
      this.schedule(at,reading);
      turn.scheduled=true;
    }
    if (execution.at!=null) this.#record({action,status:execution.stage,at:execution.at,source:"hd0",turn:key});
    this.persist(execution);
    this.emit(at);
    return publicReceipt(turn.receipt);
  }

  async finishTurn(turn,answer,clock) {
    if (turn.interrupted) return "expired";
    const via=turn.pending?.via;
    if (via) {
      const {text}=turn.pending;
      if (!await this.channel.start(this,via,text,turn.revision,clock())) return "expired";
      this.until=false;
      // Delivery owns this draft now. It is not a queued Room gesture.
      turn.pending=undefined;
    }
    if (turn.kind==="timer") this.memory?.remember?.(turn,clock(),answer);
    return via && !answer.speech ? "ok" : this.contact.accept(this,turn,answer,clock);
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
    return this.#using(()=>{
      if (req?.op==="outcome") {
        // witnessed: no row for invalid input, false for a duplicate; safe returns null on storage failure.
        const row=this.journal.safe(this.journal.witnessed,req,now);
        if (!row) return reject(row===false?"stale":row===null?"busy":"invalid");
        const {detail,...event}=row;
        this.#record({...event,source:"room"});
        return {ok:true};
      }
      const result=this.contact.signal(this,req,now);
      return result?.request ? focus(this,result.request.op,now,clock,result) : result;
    });
  }

  // World pushes completions. A slow decision can still project its current
  // state, but it never samples the World or starts a second decision.
  start(fail) {
    this.fail=fail;
    this.arm();
  }

  arm() {
    if (!this.fail || this.closed) return;
    const now=this.clock();
    // The active lease masks the next reply's media even without a Room viewer.
    // A posted receipt, in contrast, needs only a display refresh.
    const device=this.view.display.home.device;
    const refresh=deviceBusy(device) ? device.until/1000 : this.#viewers.size ? continuity.displayDeadline(this) : Infinity;
    const wake=this.#active ? Infinity : Math.min(this.attention.next(this,now).at,
      this.delivery?.at??Infinity,refresh);
    const next=this.#viewers.size || this.#unsettled ? Math.min(wake,this.emitted+frameInterval) : wake;
    if (next===this.alarm && next!==wake) return;
    clearTimeout(this.timer);
    if (!Number.isFinite(next)) { this.alarm=undefined; return; }
    this.alarm=next;
    this.timer=setTimeout(()=>{
      this.alarm=undefined;
      if (this.closed || this.#commands || this.#active && !this.turn) return;
      const at=this.clock();
      if (this.active && !this.active()) return this.fail("invalid_binding");
      if (!this.#active && at>=wake) void this.step(at,this.clock).catch(err=>this.fail(err.message));
      else {
        try { this.emit(at); }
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
      const turn=this.turn;
      if (turn?.kind==="ambient" || turn?.pending?.via) turn.interrupted=true;
      else if (turn?.kind==="timer") delete turn.q.targets;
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
        await this.command({op:"sense"},now);
        if (this.closed) return;
        if (this.delivery) await this.delivery.advance();
        const change=this.attention.sample(this,now);
        const {at,trigger}=this.attention.next(this,now,change);
        if (trigger!=="idle" && at<=now) return await focus(this,trigger,now,clock,{change});
        this.emit(now);
      } finally { this.stepping=false; }
    });
  }

  close() { return this.#closing??=this.#shutdown(); }
  async #shutdown() {
    this.closed=true;
    for (const viewer of this.#viewers) viewer(null);
    this.#viewers.clear();
    clearTimeout(this.timer);
    // A managed timer saved pending before submission. Draining releases
    // the turn, but does not make an unanswered submission safe to replay.
    const deciding=this.pause;
    if (this.#active) await new Promise(resolve=>{this.#drained=resolve;});
    try { if (!this.active || !deciding && this.active()) this.persist(); }
    finally { try { await this.scene.close(); } finally { this.lease.close(); } }
  }
}
