// HD0 owns physical reachability and the mounted edition, not reading policy.
import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { installation, ROOT } from "../actor/identity.mjs";
import { digest, exact, read } from "../io.mjs";
import { Book, classic } from "./reading-library.mjs";
import { matchesHD0Target } from "../../src/worlds/hd0-actions.ts";

export const SEATS = Object.freeze(["sofaWindow","sofaInner","desk","bed"]);
export const PLACES = Object.freeze({sofaWindow:"沙发靠窗",sofaInner:"沙发内侧",desk:"书桌椅",bed:"床边",
  shelf:"书架和取书托",table:"茶几",night:"床头柜"});
export const CAPACITY = {table:11,night:1,tray:3,sofa:1};
export let CATALOG = [], CATALOG_KEY = 0, RETIRED_TITLES = [], STACK = [], HIGH = [];
const hasBin = name => Object.hasOwn(CAPACITY,name);
const inCatalog = (id,catalog) => Number.isInteger(id) && id >= 0 && id < catalog.length;
export const validId = id => inCatalog(id,CATALOG);
export const surface = at => at === "sofaWindow" || at === "sofaInner" ? "sofa" : at;

export class Printed extends Book {
  #paper;
  constructor({id,version,title,author="HD0",blurb,source="房间书架",paper}) {
    super(title,author,blurb,source,"ema://hd0/books/"+id+"/"+version,paper.flat().join("\n")+"\n");
    this.#paper = paper;
  }
  get paper() { return this.#paper; }
  get sheets() {
    let offset = 0;
    return this.paper.map((rows,index) => {
      const a = offset;
      const lines = rows.map(s => {
        const start = offset;
        offset += [...s].length+1;
        return {a:start,b:offset,s,inset:0};
      });
      return {a,b:offset,number:index+1,lines};
    });
  }
}

function fixtures() {
  return Array.from({length:11},(_,id) => ({id,version:id+1,title:"测试册"+id,blurb:"fixture",
    paper:Array.from({length:6},(_,p) =>
      Array.from({length:9},(_,n) => ("页"+p+"行"+n+"。").repeat(3)))}));
}

// Called by the owner at startup, never during module evaluation. An installed
// resident must not fall back to an unbound harness when a volume is missing.
function readLibrary({actor="offline",installed=false,directory=import.meta.dirname,
                      shelf=process.env.EMA_HD0_SHELF || join(directory,"../shelf")}={}) {
  const file = join(directory,"installed-library.json");
  let entries, book, key = 0, retired = [];
  if (!installed && actor === "offline" && !existsSync(file) && !existsSync(join(directory,"installed-resident"))) {
    entries = fixtures();
  } else {
    const doc = read(file);
    if (doc?.schema !== 1 || doc.actor !== actor || !Array.isArray(doc.entries) || doc.entries.length !== 1)
      throw Error("incompatible physical library");
    entries = doc.entries;
    const b = entries[0];
    book = classic(shelf);
    if (b?.id !== 0 || b.version !== 4110935817 ||
        ["title","author","source","url"].some(k => b[k] !== book[k]) ||
        b.blurb !== "庐隐 · 短篇小说 · 可阅文学" || b.digest !== digest(book.text) ||
        !Array.isArray(b.paper) || b.paper.length !== 51 ||
        digest(JSON.stringify(b.paper)) !== "8b6319f41cd8d724996e3aa8739d39af0bb1731ec86204ca47ee973f86378ac3" ||
        b.paper.flat().join("").replace(/\s/g,"") !== book.text.replace(/\s/g,""))
      throw Error("unverified physical edition");
    key = b.version;
    retired = read(join(directory,"volumes.json"),[]).map(row => row.title);
  }
  const catalog = Object.freeze(entries.map(b => {
    b.paper.forEach(Object.freeze);
    Object.freeze(b.paper);
    return Object.freeze(b);
  }));
  return {catalog,key,retired,book};
}

// The host already verified the grant and source. Only the original, bound
// state path may reopen its installed shelf. Never replace other scenes' books.
export function installedLibrary(home,saved,persona) {
  if (!saved?.habitat?.catalog) return;
  const service=basename(dirname(home));
  if (!/^ema-[a-z0-9-]+-life$/.test(service) || home!==join(ROOT,".local/share",service,"state")) return;
  if (realpathSync.native(home)!==home) throw Error("resident mismatch");
  // Pin current once for the marker, identity and both indexes.
  const directory=realpathSync.native(join(dirname(home),"current/life"));
  const {actor,installed,state}=installation(directory);
  if (!installed || join(ROOT,state)!==home || persona!==undefined && actor!==persona)
    throw Error("resident mismatch");
  const lib=readLibrary({actor,installed,directory,shelf:join(home,"shelf")});
  if (lib.key!==saved.habitat.catalog) throw Error("room catalog mismatch");
  if (!saved.link && saved.habitat.mounted==null && saved.edition!==lib.book.edition)
    throw Error("room edition mismatch");
  return lib;
}

// Single-scene fixture harness. Managed worlds always use their own catalog.
export function loadLibrary(options) {
  ({catalog:CATALOG,key:CATALOG_KEY,retired:RETIRED_TITLES}=readLibrary(options));
  STACK = [5,4,3].filter(validId);
  HIGH = [6,7].filter(validId);
  return CATALOG;
}

export function printed(i,catalog=CATALOG) {
  if (!inCatalog(i,catalog)) throw Error("unknown spine");
  return new Printed(catalog[i]);
}

const emptyBins = () => ({table:[],tray:[],night:[],sofa:[]});
export function initial() {
  const bins = emptyBins();
  bins.table = CATALOG.slice(8).map(b => b.id).reverse();
  return {v:1,at:"sofaWindow",hand:null,bins,layout:0,...(CATALOG_KEY ? {catalog:CATALOG_KEY}:{}),
    vase:false,revision:0,marks:{},mounted:null};
}

export function reconcile(snapshot, key=CATALOG_KEY) {
  const h = snapshot.habitat;
  if (!h || (h.catalog ?? 0) === key) return false;
  if (h.catalog || !key || h.hand !== null || snapshot.pending) throw Error("shelf change deferred");
  h.retiredMarks = h.marks;
  if (h.mounted !== null) {
    h.readerParked = true;
  }
  // Slot 0 has a new meaning. Preserve the old private evidence, not a claim
  // that the newly installed book is in hand, remembered, or already read.
  Object.assign(h,{catalog:key,bins:emptyBins(),marks:{},mounted:null,revision:h.revision+1,layout:(h.layout ?? 0)+1});
  return true;
}

export function upgrade(h) {
  if (!Object.hasOwn(h.bins,"sofa")) h.bins.sofa = [];
  if (!Object.hasOwn(h,"layout")) h.layout = 0;
}
export function validate(h,catalog=CATALOG) {
  if (!Number.isSafeInteger(h.layout) || h.layout<0) throw Error("unknown layout");
  if (h.v !== 1 || typeof h.at !== "string" || !Object.hasOwn(PLACES,h.at)) throw Error("unknown habitat");
  if (!exact(h.bins,Object.keys(CAPACITY))) throw Error("unknown surface");
  const seen = new Set();
  for (const [zone,limit] of Object.entries(CAPACITY)) {
    const pile = h.bins[zone];
    if (!Array.isArray(pile) || pile.length > limit) throw Error("surface full");
    for (const i of pile) {
      if (!inCatalog(i,catalog) || seen.has(i)) throw Error("invalid placement");
      seen.add(i);
    }
  }
  if (h.hand !== null && (!inCatalog(h.hand,catalog) || seen.has(h.hand) || h.hand !== h.mounted))
    throw Error("invalid loan");
}
export function where(h,i) {
  if (h.hand === i) return "hand";
  return Object.keys(h.bins).find(k => h.bins[k].includes(i)) ?? "shelf";
}
export function spine(h,b) {
  const {id,title,blurb:clue,version} = b;
  const zone = where(h,id);
  let blocked;
  if (hasBin(zone) && h.bins[zone].at(-1) !== id) blocked = "上面还有书";
  if (zone === "shelf") {
    if (HIGH.includes(id)) blocked = "高层，先降到取书托";
    if (STACK.includes(id)) {
      if (!h.vase) blocked = "先移开花瓶";
      else if (STACK.slice(STACK.indexOf(id)+1).some(j => where(h,j) === "shelf")) blocked = "先取上面那本";
    }
  }
  const m = h.marks[id]?.version === version ? h.marks[id] : null;
  return {id,title,clue,zone,atPage:m?.page ?? null,lastPageRead:!!m?.done,
    canTake:!blocked && h.hand === null && zone !== "hand",...(blocked ? {blocked}:{})};
}
export function nearby(h,catalog=CATALOG) {
  const zones = h.at === "shelf" ? ["shelf","tray"] : [surface(h.at)];
  return catalog.filter(b => zones.includes(where(h,b.id))).map(b => spine(h,b));
}
export function has_book(l) {
  return !l.r.book.empty && (l.habitat.hand !== null || !l.habitat.readerParked && !(l.r.book instanceof Printed));
}
export function summary(l) {
  const {habitat:h,r,catalog=CATALOG} = l;
  const readable = has_book(l) && !l.lost;
  return {at:h.at,places:PLACES,seats:SEATS,near:nearby(h,catalog),hand:h.hand,
    heldTitle:catalog[h.hand]?.title ?? null,currentSource:readable ? r.book.source : null,
    lastPageRead:readable && r.end && !r.can_next,hasNext:readable && r.can_next,revision:h.revision};
}
export function put_zone(h) {
  const zone = surface(h.at);
  if (zone !== "shelf") return zone;
  return HIGH.includes(h.hand) || h.hand >= 8 || STACK.includes(h.hand) ? "tray" : "shelf";
}
export function choices(l) {
  const {habitat:h,catalog=CATALOG} = l, actions = ["move"];
  if (h.hand !== null) {
    const zone = put_zone(h);
    if (zone === "shelf" || hasBin(zone) && h.bins[zone].length < CAPACITY[zone]) actions.push("put");
  } else {
    if (nearby(h,catalog).some(b => b.canTake)) actions.push("take");
    if (h.at === "shelf") {
      if (!h.vase && STACK.some(i => catalog[i] && where(h,i) === "shelf")) actions.push("moveVase");
      if (h.bins.tray.length < CAPACITY.tray && HIGH.some(i => catalog[i] && where(h,i) === "shelf")) actions.push("lower");
    }
    if (h.at === "desk" && !l.r.origin.empty && !has_book(l)) actions.push("reader");
  }
  return actions;
}

export function mark(l) {
  const {habitat:h,r,catalog=CATALOG} = l, i = h.hand;
  if (i === null || !(r.book instanceof Printed)) return;
  const last = h.marks[i], {version} = catalog[i];
  h.marks[i] = {version,page:r.cursor.number,at:r.cursor.a,clock:r.clock,end:r.end,
    done:!!(r.end && !r.can_next || last?.version === version && last.done)};
}
export function mount(l,i) {
  const {habitat:h,r,catalog=CATALOG} = l;
  r.mount(printed(i,catalog));
  const m = h.marks[i];
  if (m?.version === catalog[i].version && m.at === r.cursor.a) {
    r.end = !!m.end;
    r.clock = Math.min(m.clock ?? 0,r.duration);
  }
  delete l.lost;
  delete l.lostEdition;
}

export function validate_target(l,p) {
  const h = l.habitat, {action:a,to,index} = p;
  if (p.target !== undefined && !matchesHD0Target({habitat:{hand:h.hand,near:nearby(h,l.catalog)}},a,p.target,index,to))
    throw Error("wrong object");
  if (a === "move" && (!to || to === h.at)) throw Error("destination required");
  if (to != null && to !== "" && (typeof to !== "string" || !Object.hasOwn(PLACES,to) ||
      !["move","rest","read","next"].includes(a))) throw Error("not reachable");
  if ((a === "read" || a === "next") && !SEATS.includes(to || h.at)) throw Error("select a seat");
  if (a === "take" || a === "lower") {
    if (!Number.isInteger(index)) throw Error("spine id required");
    const b = nearby(h,l.catalog).find(b => b.id === index);
    if (!(a === "take" ? b?.canTake : b?.zone === "shelf" && HIGH.includes(index))) throw Error("not in reach");
  }
  if (Object.hasOwn(p,"revision") && (!Number.isSafeInteger(p.revision) || p.revision !== h.revision))
    throw Error("old observation");
}

// Sole writer, after action and target validation. The host owns the revision.
export function commit(l,p,now) {
  const {habitat:h,r,catalog=CATALOG} = l, dest = p.to || h.at, i = p.index;
  let event;
  switch(p.action) {
    case "rest":
      l.pose(now,"resting");
      event = "停一会儿";
      break;
    case "read":
    case "next":
      if (p.action === "next") {
        if (!r.turn(1)) throw Error("last page");
      } else if (r.end) {
        r.reflow();
        r.mark();
      }
      l.pose(now,"reading");
      event = "读《"+r.book.title+"》 · 第 "+r.cursor.number+" 页";
      break;
    case "move":
      l.pose(now,l.activity === "reading" && SEATS.includes(dest) && has_book(l) ? "reading":"resting");
      event = "到了"+PLACES[dest];
      break;
    case "take": {
      const zone = where(h,i);
      mount(l,i);
      if (hasBin(zone)) h.bins[zone].pop();
      delete h.readerParked;
      h.hand = h.mounted = i;
      l.pose(now,"resting");
      event = "拿起《"+catalog[i].title+"》";
      break;
    }
    case "put": {
      mark(l);
      const zone = put_zone(h);
      if (hasBin(zone)) h.bins[zone].push(h.hand);
      event = "把《"+catalog[h.hand].title+"》放在"+PLACES[h.at];
      h.hand = null;
      l.pose(now,"resting");
      break;
    }
    case "lower":
      h.bins.tray.push(i);
      event = "把《"+catalog[i].title+"》降到取书托";
      break;
    case "moveVase":
      h.vase = true;
      event = "把花瓶移到茶几";
      break;
    case "reader":
      r.mount(r.origin);
      h.mounted = null;
      delete h.readerParked;
      l.pose(now,"resting");
      event = "拿起阅读器";
      break;
    default: return false;
  }
  h.at = dest;
  l.event(now,event);
  return true;
}
function projected(l) {
  const {at,hand,layout,bins,vase,revision} = l.habitat;
  return {v:1,at,hand,layout,bins:structuredClone(bins),vase,revision,version:(l.catalog??CATALOG)[hand]?.version ?? null,
    page:hand === null ? null : l.r.cursor.number};
}
export { projected as public };

export function relocate(h,req,catalog=CATALOG) {
  if (!exact(req,["revision","layout","book","source","dest"])) throw Error("bad-request");
  for (const k of ["revision","layout"])
    if (!Number.isSafeInteger(req[k]) || req[k] !== h[k]) throw Error("stale");
  const {book:i,source:src,dest:dst} = req;
  if (!inCatalog(i,catalog) || typeof dst !== "string" || typeof src !== "string") throw Error("bad-request");
  if (h.hand === i || src === "hand" || src !== where(h,i) || src === dst) throw Error("moved");
  if (!hasBin(dst) && !(dst === "shelf" && i <= 2)) throw Error("surface");
  if (hasBin(dst) && h.bins[dst].length >= CAPACITY[dst]) throw Error("full");
  if (spine(h,catalog[i]).blocked && !(src === "shelf" && HIGH.includes(i) && dst === "tray"))
    throw Error("covered");
  const out = structuredClone(h);
  if (hasBin(src)) out.bins[src].pop();
  if (hasBin(dst)) out.bins[dst].push(i);
  out.layout++;
  validate(out,catalog);
  return out;
}
