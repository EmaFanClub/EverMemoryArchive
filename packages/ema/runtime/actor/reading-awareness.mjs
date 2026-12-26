// Compare only the place in view; a missing book never discloses its new
// location or who moved it. Observing is read-only until the owner commits.
import { exact, record } from "../io.mjs";
import { CATALOG, PLACES, nearby, surface, validId } from "../hd0/reading-habitat.mjs";
import { lingeringCommand, lingeringText } from "../../src/cognition/lingering.ts";

const AREAS = {night:["night"],sofa:["sofa"],table:["table"],shelf:["shelf","tray"]};
const sorted = ids => [...new Set(ids)].sort((a,b) => a-b);
function clean(input) {
  const out = {};
  if (!record(input)) return out;
  for (const [area,zones] of Object.entries(AREAS)) {
    const view = input[area];
    if (!exact(view,zones)) continue;
    const rows = Object.values(view);
    if (!rows.every(row => Array.isArray(row) && row.length <= CATALOG.length)) continue;
    const ids = rows.flat();
    if (ids.every(validId) && ids.length === new Set(ids).size) out[area] = structuredClone(view);
  }
  if (Array.isArray(input.recognized ?? [])) out.recognized = sorted((input.recognized ?? []).filter(validId));
  return out;
}
function snapshot(h) {
  const area = surface(h.at);
  if (!Object.hasOwn(AREAS,area)) return null;
  const seen = nearby(h);
  const groups = {};
  for (const zone of AREAS[area]) {
    const ids = seen.filter(b => b.zone === zone).map(b => b.id);
    groups[zone] = zone === "shelf" ? sorted(ids) : h.bins[zone].filter(i => ids.includes(i));
  }
  return [area,groups];
}
function contents(view) {
  return new Map(Object.entries(view).flatMap(([zone,row]) => row.map(i => [i,zone])));
}
function compare(known,shot) {
  if (!shot) return [];
  const [site,current] = shot, previous = known[site];
  const before = contents(previous ?? {}), here = contents(current);
  const elsewhere = new Set(known.recognized);
  const changes = [];
  for (const [id,zone] of before)
    if (!here.has(id)) changes.push({kind:"missing",id,title:CATALOG[id].title,zone});
  for (const [id,zone] of here) {
    if (!before.has(id)) {
      if (previous || elsewhere.has(id)) changes.push({kind:elsewhere.has(id) ? "familiar":"added",id,zone});
    } else if (before.get(id) !== zone) changes.push({kind:"shifted",id,zone});
  }
  if (previous) for (const [zone,items] of Object.entries(current)) {
    const was = previous[zone];
    const common = items.filter(i => was.includes(i));
    if (was.filter(i => items.includes(i)).some((id,n) => id !== common[n]))
      changes.push({kind:"reordered",zone});
  }
  return changes;
}
function remember(known,shot) {
  if (!shot) return;
  const [site,view] = shot;
  known.recognized = sorted([...(known.recognized ?? []),...contents(view).keys()]);
  known[site] = view;
}
export const perception = {AREAS,clean,snapshot,contents,compare,remember};

// Only small reader facts cross into the shared rules. The passage is supplied
// solely to check whether a proposed wish copied text that was actually visible.
const rules = lingeringCommand({op:"catalog"});
function ask(op,data) {
  const world = {places:PLACES,catalog:CATALOG.map(({title,version}) => ({title,version}))};
  return lingeringCommand({op,world,...data});
}
function scene(l) {
  const h = l.habitat;
  const close = nearby(h).map(b => b.id);
  if (h.hand !== null) close.push(h.hand);
  return {at:h.at,activity:l.activity,close,held:h.hand,edition:l.view.question.book ? l.r.book.edition : null};
}
function before(l,p,now,offered=null) {
  const s = scene(l), r = l.r;
  const facts = {memory:l.lingering,scene:s,now:Math.trunc(now),wish:p.wish};
  if (s.activity === "reading" && s.edition) {
    const {number:page,row,a:offset} = r.cursor;
    facts.reader = {page,row,offset,clock:r.clock,end:r.end,canNext:r.can_next};
  }
  const text = p.wish?.text;
  if (s.edition && (s.held === null || s.activity === "reading") && typeof text === "string") {
    const n = [...text.trim()].length;
    if (n >= 10 && n <= 42) facts.span = r.spanText??r.span();
  }
  if (offered != null) {
    const keys = offered instanceof Map ? offered.keys() : offered[Symbol.iterator] ? offered : Object.keys(offered);
    facts.shown = Object.fromEntries(Array.from(keys,k => [k,null]));
  }
  return ask("before",facts);
}
function commit(l,observation,now) {
  l.lingering = ask("commit",{observation,scene:scene(l),now:Math.trunc(now),revision:l.habitat.revision});
}
export const lingering = {
  WISH_SPAN:rules.wish, TRACE_SPAN:rules.pause, TARGETS:new Set(rules.targets),
  safe:lingeringText, paper:book => ask("paper",{book}),
  live:(memory,now) => ask("live",{memory,now:Math.trunc(now)}),
  present:(entry,now) => ask("present",{entry,now:Math.trunc(now)}),
  question:(l,now) => ask("question",{memory:l.lingering,scene:scene(l),now:Math.trunc(now)}),
  scene,before,commit,
};

// Names and personal notes belong to the actor, not the physical library.
export function retireShelf(snapshot) {
  snapshot.memo = null;
  snapshot.sight = {};
  for (const row of Object.values(snapshot.lingering ?? {}))
    if (row?.kind === "wish" && Object.hasOwn(row,"book")) {
      delete row.book;
      delete row.version;
    }
  for (const event of snapshot.retrospect?.events ?? [])
    if (Object.hasOwn(event,"book")) {
      event.retiredBook = event.book;
      delete event.book;
    }
}

export function readingNote(l,{action,note:text,line},at) {
  if (action!=="read" || !Number.isInteger(line) || line<0 || !l.view.question.lines[line] ||
      typeof text!=="string" || /[<>]|https?:|www\./iu.test(text)) return;
  const chars=[...text];
  if (chars.length<2 || chars.length>52) return;
  const span=l.r.spanText??l.r.span();
  for (let i=0;i<=chars.length-12;i++) if (span.includes(chars.slice(i,i+12).join(""))) return;
  for (const {number,lines} of l.view.display.room.leaves) {
    if (line<lines.length) {
      const {a,b}=lines[line];
      return {text:text.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu," ").trim(),n:number,row:line,at,a,b};
    }
    line-=lines.length;
  }
}
