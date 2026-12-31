// One HD0 resident per archive. Release its writer only after all turns drain.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { attentionDue, resumeAttention, retryAttention, attentionDeadline } from "../../ema/src/cognition/attention.ts";
import { Perception } from "../../ema/src/cognition/world-attention.ts";
import { acquireArchiveWriter } from "../../ema/src/archive-writer.ts";
import { exact, reject } from "../../ema/runtime/io.mjs";
import { transportFaults, turnFaults } from "../src/hd0-view.ts";
import { roomWatch } from "../src/room-watch.ts";
import { residentRoom } from "../src/room-actor.ts";
import { resolve } from "../runtime/activity.mjs";
import { worldCheckpoint } from "../runtime/checkpoint.mjs";
import { busy as deviceBusy } from "../runtime/device.mjs";
import { installedLibrary } from "../runtime/reading-habitat.mjs";
import { retireShelf } from "./reading-awareness.mjs";
import { Journal, NAME as JOURNAL } from "./journal.mjs";
import { heldDevice, projectDevice } from "./continuity.mjs";
import { bindMemory } from "./memory.mjs";
import { publicLine, copiesPrivate } from "./contact.mjs";

const clock=()=>Date.now()/1000;
const rejected=(reason="unavailable")=>({stage:"rejected",reason});
// Only the public result crosses the tool boundary. start/key identify the
// World lease; neither a second job nor a journal row owns live progress.
const publicReceipt=({id,stage,reason})=>reason ? {id,stage,reason} : {id,stage};
const defaults=()=>({
  fault:null,until:false,errors:0,outcome:"",
  memo:null,lingering:{},sight:{},associations:undefined,retrospect:{},pulseSlots:[],attended:[],
  outbound:null,lineAttempt:0,awaySince:0,displayed:[],bedside:null,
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
      if (legacy && saved?.departed && !Object.hasOwn(saved,"awaySince")) saved.awaySince=saved.departed;
      if (saved) l.restore(saved,now);
      l.scene=await options.openScene(home,worldCheckpoint(saved),frame=>{
        if (!l.live()) return;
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
    Object.assign(this,defaults(),{next:resumeAttention(now),notice:"",
      channel:null,delivery:null,glance:null});
    this.clock=opts.clock??clock;
    this.observe=opts.observe; // submitted() consumes the snapshot on host acceptance, not on reply or World success.
    this.idleUntil=opts.idleUntil;
    this.perception=new Perception();
    this.room=residentRoom({
      active:()=>this.live(),
      at:()=>this.habitat.at,
      witness:fact=>fact ? this.perception.add(fact.changes,fact.serial) : this.perception.clear(),
      perform:request=>this.interact(request,this.clock()),
      changed:event=>this.#roomChanged(event),
    });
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
    if (!Number.isSafeInteger(this.awaySince) || this.awaySince<0 || this.awaySince>now) this.awaySince=0;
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

  receive(frame,now,write=true) {
    // The same command can finish a spread and start a different activity.
    const since=this.view.state.since;
    if (frame.state.edition!==this.view.state.edition || frame.reader.spread!==this.view.reader.spread)
      this.memo=null;
    if (frame.question.habitat.at!==this.view.question.habitat.at) this.room.moved();
    this.view=frame;
    const turn=this.turn;
    for (const event of frame.events) {
      const {id,status,at,key}=event;
      this.#record({action:id,status,at,source:id==="read"?"hd0":"home",turn:key});
      if (id==="read") {
        if (!this.until) continue;
        if (turn?.receipt?.stage==="started")
          turn.receipt={id:turn.receipt.id,stage:"completed",reason:status};
        // A finished spread can bring the alarm forward, never into its first minute.
        this.next=Math.max(since+60,Math.min(this.next,Math.floor(now)+1));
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
    if (!this.#active) this.#arm(); // A World push has no enclosing operation to rearm it.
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
    if (this.#unsettled && this.turn) this.#arm();
  }

  #commands=0;
  async command(input,now) {
    this.#commands++;
    try {
      const {value,frame}=await this.scene.send(input,now);
      // HD0 advances before inspecting a command. A read or refusal has no
      // subsequent action commit, but a newly reached line still belongs to it.
      const advanced=frame.state.at!==this.view.state.at &&
        (input.op==="view" || input.op==="sense" || input.op==="room" || value?.ok===false || value?.duplicate===true);
      this.receive(frame,now,advanced);
      return value;
    } finally { this.#commands--; }
  }

  interact(req,now) { return this.#using(()=>this.#interact(req,now)); }
  async #interact(req,now) {
    const {op,...fields}=req;
    if (this.turn && op!=="use" && op!=="view") return reject("busy");
    if (this.#commands && ["use","seat","activate"].includes(op)) return reject("busy");
    if (op==="medium" && this.delivery) return reject("busy");
    const command=op==="select" || op==="medium" ? req.selection : fields;
    const stop=op==="activate" && req.skill==="break_activity" || op==="select" && command?.action==="break_activity";
    const change=(op==="activate"||op==="select") && !stop;
    const j=change ? this.journal.fork() : null;
    if (change) j.safe(j.begin,this,now,"studio");
    const held=heldDevice(this,Math.trunc(now*1000));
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
      if (j?.key!=null) {
        if (result?.duplicate) j.safe(j.discard);
        else j.safe(j.finish,this,now,result?.ok===false?"failed":"interrupted");
      }
    }
  }
  get backoff() { return this.errors>0 || this.fault==="budget_limit"; }
  health() {
    return {mode:this.turn?"deciding":this.backoff?"deferred":"ready",
      fault:this.fault==="budget_limit"||turnFaults.includes(this.fault)?this.fault:null};
  }
  #display=roomWatch(now=>this.#project(now),()=>this.clock());
  watch(listener,monitor=true) {
    if (!this.live()) throw Error("disconnected");
    return this.#display.watch(this.clock(),listener,monitor);
  }

  #project(now) {
    const {habitat,home:house}=this.view.display, home={...house};
    const refreshAt=projectDevice(this,home,now);
    const thinking=this.turn?.kind==="ambient" && this.turn.scene?.valid();
    const rows=thinking ? this.turn.change.rows : this.perception.pulse();
    if (rows.length) home.pulse={phase:thinking?"thinking":"batch",count:rows.reduce((n,x)=>n+x.count,0),
      objects:[...new Set(rows.map(x=>x.object))]};
    const {mode:status,fault}=this.health();
    return {status,auth:status==="deferred"&&fault==="auth",activity:this.activity,home,habitat,refreshAt,
      timing:{at:Math.trunc(now),since:this.since,next:Math.trunc(this.next),untilEnd:this.until,fault}};
  }

  emit(now) {
    const attention=this.health();
    this.report?.({activity:this.dwelling.current?.id??this.activity,nextAt:this.next,attention:attention.mode,reason:attention.fault??undefined});
    this.#display.publish(now);
  }

  #notices=new Set();
  hear(world,valid) {
    const ref={world,valid};
    this.#notices.add(ref);
    if (this.#notices.size>16) this.#notices.delete(this.#notices.values().next().value);
    return ()=>this.#notices.delete(ref);
  }

  question(now,turn=this.nextObservation(now)) {
    const q=structuredClone(this.view.question);
    const {visitor,call,event}=turn.scene??{};
    if (visitor) q.visitor=visitor;
    if (call) q.call=call;
    q.event=event??"clock";
    if (this.notice) q.notice=this.notice;
    this.memory?.orient?.(q,now,turn.change?.links);
    if (turn.change) q.nearbyChanges=turn.change.rows;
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

  #observation(turn,clock) {
    const {kind,start:now,scene:peer}=turn, timer=this.pause, j=this.journal;
    const q=turn.q=this.question(now,turn);
    peer?.observed();
    j.safe(j.begin,this,now,timer?null:kind,q);
    if (!timer && j.key==null) throw Error("storage");
    if (timer && j.key && this.channel) q.targets=this.channel.offers(this,now);
    const {habitat,book,current,time,position,home,lines,items,desk,notice,atEndOfSpread,
      previous,heard,nearbyChanges,visitor,call,onMind}=q;
    const facts={time,current,home,habitat,book,position,atEndOfSpread,desk,notice,
      lines:lines?.slice(0,24).map(x=>x.slice(0,120)),items,heard,nearbyChanges,visitor,call};
    try { q.memories=this.memory?.observe({at:now,kind,facts}); }
    catch { /* Unavailable recall does not remove the live scene. */ }
    const {review}=q;
    // A visitor can leave without revoking the actor's own work.
    const live=()=>this.live(turn) && (timer || turn.receipt || peer?.valid());
    const currentFrame=()=>turn.revision===this.habitat.revision && turn.serial===this.dwelling.rev;
    const post=(target,text)=>{
      if (!live() || turn.revision!==this.habitat.revision || turn.pending || turn.receipt || !q.targets?.includes(target)) return rejected();
      if (!this.channel.accepts(text) || copiesPrivate(text,q)) return rejected("message");
      turn.pending={via:target.via,text};
      return {stage:"queued"};
    };
    const room=async(action,args,check)=>{
      const object=action!==undefined && exact(args,["object"]) ? args.object : undefined;
      const current=object==="visitor" || currentFrame();
      if (!live() || !current && !turn.receipt) return rejected("expired");
      if (turn.pending || !exact(args,[]) && !(typeof object==="string" && object)) return rejected();
      check();
      // A changed lamp invalidates a household command, not an invitation.
      if (object==="visitor") {
        if (!peer?.valid()) return rejected();
        if (action==="inspect") return {id:object,label:"访客",state:visitor?.at??"",verbs:peer.actions};
        if (!peer.actions.includes(action)) return rejected();
        turn.pending={gesture:action};
        return {id:action,stage:"queued"};
      }
      if (action!==undefined && action!=="inspect") {
        if (!current) return rejected("expired");
        const step=resolve(this.view.question,action,object);
        return step ? this.performWorld(step,clock) : rejected();
      }
      let scene;
      if (current) {
        const {serial,revision}=turn, req={action,object,revision};
        scene=await this.command({op:"room",req,serial},clock());
        check();
        if (!live()) return rejected("expired");
      }
      const progress=turn.receipt && {receipt:publicReceipt(turn.receipt)};
      if (!currentFrame() || scene?.ok===false) return progress ?? rejected("expired");
      if (!scene) return rejected();
      if (scene.objects && peer?.valid())
        scene.objects.push({id:"visitor",label:"访客",state:visitor?.at??""});
      return {...scene,...progress};
    };
    return {
      event:q.event,room,addressed:peer?.addressed??false,
      association:turn.change && this.memory?.cue?.(turn.change),
      recipient:q.targets?.length ? {
        current:this.channel.audience,
        targets:q.targets.map(t=>({label:t.label,post:text=>post(t,text)})),
      } : undefined,
      valid:()=>this.live(turn) && (!peer || peer.valid()) &&
        turn.notices.every(ref=>this.#notices.has(ref) && ref.valid()),
      submitted:()=>this.#submitted(turn,clock()),
      facts:{...facts,previous,onMind:onMind && Object.values(onMind),memories:q.memories,
        review:review && {events:review.events.map(({id,...fact})=>fact),
          previous:review.previous && {feeling:review.previous.feeling,ago:review.previous.ago}}},
    };
  }

  schedule(now,reading) {
    const fallback=reading && Number.isSafeInteger(reading) ? Math.floor(now)+reading : this.idleUntil;
    this.next=attentionDeadline(now,fallback,this.dwelling.current?.end);
  }

  async performWorld(step,clock) {
    const turn=this.turn, j=this.journal, now=clock();
    const {serial,revision}=turn, {id,action,to,index,untilEnd,target}=step;
    j.safe(j.selected,step,this,now);
    const applied=this.memory?.capture?.(step,now);
    const key=j.key;
    const result=await this.command(
      {op:"perform",req:{action,to,index,untilEnd,target,revision},serial,key},now);
    if (result?.ok===false) return rejected(result.reason==="stale"?"expired":"unavailable");
    const {stage,reading,execution}=result;
    turn.memory=undefined;
    turn.receipt={id,stage:stage??execution.stage,start:execution.start,key};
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

  async #finishTurn(turn,answer,clock) {
    const {pending,scene}=turn;
    if (pending?.via) {
      if (!this.live(turn) || !await this.channel.start(this,pending.via,pending.text,turn.revision,clock()))
        return "expired";
      this.until=false;
    }
    const own=this.pause || turn.receipt;
    if (own) this.memory?.remember?.(turn,clock(),answer);
    if (!scene || !this.live(turn)) return own ? "ok" : "expired";

    const gesture=pending?.gesture;
    const text=scene.addressed && publicLine(turn.q,answer.speech,answer.note);
    if (!gesture && !text) return "ok";
    const j=this.journal, key=j.key;
    if (!key) return "failed";
    // Reserve these two intentions before sending: even a synchronous
    // renderer must confirm the exact effect it received, independently.
    j.safe(j.offered,gesture,!!text);
    const gestureSent=gesture && scene.offer({kind:"act",action:gesture},this.#presented.bind(this,key,gesture,null));
    const speechSent=text && scene.offer({kind:"say",text},this.#presented.bind(this,key,"say",text));
    return gestureSent || speechSent || turn.receipt || pending?.via ? "ok" : "expired";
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
      if (--this.#active===0) { this.#drained?.(); this.#arm(); }
    }
  }
  open(port) { return this.room.open(port); }

  #presented(key,kind,text,shown,outcomes) {
    const now=this.clock(), j=this.journal;
    if (!key || !(outcomes===true || ["say","glance","listen"].includes(kind))) return;
    if (!j.safe(j.presented,key,now,kind,shown)) return;
    if (kind==="say" && shown) {
      this.displayed=[...this.displayed,{at:Math.trunc(now*1000),text}].slice(-4);
      this.persist();
    }
  }

  #roomChanged(event) {
    const now=this.clock(), j=this.journal;
    if (event?.type==="record") {
      // The broker attests to the result. Only the resident dates its receipt.
      const fields=["type","ticket","action","status"];
      if (event.detail!==undefined) fields.push("detail");
      if (!exact(event,fields)) return;
      const {type,...input}=event;
      const row=j.safe(j.witnessed,{...input,at:Math.trunc(now)});
      if (row) {
        const {detail,...receipt}=row;
        this.#record({...receipt,source:"room"});
      }
      return;
    }
    // Only an explicit departure can support an absence-based delivery.
    // Loss of a renderer, a socket, a seat or proximity is not a departure.
    if (event?.type==="leave" && event.shared===true || this.awaySince && (event?.type==="view" || event?.type==="call")) {
      this.awaySince=event.type==="leave" ? Math.floor(now) : 0;
      this.persist();
    }
    this.#display.publish(now);
    this.#arm();
  }

  // Physical completions arrive from World even during a slow decision.
  start(fail) {
    this.fail=fail;
    this.#arm();
  }

  nextObservation(now) {
    const scene=this.room.capture(), scope={world:"hd0",actor:this.binding?.persona??"offline"};
    const change=this.perception.sample(now,scope,this.memory?.links?.(now)??[],
      this.attended.filter(x=>x.until>now).map(x=>x.key));
    const {current}=this.dwelling;
    const due=attentionDue({
      now,next:this.next,occupied:!!current,blocked:current?.id==="sleep",
      foreground:!!this.delivery || this.#foreground.size>0,backoff:this.backoff,retryable:transportFaults.includes(this.fault),
      slots:this.pulseSlots,change,event:scene?.invitation,busy:scene?.busy,
    });
    return {...due,scene,change:change.rows.length ? change : undefined};
  }

  #arm() {
    if (!this.fail || this.closed) return;
    const now=this.clock();
    // Only releasing a busy device changes the actor's physical capabilities.
    const device=this.view.display.home.device;
    const wake=this.#active ? Infinity : Math.min(this.nextObservation(now).at,
      this.delivery?.at??Infinity,deviceBusy(device) ? device.until/1000 : Infinity);
    const next=this.#unsettled ? Math.min(wake,now+1) : wake;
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
      try { this.#settle(); this.#arm(); }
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
    this.#arm();
  }

  async step(now,clock=this.clock) {
    if (this.#active || this.closed) return;
    if (this.active && !this.active()) throw Error("invalid_binding");
    return this.#using(async()=>{
      this.journal.prune(now);
      await this.command({op:"sense"},now);
      if (!this.closed && this.delivery) await this.delivery.advance();
      if (this.closed) return;
      const due=this.nextObservation(now);
      return due.at<=now ? this.#decide(due,now,clock) : this.emit(now);
    });
  }

  async #decide({trigger:kind,change,scene},now,clock) {
    const turn=this.turn={kind,start:now,change,scene,serial:this.dwelling.rev,revision:this.habitat.revision};
    const timer=this.pause, j=this.journal;
    let status="interrupted", fault;
    try {
      const view=this.#observation(turn,clock);
      if (timer) this.persist();
      this.emit(now);
      const answer=await this.observe(view)??{};
      if (this.closed && this.active) return;
      if (this.active && !this.active()) throw Error("invalid_binding");
      j.safe(j.context,answer);
      status=await this.#finishTurn(turn,answer,clock);
    } catch (error) {
      if (this.closed && this.active) return;
      const {message,renew}=error;
      if (this.binding && ["invalid_binding","disconnected"].includes(message)) throw error;
      if (message==="expired") status="expired";
      else {
        // A missing quote blocks inference, not the scene. Calls cannot bypass setup backoff.
        if (!renew) fault=message==="pricing_missing" || message==="model_missing" ? "setup"
          : turnFaults.includes(message)?message:"transport";
        status=renew?"budget":"failed";
        if (timer && (renew || !turn.scheduled)) {
          const {stage,...retry}=retryAttention(this.errors,{now:clock(),error:fault??"budget_limit",renew});
          Object.assign(this,retry,{until:false});
          status=stage;
          if (renew) this.notice="今日额度预留不足，明天再想";
          else {
            this.outcome="deferred";
            if (!this.notice || fault!=="action") this.notice="暂时无法回应，保留上次位置";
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
      j.safe(j.finish,this,end,status,fault);
      if (status!=="interrupted") {
        this.persist();
        this.emit(end);
      }
    }
  }

  close() { return this.#closing??=this.#shutdown(); }
  async #shutdown() {
    this.closed=true;
    this.room.close();
    this.#display.close();
    clearTimeout(this.timer);
    // A managed timer saved pending before submission. Draining releases
    // the turn, but does not make an unanswered submission safe to replay.
    const deciding=this.pause;
    if (this.#active) await new Promise(resolve=>{this.#drained=resolve;});
    try { if (!this.active || !deciding && this.active()) this.persist(); }
    finally { try { await this.scene.close(); } finally { this.lease.close(); } }
  }
}
