// Compare only the place in view; a missing book never discloses its new
// location or who moved it. Observing is read-only until the owner commits.
import { hd0SkillObject } from "../../src/worlds/hd0-actions.ts";
import { exact, record } from "../io.mjs";
import { CATALOG, PLACES, nearby, surface } from "../hd0/reading-habitat.mjs";
import { concerns, lingeringText } from "../../src/cognition/lingering.ts";

const AREAS = {night:["night"],sofa:["sofa"],table:["table"],shelf:["shelf","tray"]};
const world = library => ({places:PLACES,catalog:library?.catalog ?? CATALOG});
const sorted = ids => [...new Set(ids)].sort((a,b) => a-b);
function clean(input,library) {
  const out = {};
  if (!record(input)) return out;
  const w=world(library), validId=id=>concerns.paper(id,w);
  for (const [area,zones] of Object.entries(AREAS)) {
    const view = input[area];
    if (!exact(view,zones)) continue;
    const rows = Object.values(view);
    if (!rows.every(row => Array.isArray(row) && row.length <= w.catalog.length)) continue;
    const ids = rows.flat();
    if (ids.every(validId) && ids.length === new Set(ids).size) out[area] = structuredClone(view);
  }
  if (Array.isArray(input.recognized ?? [])) out.recognized = sorted((input.recognized ?? []).filter(validId));
  return out;
}
function snapshot(h,library,seen) {
  const area = surface(h.at);
  if (!Object.hasOwn(AREAS,area)) return null;
  seen ??= nearby(h,library?.catalog);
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
function compare(known,shot,library) {
  if (!shot) return [];
  const [site,current] = shot, previous = known[site];
  const before = contents(previous ?? {}), here = contents(current);
  const catalog = library?.catalog ?? CATALOG;
  const elsewhere = new Set(known.recognized);
  const changes = [];
  for (const [id,zone] of before)
    if (!here.has(id)) changes.push({kind:"missing",id,title:catalog[id].title,zone});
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
const visible=l=>snapshot(l.habitat,l.library,l.view.question.habitat?.near);
export const perception = {clean,snapshot,visible,compare,remember};

// Only small reader facts cross into the shared rules. The passage is supplied
// solely to check whether a proposed wish copied text that was actually visible.
function scene(l) {
  const h = l.habitat;
  const local = l.view.question.habitat;
  const books = local?.at===h.at ? local.near : nearby(h,l.library?.catalog);
  const close = books.map(b => b.id);
  if (h.hand !== null) close.push(h.hand);
  return {at:h.at,activity:l.activity,close,held:h.hand,edition:l.view.question.book ? l.r.book.edition : null};
}
function impression({action,index},text) {
  if (!text) return;
  const target=hd0SkillObject(action)?.id;
  if (concerns.targets.has(target)) return {text,target};
  if (action==="take") return {text,book:index};
}
function before(l,note,now,shown) {
  const s=scene(l),r=l.r;
  const reader=s.activity==="reading" && s.edition ?
    {page:r.cursor.number,row:r.cursor.row,offset:r.cursor.a,clock:r.clock,end:r.end,canNext:r.can_next} : undefined;
  const span=note && s.edition ? r.spanText??r.span() : undefined;
  return concerns.before(l.lingering,s,Math.trunc(now),world(l.library),note,shown,reader,span);
}
function commit(l,observation,now) {
  l.lingering = concerns.commit(observation,scene(l),Math.trunc(now),world(l.library),l.habitat.revision);
}
// The pause belongs to the physical transition. Only a later impression
// needs the original, visible page or the object she chose.
function capture(l,shown,now,step) {
  const state=before(l,undefined,now,shown);
  const shot=visible(l);
  const span=state.scene.edition ? l.r.spanText??l.r.span() : undefined;
  const line=step.action==="read" && l.view.question.lines[l.r.cursor.row] && l.r.cursor;
  return at=>{
    commit(l,state,at);
    remember(l.sight,shot);
    if (["take","put","lower","moveVase"].includes(step.action)) remember(l.sight,visible(l));
    return {scene:state.scene,span,line,step,now,revision:l.habitat.revision};
  };
}
function impress(l,item,note,at) {
  if (!item || !note) return;
  const {scene,span,line,step,now,revision}=item;
  const memo=line && readingNote(line,note,now,span);
  if (memo) l.memo=memo;
  const wish=impression(step,note);
  if (!wish) return;
  const memory=concerns.wish(l.lingering,wish,scene,Math.trunc(at),world(l.library),revision,span);
  if (memory) l.lingering=memory;
  return !!memory;
}
const live=(memory,now,library)=>concerns.live(memory,Math.trunc(now),world(library));
export const lingering = {
  WISH_SPAN:concerns.spans.wish, TRACE_SPAN:concerns.spans.pause, TARGETS:concerns.targets,
  safe:lingeringText, paper:(book,library) => concerns.paper(book,world(library)), live,
  present:(entry,now,library) => concerns.present(entry,Math.trunc(now),world(library)),
  question:(l,now) => concerns.recall(live(l.lingering,now,l.library),scene(l),Math.trunc(now),world(l.library)),
  scene,before,commit,capture,impress,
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

function readingNote({number:n,row,a,b},text,at,span) {
  if (!span || typeof text!=="string" || /[<>]|https?:|www\./iu.test(text)) return;
  const chars=[...text];
  if (chars.length<2 || chars.length>52) return;
  for (let i=0;i<=chars.length-12;i++) if (span.includes(chars.slice(i,i+12).join(""))) return;
  return {text:text.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu," ").trim(),n,row,at,a,b};
}
