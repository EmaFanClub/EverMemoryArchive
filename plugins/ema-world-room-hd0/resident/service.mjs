// HD0 projects the World child's scene into the host's observation clock.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ObservationClock } from "@prism-shadow/ema-penguin/observation.js";
import { Perception } from "@prism-shadow/ema-cognition/world-attention.js";
import { actorFaults } from "@prism-shadow/ema-world/trajectory.js";
import { exact, reject } from "./io.ts";
import { hd0Labels } from "../src/hd0-actions.ts";
import { activitySummary } from "../src/hd0-view.ts";
import { roomWatch } from "../src/room-watch.ts";
import { residentRoom } from "../src/room-actor.ts";
import { resolve } from "../runtime/activity.mjs";
import { worldCheckpoint } from "../runtime/checkpoint.mjs";
import { busy as deviceBusy } from "../runtime/device.mjs";
import { installedLibrary } from "../runtime/reading-habitat.mjs";
import { retireShelf } from "./reading-awareness.mjs";
import { Journal, NAME as JOURNAL } from "./journal.mjs";
import { heldDevice, projectDevice } from "./continuity.mjs";
import { notebook } from "./memory.mjs";
import { contactMedia, publicLine, copiesPrivate } from "./contact.mjs";

const rejected=(reason="unavailable")=>({stage:"rejected",reason});
// Only the public result crosses the tool boundary. start/key identify the
// World lease; neither a second job nor a journal row owns live progress.
const publicReceipt=({id,stage,reason})=>reason ? {id,stage,reason} : {id,stage};
const defaults=()=>({
  until:false,outcome:"",
  memo:null,lingering:{},sight:{},associations:undefined,retrospect:{},pulseSlots:[],attended:[],
  outbound:null,awaySince:0,displayed:[],bedside:null,
});
const keys=Object.keys(defaults());

export class ActorRuntime extends ObservationClock {
  static residence="hd0";
  #perception=new Perception();

  async attach(saved,now,options) {
    const {home,lease}=this, legacy=lease.legacy;
    const physical=legacy ? saved : lease.world;
    // A running actor can acquire a home for the first time. A previously
    // saved home, however, must still include both receipts and bookmarks.
    if (!legacy && physical && (!physical.worldState || !Object.hasOwn(physical,"bookmarks"))) throw Error("storage");
    if (!physical && existsSync(join(home,JOURNAL))) throw Error("missing checkpoint");
    this.library=installedLibrary(home,physical,options.binding?.persona);
    const course=legacy && options.scope && saved?.course?.scope===options.scope ? saved.course : null;
    if (legacy && saved?.departed && !Object.hasOwn(saved,"awaySince")) saved.awaySince=saved.departed;
    if (saved) this.restore(saved,now);
    this.scene=await options.openScene(home,physical && worldCheckpoint(saved),frame=>{
      if (!this.live()) return;
      const at=this.clock();
      this.receive(frame,at);
      this.emit(at);
    },options.offline);
    this.view=this.scene.frame;
    if (this.view.catalogChanged) retireShelf(this);
    if (this.view.lost) this.memo=null;
    this.attended=(Array.isArray(this.attended)?this.attended:[]).filter(x=>Number.isSafeInteger(x?.until) &&
      x.until>now && x.until<=now+86400 && typeof x.key==="string" && x.key.length<40)
      .slice(-24).map(({key,until})=>({key,until}));
    this.journal=new Journal(home,now);
    if (legacy) options.restore?.(this,saved,now);
    this.memory?.restore?.(now,course?.social);
    // Interrupted device work is a receipt, never something to replay.
    const old=course?.last;
    const pending=this.outbound ?? (old?.via && old.result==="attempt" &&
      {key:saved.courseTurn,phase:old.phase});
    if (pending) this.outbound=null;
    if (this.dwelling.last?.key) this.#unsettled=this.dwelling.last;
    this.receive(this.view,now,!!(pending || course || this.view.catalogChanged));
    if (pending) this.journal.safe(this.journal.delivery,pending.key,
      pending.phase==="submitting"?"uncertain":"cancelled",Math.floor(now));
  }

  constructor(home,now,opts,lease) {
    super(home,now,opts,lease);
    Object.assign(this,defaults(),{glance:null});
    this.memory=this.bindMemory(opts.memory,()=>notebook(this));
    this.room=residentRoom({
      active:()=>this.live(),
      at:()=>this.habitat.at,
      witness:fact=>fact ? this.#perception.add(fact.changes,fact.serial) : this.#perception.clear(),
      perform:request=>this.interact(request,this.clock()),
      changed:event=>this.#roomChanged(event),
    });
    this.contactMedia=contactMedia(this);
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
    super.restore(saved,now);
    for (const k of keys) if (Object.hasOwn(saved,k)) this[k]=saved[k];
    if (!Number.isSafeInteger(this.awaySince) || this.awaySince<0 || this.awaySince>now) this.awaySince=0;
    const recent=at=>Number.isSafeInteger(at) && at>0 && at<=now*1000 && at>=(now-86400)*1000;
    this.displayed=(Array.isArray(this.displayed)?this.displayed:[]).filter(e=>
      recent(e?.at) && typeof e.text==="string" && e.text.trim() && Array.from(e.text).length<=108)
      .slice(-4).map(({at,text})=>({at,text}));
    const {at,posted}=this.bedside??{};
    this.bedside=recent(at) && typeof posted==="boolean" ? {at,posted} : null;
    if (saved.pending) this.until=false;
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
      this.record({action:id,status,at,source:id==="read"?"hd0":"home",turn:key});
      if (id==="read") {
        if (!this.until) continue;
        if (turn?.receipt?.stage==="started")
          turn.receipt={id:turn.receipt.id,stage:"completed",reason:status};
        this.actionFinished(since,now);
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
    else this.settle();
    if (!this.working) this.arm(); // A World push has no enclosing operation to rearm it.
  }

  // The same checkpoint settles the job live, after a busy journal, or on
  // restart. Retrying this write never issues another World command.
  #settled;
  #unsettled;
  get unsettled() { return !!this.#unsettled; }
  settle(last=this.#unsettled) {
    if (!last?.key || last.key===this.#settled) return;
    if (this.journal.safe(this.journal.result,last)===null) this.#unsettled=last;
    else {
      this.#settled=last.key;
      this.#unsettled=null;
    }
  }

  persist(execution,j=this.journal) {
    const personal=Object.fromEntries(keys.map(k=>[k,this[k]]));
    this.lease.commit(this.view.state,this.checkpoint(),personal);
    if (execution) j.safe(j.executed,this,execution);
    this.settle(this.dwelling.last);
    if (this.#unsettled && this.turn) this.arm();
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

  interact(req,now) { return this.using(()=>this.#interact(req,now)); }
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

  #display=roomWatch(now=>this.#project(now),()=>this.clock(),actorFaults);
  watch(listener,monitor=true) {
    if (!this.live()) throw Error("disconnected");
    return this.#display.watch(this.clock(),listener,monitor);
  }

  #project(now) {
    const {habitat,home:house}=this.view.display, home={...house};
    const refreshAt=projectDevice(this,home,now);
    const thinking=this.turn?.kind==="ambient" && this.turn.scene?.valid();
    const rows=thinking ? this.turn.change.rows : this.#perception.pulse();
    if (rows.length) home.pulse={phase:thinking?"thinking":"batch",count:rows.reduce((n,x)=>n+x.count,0),
      objects:[...new Set(rows.map(x=>x.object))]};
    const {mode:status,fault}=this.health();
    return {status,auth:status==="deferred"&&fault==="auth",activity:this.activity,home,habitat,refreshAt,
      timing:{at:Math.trunc(now),since:this.since,next:Math.trunc(this.next),untilEnd:this.until,fault}};
  }

  emit(now) {
    const id=this.dwelling.current?.id??this.activity;
    super.emit(now,id,Object.hasOwn(hd0Labels,id)?hd0Labels[id]:activitySummary(id));
    this.#display.publish(now);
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
    return this.includeNotices(turn,q);
  }

  observation(turn,clock) {
    const {kind,start:now,scene:peer}=turn, timer=this.pause, j=this.journal;
    turn.answer=answer=>j.safe(j.context,answer);
    turn.finish=(end,status,fault)=>{
      // A withdrawn scene may still carry a live direct call.
      const withdrawn=!turn.submitted && status==="expired" && peer && !peer.valid();
      if (!withdrawn) {
        peer?.endCall();
        if (kind==="ambient" && !turn.submitted) turn.change.skip();
      }
      if (timer && (status==="budget" || status==="deferred")) {
        this.until=false;
        if (status==="deferred") this.outcome="deferred";
      }
      j.safe(j.finish,this,end,status,fault);
    };
    turn.serial=this.dwelling.rev;
    turn.revision=this.habitat.revision;
    const q=turn.q=this.question(now,turn);
    peer?.observed();
    j.safe(j.begin,this,now,timer?null:kind,q);
    if (!timer && j.key==null) throw Error("storage");
    if (timer && j.key && this.channel?.offers) q.targets=this.channel.offers(this,now);
    const {habitat,book,current,time,position,home,lines,items,desk,notice,atEndOfSpread,
      previous,heard,nearbyChanges,visitor,call,onMind}=q;
    const facts={time,current,home,habitat,book,position,atEndOfSpread,desk,notice,
      lines:lines?.slice(0,24).map(x=>x.slice(0,120)),items,heard,nearbyChanges,visitor,call};
    q.memories=this.observeMemory(turn,facts);
    const {review}=q;
    // A visitor can leave without revoking the actor's own work.
    const live=()=>this.live(turn) && (timer || turn.receipt || peer?.valid());
    const currentFrame=()=>turn.revision===this.habitat.revision && turn.serial===this.dwelling.rev;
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
    const speech=peer?.addressed ? {
      label:"在房间里说话（限一条）：",
      post:(messages,check)=>{
        check();
        // Changing seats can revoke a gesture without revoking speech. The page checks the offer.
        if (!this.live(turn)) return rejected("expired");
        if (turn.speech || messages.length!==1) return rejected("message");
        turn.speech=messages[0];
        return {stage:"queued"};
      },
    } : undefined;
    return {
      event:q.event,room,speech,addressed:peer?.addressed??false,
      valid:()=>!peer || peer.valid(),
      submitted:()=>this.#submitted(turn,clock()),
      association:turn.change && this.memory?.cue?.(turn.change),
      recipient:this.recipient(turn,()=>turn.revision===this.habitat.revision,text=>copiesPrivate(text,q)),
      facts:{...facts,previous,onMind:onMind && Object.values(onMind),memories:q.memories,
        review:review && {events:review.events.map(({id,...fact})=>fact),
          previous:review.previous && {feeling:review.previous.feeling,ago:review.previous.ago}}},
    };
  }

  #submitted({kind,change,scene},now) {
    scene?.submitted();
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
      this.actionStarted(at,reading);
    }
    if (execution.at!=null) this.record({action,status:execution.stage,at:execution.at,source:"hd0",turn:key});
    this.persist(execution);
    this.emit(at);
    return publicReceipt(turn.receipt);
  }

  finishTurn(turn,answer,clock) {
    const {pending,scene}=turn;
    if (pending?.via) this.until=false;
    if (this.pause || turn.receipt) this.memory?.remember?.(turn,clock(),answer);
    if (!scene || !this.live(turn)) return this.pause || turn.receipt ? "ok" : "expired";

    const gesture=pending?.gesture;
    const text=scene.addressed && publicLine(turn.q,turn.speech,answer.note);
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
        this.record({...receipt,source:"room"});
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
    this.arm();
  }

  attention(now) {
    const scene=this.room.capture(), scope={world:ActorRuntime.residence,actor:this.binding?.persona??"offline"};
    const change=this.#perception.sample(now,scope,this.memory?.links?.(now)??[],
      this.attended.filter(x=>x.until>now).map(x=>x.key));
    const {current}=this.dwelling;
    return {scene,event:scene?.invitation,busy:scene?.busy,slots:this.pulseSlots,
      change:change.rows.length ? change : undefined,occupied:!!current,blocked:current?.id==="sleep"};
  }

  get actionEnd() { return this.dwelling.current?.end; }
  get busyUntil() {
    const device=this.view.display.home.device;
    return deviceBusy(device) ? device.until/1000 : Infinity;
  }

  async sense(now) {
    this.journal.prune(now);
    await this.command({op:"sense"},now);
  }

  closeView() {
    this.room.close();
    this.#display.close();
  }
}
