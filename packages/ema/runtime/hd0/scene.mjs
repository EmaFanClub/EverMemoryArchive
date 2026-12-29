import { lstatSync } from "node:fs";
import { join } from "node:path";
import { Book, Room, chapter, isChapter, habitat as h } from "./reading.mjs";
import { sharedTea } from "../../src/worlds/resident.ts";
import { key, read, record, reject } from "../io.mjs";
import * as d from "./dwelling.mjs";
import * as home from "./home.mjs";
import * as activity from "./activity.mjs";
import * as device from "./device.mjs";
import { physical } from "./checkpoint.mjs";

// Old readers could advance a line after the last World checkpoint. Import
// those exact editions once, leaving the original file untouched.
function legacyBookmarks(scene) {
  const dir=join(scene.directory,"reader");
  const stat=lstatSync(dir,{throwIfNoEntry:false});
  if (!stat) return {};
  if (!stat.isDirectory()) throw Error("invalid reader directory");
  const old=read(join(dir,"marks.json"));
  if (!record(old)) throw Error("invalid bookmarks");
  const bookmarks={};
  for (const [edition,m] of Object.entries(old).sort(([,a],[,b])=>a.ts-b.ts)) {
    if (!key(edition) || !Number.isSafeInteger(m.at) || m.at<0) throw Error("invalid bookmark");
    if (edition===scene.r.origin.edition) bookmarks[edition]={at:m.at};
    else if (m.link?.op==="chapter" && isChapter(m.link.url)) {
      const {op,url,work,by,label}=m.link;
      bookmarks[edition]={at:m.at,n:m.n,link:{op,url,work,by,label}};
    }
  }
  const {marks}=scene.habitat;
  for (const {id,version} of scene.catalog) {
    const volume=h.printed(id,scene.catalog), m=old[volume.edition];
    if (!m) continue;
    const last=marks[id]?.version===version ? marks[id] : null;
    if (last?.at===m.at) continue;
    const page=volume.sheets.find(p=>p.lines.some(line=>line.a===m.at));
    if (page) marks[id]={version,page:page.number,at:m.at,clock:0,end:false,done:!!last?.done};
  }
  return bookmarks;
}

// The Hub is the only mutable owner of HD0. The host commits the returned
// checkpoint alongside the actor, never a second reader store.
export class Scene {
  constructor(directory, now, opts) {
    Object.assign(this, physical, {since:Math.floor(now),history:[]});
    this.directory=directory;
    this.r = new Room(opts);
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
    r.bookmarks=Object.hasOwn(saved,"bookmarks") ? saved.bookmarks : legacyBookmarks(this);
    if (!record(r.bookmarks)) throw Error("invalid bookmarks");
    const point={at:saved.at,clock:saved.clock,end:saved.end};
    // An unavailable chapter may still have a more recent, as-yet unverified
    // legacy line. Match it against the original text once it is readable.
    const resume=r.bookmarks[saved.edition] ?? point;
    if (this.habitat.mounted!=null) {
      h.mount(this,this.habitat.mounted,point);
      if (r.book.edition!==saved.edition) throw Error("room edition mismatch");
    } else if (saved.link) {
      try {
        const b=await chapter(saved.link,r.fetch);
        if (b.edition!==saved.edition) throw Error("changed edition");
        r.mount(b,saved.link,resume);
      } catch {
        this.lost=saved.link;
        this.lostEdition={edition:saved.edition,...point};
        this.activity="resting";
        this.notice="上次的章节暂时打不开，保留原书签";
      }
    } else r.mount(r.origin,null,saved.edition===r.origin.edition ? resume : undefined);
    if (!this.lost && saved.edition===r.book.edition) {
      if (resume!==point && resume.at!==r.cursor.a) throw Error("invalid bookmark");
      r.restoreClock(point);
    }
    r.shot=this.activity==="browsing"?2:0;
  }

  checkpoint() {
    const r=this.r;
    h.mark(this);
    r.remember();
    const data=Object.fromEntries(Object.keys(physical).map(k=>[k,this[k]]));
    const tab=r.tab.links.length>250?{...r.tab,offset:0,links:r.tab.links.slice(r.tab.offset,r.tab.offset+80)}:r.tab;
    const world=this.world.fields();
    const point=this.lostEdition ?? {edition:r.book.edition,at:r.cursor.a,clock:r.clock,end:r.end};
    return {...data,since:this.since,...world,tab,bookmarks:r.bookmarks,
      link:this.lost??r.bookmark?.link??null,...point};
  }

  event(now,what) { this.history=[...this.history,{at:Math.floor(now),what:activity.short(what)}].slice(-10); }
  pose(now,what) {
    this.activity=what;
    this.r.shot=what==="browsing"?2:0;
    this.since=Math.floor(now);
  }
  actions(now,homeView) {
    const medium=homeView ? homeView.device : device.project(this,now*1000);
    return device.busy(medium) ? [] : activity.actions(this,now,homeView?.available);
  }
  question(now,homeView) { return activity.question(this,now,this.actions(now,homeView)); }

  // Only the current spread crosses IPC, never a library or a network handle.
  frame(now) {
    const r=this.r, book=r.book, homeView=d.project(this,now);
    const medium=device.project(this,now*1000);
    if (medium) homeView.device=medium;
    if (device.busy(medium)) homeView.available=[];
    return {
      media:device.devices(this,medium),phone:device.pocket(this),
      state:this.checkpoint(), catalogChanged:this.catalogChanged, lost:this.lost, question:this.question(now,homeView),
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
    switch (op) {
      case "sense": return;
      case "moveBook": return this.moveBook(req);
      case "view": return home.observe(this,now,input.held);
      case "select": return home.act(this,input,now,clock);
      case "seat": return this.seat(req,now);
      case "serve": return d.serve(this,req,now);
      case "house": return d.studio(this,req,now,key);
      case "medium": return device.handle(this,req,now,input.revision);
      case "perform":
        if (d.stale(this,req.revision,input.serial)) throw Error("stale");
        return activity.perform(this,req,now,key,clock);
      case "respond":
        if (d.stale(this,req.revision,input.serial) ||
            !d.responses(this,now,req.rows).includes(req.action)) return reject("stale");
        return {ok:true,execution:d.begin(this,req.action,now,undefined,{origin:"ambient",key})};
      default: throw Error("unknown HD0 operation");
    }
  }
}
