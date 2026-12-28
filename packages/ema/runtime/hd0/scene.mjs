import { join } from "node:path";
import { Book, Room, chapter, habitat as h } from "./reading.mjs";
import { sharedTea } from "../../src/worlds/resident.ts";
import { reject } from "../io.mjs";
import * as d from "./dwelling.mjs";
import * as home from "./home.mjs";
import * as activity from "./activity.mjs";
import * as device from "./device.mjs";
import { physical } from "./checkpoint.mjs";

// The Hub is the only mutable owner of HD0. The host commits the returned
// checkpoint verbatim beside the actor in resume.json, never a second store.
export class Scene {
  constructor(directory, now, opts) {
    Object.assign(this, physical, {since:Math.floor(now),history:[]});
    this.r = new Room(join(directory,"reader"),opts);
    this.catalog = opts.library?.catalog ?? h.CATALOG;
    this.can_browse = typeof opts.bili==="function";
    const item=this.r.tab.links.find(x=>x.op==="bili");
    if (item) item.by="Penguin  /  只读";
    this.world=home.create(now);
    this.events=[];
    this.changes=[];
  }

  static async open(directory, now, saved, opts={fetch:null,book:new Book("","","","","","\n")}) {
    const scene = new Scene(directory,now,opts);
    if (saved) await scene.restore(saved,now,opts.library);
    d.finish(scene,now);
    return scene;
  }

  get habitat() { return this.world.parts.habitat; }
  set habitat(habitat) { this.world.parts.habitat=habitat; }
  get dwelling() { return this.world.parts.dwelling; }
  set dwelling(dwelling) { this.world.parts.dwelling=dwelling; }

  async restore(saved,now,library) {
    this.catalogChanged=h.reconcile(saved,library?.key);
    this.world.restore(saved);
    d.validate(this.dwelling,now,this.habitat.hand!=null);
    for (const k of [...Object.keys(physical),"since"]) if (Object.hasOwn(saved,k)) this[k]=saved[k];
    if (!Array.isArray(this.history) || !["resting","reading","browsing"].includes(this.activity)) throw Error("bad world checkpoint");
    const r=this.r;
    if (saved.tab) r.tab=saved.tab;
    if (!saved.habitat && this.activity==="browsing") this.habitat.at="desk";
    h.upgrade(this.habitat);
    h.validate(this.habitat,this.catalog);
    // A returned volume may not be mounted again until long after startup.
    for (const {id,version} of this.catalog) {
      const mark=this.habitat.marks[id];
      if (mark?.version===version) r.recovery.set(h.printed(id,this.catalog).edition,mark);
    }
    const point={at:saved.at,clock:saved.clock,end:saved.end};
    if (this.habitat.mounted!=null) {
      const b=h.printed(this.habitat.mounted,this.catalog);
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
      }
    } else if (saved.edition===r.book.edition && !Object.hasOwn(r.marks,r.book.edition)) {
      r.recovery.set(saved.edition,point);
      r.mount(r.book);
    }
    if (!this.lost && saved.edition===r.book.edition) r.restoreClock(point);
    r.shot=this.activity==="browsing"?2:0;
  }

  checkpoint() {
    const r=this.r;
    h.mark(this);
    const data=Object.fromEntries(Object.keys(physical).map(k=>[k,this[k]]));
    const tab=r.tab.links.length>250?{...r.tab,offset:0,links:r.tab.links.slice(r.tab.offset,r.tab.offset+80)}:r.tab;
    const world=this.world.fields();
    const point=this.lost?r.recovery.get(this.lostEdition):{at:r.cursor.a,clock:r.clock,end:r.end};
    return {...data,since:this.since,...world,tab,
      edition:this.lostEdition??r.book.edition,link:this.lost??r.marks[r.book.edition]?.link??null,...point};
  }

  event(now,what) { this.history=[...this.history,{at:Math.floor(now),what:activity.short(what)}].slice(-10); }
  pose(now,what) {
    this.activity=what;
    this.r.shot=what==="browsing"?2:0;
    this.since=Math.floor(now);
  }
  actions(now) { return device.busy(device.project(this,now*1000)) ? [] : activity.actions(this,now); }
  question(now) { return activity.question(this,now); }

  record(...event) { this.events.push(event); }

  // Only the current spread crosses IPC, never a library or a network handle.
  frame(now) {
    const r=this.r, book=r.book, homeView=d.project(this,now);
    const medium=device.project(this,now*1000);
    if (medium) homeView.device=medium;
    if (device.busy(medium)) homeView.available=[];
    return {
      media:device.devices(this,medium),phone:device.pocket(this),
      state:this.checkpoint(), catalogChanged:this.catalogChanged, lost:this.lost, question:this.question(now),
      reader:{book:{edition:book.edition,title:book.title,empty:book.empty},cursor:r.cursor,
        clock:r.clock,end:r.end,can_next:r.can_next,spread:r.spread,spanText:r.span()},
      display:{room:r.observe(),habitat:h.public(this),home:homeView,
        cursor:r.tick(),clock:r.clock,duration:r.duration,title:book.title,edition:book.edition},
      events:this.events.splice(0),changes:this.changes.splice(0),
    };
  }

  moveBook(req) {
    this.habitat=h.relocate(this.habitat,req,this.catalog);
    return this.habitat.layout;
  }

  seat(req,now) {
    if (this.dwelling.current || this.habitat.hand !== null) return reject("busy");
    if (req.revision !== this.habitat.revision) return reject("stale");
    if (req.seat !== this.habitat.at) {
      const plan = {action:"move",to:req.seat};
      h.validate_target(this,plan);
      h.commit(this,plan,now);
      h.mark(this);
    }
    if (req.kind==="tea") sharedTea(this.dwelling,now);
    this.habitat.revision++;
    return {ok:true};
  }

  advance(now,elapsed) { return activity.advanceWorld(this,now,elapsed); }

  async execute(input,now,clock=()=>now) {
    const {op,req,key}=input;
    // Room confirmations may predate a device opening at the same revision.
    // A visitor still owns their serving; the resident cannot move for them.
    if ((op==="seat" || op==="house" || op==="respond") && device.busy(device.project(this,now*1000,input.held)))
      return reject("busy");
    let result,action=req?.action;
    switch (op) {
      case "sense": return;
      case "moveBook": return this.moveBook(req);
      case "view": return home.observe(this,now,input.held);
      case "select": ({result,action}=home.act(this,req,now,key,input.held)); break;
      case "seat": return this.seat(req,now);
      case "serve": return d.serve(this,req,now);
      case "house": action=req.skill; result=d.studio(this,req,now,key); break;
      case "medium": return device.handle(this,req,now,input.revision);
      case "perform":
        if (req.revision!==this.habitat.revision || input.serial!==this.dwelling.rev) throw Error("stale");
        result=await activity.perform(this,req,now,key);
        break;
      case "respond":
        if (req.revision!==this.habitat.revision || input.serial!==this.dwelling.rev ||
            !d.responses(this,now,req.rows).includes(req.action)) return reject("stale");
        d.begin(this,req.action,now,undefined,{origin:"ambient",key});
        result={ok:true};
        break;
      default: throw Error("unknown HD0 operation");
    }
    if (result.ok===false || result.duplicate || action==="break_activity") return result;
    // Reading starts a spread, not a timed job. Only a real lease has a deadline.
    // A shelf lookup can finish well after the request entered the World.
    const job=this.dwelling.current, at=Math.trunc(clock());
    if (job?.id===action) result.execution={action,stage:"started",start:job.start,until:job.end};
    else if (result.stage==="failed") result.execution={action,stage:"failed",at};
    else result.execution={action,stage:"applied",at,revision:this.habitat.revision};
    return result;
  }
}
