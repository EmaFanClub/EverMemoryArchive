// One writer, one admission boundary and one alarm, with or without a residence.
import { acquireArchiveWriter } from "../../archive-writer.js";
import {
  attentionDue, resumeAttention, retryAttention, attentionDeadline, idleDeadline,
} from "../../cognition/attention.js";
import { actorFaults } from "../../cognition/trajectory-review.js";
import { Perception } from "@prism-shadow/ema-cognition/world-attention.js";
import { copies } from "../../cognition/private-quote.js";
import { reject } from "../io.mjs";
import { bindMemory } from "./memory.mjs";

const clock=()=>Date.now()/1000;
const rejected=(reason="unavailable")=>({stage:"rejected",reason});

// Both a dry handoff and a live restore must be able to resume this clock.
export function restorableClock({next, pending=false, errors=0}) {
  return typeof pending==="boolean" && Number.isFinite(next) && next>=0 &&
    Number.isSafeInteger(errors) && errors>=0;
}

export class ActorLoop {
  static async open(home,now=clock(),options={}) {
    const lease=acquireArchiveWriter(home,options.binding?.source,options.residence??this.residence??null);
    let actor;
    try {
      const saved=lease.read();
      if (options.binding?.resident && !saved?.source) throw Error("invalid_binding");
      actor=new this(home,now,options,lease);
      await actor.attach(saved,now,options);
      return actor;
    } catch (error) {
      try { await actor?.scene?.close(); } catch { /* keep the startup failure */ }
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
    this.clock=opts.clock??clock;
    this.observe=opts.observe;
    this.idleUntil=opts.idleUntil??idleDeadline;
    this.perception=new Perception();
    this.pulseSlots=[];
    this.attended=[];
    this.turn=null;
    this.channel=null;
    this.delivery=null;
    this.lineAttempt=0;
    this.next=resumeAttention(now);
    this.errors=0;
    this.fault=null;
    this.notice="";
  }

  attach(saved,now,opts) {
    if (saved) this.restore(saved,now);
    this.memory=bindMemory(this,opts.memory);
  }

  restore(saved,now) {
    if (!restorableClock(saved)) throw Error("bad checkpoint");
    const {pending=false,errors=0,fault=null,lineAttempt=0}=saved;
    this.errors=errors;
    this.fault=fault;
    this.lineAttempt=lineAttempt;
    this.next=resumeAttention(now,{next:Math.ceil(saved.next),pending});
    if (pending) this.notice="上次操作中断，保留已预扣的额度";
  }

  checkpoint() {
    const {next,errors,fault,lineAttempt}=this;
    return {next,pending:this.pause,errors,fault,lineAttempt};
  }

  persist() {
    // No scene loaded: leave all of the archive's physical columns untouched.
    this.lease.commit(undefined,this.checkpoint());
  }

  get pause() { return this.turn?.kind==="timer"; }
  get backoff() { return this.errors>0 || this.fault==="budget_limit"; }
  health() {
    return {mode:this.turn?"deciding":this.backoff?"deferred":"ready",
      fault:this.fault==="budget_limit"||actorFaults.turn.includes(this.fault)?this.fault:null};
  }
  emit(now,activity,activityLabel) {
    const {mode:attention,fault}=this.health();
    this.report?.({...(activity && {activity}),...(activityLabel && {activityLabel}),
      nextAt:this.next,attention,reason:fault??undefined});
  }

  #notices=new Set();
  hear(world,valid) {
    const ref={world,valid};
    this.#notices.add(ref);
    if (this.#notices.size>16) this.#notices.delete(this.#notices.values().next().value);
    return ()=>this.#notices.delete(ref);
  }

  includeNotices(turn,q) {
    turn.notices=[];
    for (const ref of this.#notices) {
      if (!ref.valid()) { this.#notices.delete(ref); continue; }
      turn.notices.push(ref);
      const heard=q.heard??=Object.create(null);
      heard[ref.world]=(heard[ref.world]??0)+1;
    }
    return q;
  }

  live(turn) {
    return !this.closed && (!turn || this.turn===turn && !turn.interrupted) && (!this.active || this.active());
  }

  // Admission, not the answer, consumes this prefix. Later facts stay pending.
  #submitted(turn,now) {
    if (turn.submitted) return;
    turn.submitted=true;
    const {kind,change,notices}=turn;
    turn.scene?.submitted();
    for (const ref of notices) this.#notices.delete(ref);
    if (kind==="ambient") this.pulseSlots=[...this.pulseSlots.filter(t=>now-t<3600),Math.ceil(now)];
    const fresh=change?.links.filter(x=>x.kind!=="delivery" && x.until>now)??[];
    if (change) this.attended=this.attended.filter(x=>x.until>now)
      .concat(fresh.map(({key,until})=>({key,until}))).slice(-24);
    change?.consume();
    if (kind==="ambient" || fresh.length) {
      try { this.persist(); }
      catch { /* The turn writes the same checkpoint on completion. */ }
    }
  }

  record(event) {
    try { this.memory?.record(event); }
    catch { /* A recall failure cannot invalidate an acknowledged World effect. */ }
  }

  observeMemory(turn,facts) {
    try { return this.memory?.observe({at:turn.start,kind:turn.kind,facts}); }
    catch { /* Unavailable recall does not remove the live observation. */ }
  }

  recipient(turn,current,privateText) {
    const {q}=turn;
    if (!q.targets?.length) return;
    // A turn may reserve one line. Only the channel can confirm delivery.
    const post=target=>(messages,check)=>{
      check();
      if (!this.live(turn) || !current() || turn.pending || turn.receipt || !q.targets?.includes(target)) return rejected();
      if (!Array.isArray(messages) || messages.length!==1) return rejected("message");
      const [text]=messages;
      if (!this.channel.accepts(text) || privateText(text)) return rejected("message");
      turn.pending={via:target.via,text};
      return {stage:"queued"};
    };
    return {
      current:this.channel.audience,
      targets:q.targets.map(t=>({label:t.label+"（限一条）：",post:post(t)})),
    };
  }

  observation(turn) {
    const {start:now}=turn;
    const facts=this.includeNotices(turn,{time:new Date(now*1000).toISOString()});
    if (this.notice) facts.notice=this.notice;
    const memories=this.observeMemory(turn,facts);
    const q=turn.q={memories};
    if (this.pause && this.channel) q.targets=this.channel.offers(this,now);
    return {
      event:"clock",facts:{...facts,memories},
      recipient:this.recipient(turn,()=>true,text=>copies(text,memories)),
    };
  }

  finishTurn() {
    this.notice="";
    return "ok";
  }

  schedule(now,delay) {
    const fallback=delay && Number.isSafeInteger(delay) ? Math.floor(now)+delay : this.idleUntil;
    this.next=attentionDeadline(now,fallback,this.actionEnd);
  }

  // Wait for live IPC and actor callbacks before releasing the writer.
  #active=0;
  #drained;
  #closing;
  get working() { return this.#active>0; }
  async using(fn) {
    if (this.closed) return reject("busy");
    this.#active++;
    try { return await fn(); }
    finally {
      if (--this.#active===0) { this.#drained?.(); this.arm(); }
    }
  }
  start(fail) {
    this.fail=fail;
    this.arm();
  }

  nextObservation(now) {
    const {scene,change,occupied,blocked}=this.attention?.(now)??{};
    const due=attentionDue({
      now,next:this.next,occupied,blocked,
      foreground:!!this.delivery || this.#foreground.size>0,backoff:this.backoff,retryable:actorFaults.transport.includes(this.fault),
      slots:this.pulseSlots,change,event:scene?.invitation,busy:scene?.busy,
    });
    return {...due,scene,change:change?.rows.length ? change : undefined};
  }

  arm() {
    if (!this.fail || this.closed) return;
    const now=this.clock();
    const wake=this.#active ? Infinity : Math.min(this.nextObservation(now).at,
      this.delivery?.at??Infinity,this.busyUntil??Infinity);
    const next=this.unsettled ? Math.min(wake,now+1) : wake;
    if (next===this.alarm) return;
    clearTimeout(this.timer);
    if (!Number.isFinite(next)) { this.alarm=undefined; return; }
    this.alarm=next;
    this.timer=setTimeout(()=>{
      this.alarm=undefined;
      if (this.closed) return;
      const at=this.clock();
      if (!this.#active && at>=wake) return void this.step(at).catch(err=>this.fail(err.message));
      // A journal retry neither advances the World nor publishes a new scene.
      if (!this.live()) return this.fail("invalid_binding");
      try { this.settle?.(); this.arm(); }
      catch { this.fail("storage"); }
    },Math.max(1,Math.ceil((next-now)*1000)));
    this.timer.unref?.();
  }

  // Inbound foreground messages already have their own admitted session turn.
  // They supersede a pending distraction, never enqueue an extra inference.
  #foreground=new Set();
  input(ref,stage) {
    const wasBusy=this.#foreground.size>0;
    if (stage==="queued" || stage==="batched") this.#foreground.add(ref);
    else if (["done","failed","unrouted","changed"].includes(stage)) this.#foreground.delete(ref);
    if (wasBusy===(this.#foreground.size>0)) return;
    if (this.#foreground.size) {
      const turn=this.turn;
      if (this.pause && !turn.pending?.via) delete turn.q.targets;
      else if (turn) turn.interrupted=true;
      if (this.delivery) {
        this.delivery.interrupted=true;
        this.delivery.at=this.clock();
      }
    }
    this.arm();
  }

  async step(now,clock=this.clock) {
    if (this.#active || this.closed) return;
    if (this.active && !this.active()) throw Error("invalid_binding");
    return this.using(async()=>{
      if (this.sense) await this.sense(now);
      if (!this.closed && this.delivery) await this.delivery.advance();
      if (this.closed) return;
      const due=this.nextObservation(now);
      return due.at<=now ? this.#decide(due,now,clock) : this.emit(now);
    });
  }

  async #decide({trigger:kind,change,scene},now,clock) {
    const turn=this.turn={kind,start:now,change,scene};
    const timer=this.pause, j=this.journal, channel=this.channel;
    let status="interrupted", fault;
    try {
      const view=this.observation(turn,clock);
      view.valid=()=>this.live(turn) && (!scene || scene.valid()) &&
        turn.notices.every(ref=>this.#notices.has(ref) && ref.valid());
      view.submitted=()=>this.#submitted(turn,clock());
      if (timer) this.persist();
      this.emit(now);
      const answer=await this.observe(view)??{};
      if (this.closed && this.active) return;
      if (this.active && !this.active()) throw Error("invalid_binding");
      j?.safe(j.context,answer);
      const pending=turn.pending;
      if (pending?.via) {
        if (!this.live(turn) || this.channel!==channel || !await channel.start(this,pending.via,pending.text,turn.revision,clock())) {
          status="expired";
          return;
        }
        this.until=false;
      }
      if (timer || turn.receipt) this.memory?.remember?.(turn,clock(),answer);
      status=await this.finishTurn(turn,answer,clock);
    } catch (error) {
      if (this.closed && this.active) return;
      const {message,renew}=error;
      if (this.binding && ["invalid_binding","disconnected"].includes(message)) throw error;
      if (message==="expired") status="expired";
      else {
        // A missing quote blocks inference, not the scene. Calls cannot bypass setup backoff.
        if (!renew) fault=message==="pricing_missing" || message==="model_missing" ? "setup"
          : actorFaults.turn.includes(message)?message:"transport";
        status=renew?"budget":"failed";
        if (timer && (renew || !turn.scheduled)) {
          const {stage,...retry}=retryAttention(this.errors,{now:clock(),error:fault??"budget_limit",renew});
          Object.assign(this,retry,{until:false});
          status=stage;
          if (renew) this.notice="今日额度预留不足，明天再想";
          else {
            this.outcome="deferred";
            if (!this.notice || fault!=="action") this.notice="暂时无法回应";
          }
        }
      }
    } finally {
      // A withdrawn scene can still carry a live direct call. Otherwise silence ends only this invitation.
      const withdrawn=!turn.submitted && status==="expired" && scene && !scene.valid();
      if (!withdrawn) {
        scene?.endCall();
        if (kind==="ambient" && !turn.submitted) change.skip();
      }
      this.turn=null;
      const end=clock();
      if (timer && ["ok","expired","failed"].includes(status)) {
        if (status!=="expired" || turn.submitted) { this.fault=null; this.errors=0; }
        if (!turn.scheduled || this.next<=end) this.schedule(end);
      }
      j?.safe(j.finish,this,end,status,fault);
      if (status!=="interrupted") {
        this.persist();
        this.emit(end);
      }
    }
  }

  close() { return this.#closing??=this.#shutdown(); }
  async #shutdown() {
    this.closed=true;
    clearTimeout(this.timer);
    // A managed timer saved pending before submission. Draining releases
    // the turn, but does not make an unanswered submission safe to replay.
    const deciding=this.pause;
    try {
      try { this.closeView?.(); }
      finally { if (this.#active) await new Promise(resolve=>{this.#drained=resolve;}); }
      if (!this.active || !deciding && this.active()) this.persist();
    }
    finally { try { await this.scene?.close(); } finally { this.lease.close(); } }
  }
}
