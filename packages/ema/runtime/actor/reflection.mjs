// A bounded private retrospective. A source records an observed transition;
// only a later, settled turn may associate a feeling or release an old one.
import {planDetail} from "../../src/action-plan.ts";
import {habitat} from "../hd0/reading.mjs";
import {lingering,impression,readingNote} from "./reading-awareness.mjs";
import {ACTIONS,ROOM,PLACES} from "./journal.mjs";
import {IDS} from "../hd0/dwelling.mjs";
import {TARGETS,effect} from "./association.mjs";
import {record as object,exact,reject} from "../io.mjs";

export {ROOM};
export const DAY=86400;
export const STAGES=["completed","cancelled","rejected","failed","unconfirmed"];
export const number=x=>Number.isSafeInteger(x)&&x>0;
const clip=(s,n)=>Array.from(s).slice(0,n).join("");

export function valid(action,status,source){
  if(source==="room")return ROOM.includes(action)&&STAGES.includes(status);
  if(source==="home")return IDS.includes(action)&&["completed","cancelled"].includes(status);
  if(source!=="hd0")return false;
  if(action==="read"&&["page_end","last_line"].includes(status))return true;
  return ACTIONS.includes(action)&&!IDS.includes(action)&&status==="applied";
}

export function clean(data,now,library){
  // Rebuild on restore/upgrade as well as on write. Never round-trip surplus
  // fields from old memory, room receipts or adapter responses.
  const out={seq:number(data?.seq)?data.seq:0,events:[],memories:[]};
  for(const [key,limit,ttl] of [["events",8,DAY],["memories",3,3*DAY]]){
    if(!Array.isArray(data?.[key]))continue;
    for(const r of data[key].slice(-limit)){
      if(!object(r)||!number(r.id)||!number(r.at))continue;
      const age=Math.trunc(now)-r.at;
      if(!(age>=0&&age<ttl))continue;
      const item={id:r.id,at:r.at,turn:number(r.turn)?r.turn:null};
      if(key==="events"){
        const source=r.source==="life"?"hd0":r.source;
        if(!valid(r.action,r.status,source))continue;
        Object.assign(item,{action:r.action,status:r.status,source});
        if(source==="hd0"){
          if(PLACES.includes(r.place))item.place=r.place;
          if(lingering.paper(r.book,library))item.book=r.book;
          else if(Number.isSafeInteger(r.retiredBook)&&r.retiredBook>=0&&
                  r.retiredBook<(library?.retired??habitat.RETIRED_TITLES).length)item.retiredBook=r.retiredBook;
        }
      }else{
        const feeling=lingering.safe(r.feeling);
        if(!feeling)continue;
        Object.assign(item,{feeling,offered:r.offered===true,returned:r.returned===true});
        if(ACTIONS.includes(r.cue)||ROOM.includes(r.cue))item.cue=r.cue;
        if(TARGETS.includes(r.anchor))item.anchor=r.anchor;
        if(number(r.wishRevision))item.wishRevision=r.wishRevision;
      }
      out.seq=Math.max(out.seq,item.id);
      out[key].push(item);
    }
  }
  return out;
}

export function record(l,action,status,at,source,turn=null){
  if(!valid(action,status,source))return false;
  const state=l.retrospect=clean(l.retrospect,at,l.library);
  const rows=state.events;
  // Repetition of a page flip or unchanged pose has no extra weight.
  if(source==="hd0"&&["read","next","rest"].includes(action)&&status==="applied"&&
      rows.at(-1)?.action===action)return true;
  if(!number(state.seq+1))return false;
  const item={id:++state.seq,at:Math.trunc(at),action,status,source,turn:number(turn)?turn:null};
  if(source==="hd0"){
    item.place=l.habitat.at;
    const hand=l.habitat.hand;
    if(["take","read","next"].includes(action)&&lingering.paper(hand,l.library))item.book=hand;
  }
  rows.push(item);
  if(rows.length>8)rows.shift();
  return true;
}

export function outcome(l,req,now){
  // A private, authenticated broker receipt. No actor or prose from the page.
  const detail=planDetail(req?.status,req?.detail);
  if(!exact(req,["op","action","status","at",...(detail?["detail"]:[])])||req.op!=="outcome"||!number(req.at)||
      !(Math.trunc(now)>=req.at&&Math.trunc(now)-req.at<=120)||
      !valid(req.action,req.status,"room"))return reject("invalid");
  if(l.pause)return reject("busy");
  if(l.retrospect.events.some(e=>e.source==="room"&&e.action===req.action&&
      e.status===req.status&&e.at===req.at))return reject("stale");
  // Age from receipt time, not the event's older clock: newer facts survive.
  if(!record(l,req.action,req.status,now,"room"))return reject("invalid");
  l.retrospect.events.at(-1).at=req.at;
  l.retrospect.events.sort((a,b)=>a.at-b.at);
  l.persist();
  l.journal?.safe(l.journal.witnessed,req);
  return {ok:true};
}

function sample(rows,now,library){
  const salient=rows.filter(e=>!["applied","page_end"].includes(e.status));
  const pause=rows.length&&(now-rows[0].at>=1200||["put","lower"].includes(rows.at(-1).action));
  if(!salient.length&&!pause&&(rows.length<2||rows.every(e=>["next","read"].includes(e.action))))return [];
  // Keep a compact sample, including room outcomes across a run of page turns.
  const keep=new Set(salient.slice(-2).map(e=>e.id));
  const catalog=library?.catalog??habitat.CATALOG, retired=library?.retired??habitat.RETIRED_TITLES;
  for(let i=rows.length-1;i>=0&&keep.size<4;i--)keep.add(rows[i].id);
  return rows.filter(e=>keep.has(e.id)).map(e=>{
    const event={id:e.id,action:e.action,status:e.status,ago:now-e.at};
    if(e.place)event.place=e.place;
    if(e.book!=null)Object.assign(event,{book:e.book,title:clip(catalog[e.book].title,32)});
    if(e.retiredBook!=null)Object.assign(event,{title:clip(retired[e.retiredBook],32),retired:true});
    return event;
  });
}

export function offer(l,q,now){
  now=Math.trunc(now);
  const state=clean(l.retrospect,now,l.library);
  const events=sample(state.events,now,l.library);
  let previous=state.memories.findLast(m=>!m.offered);
  // One later association on a new encounter, not a periodic replay.
  if(!previous&&events.length){
    const cues=new Set(events.map(e=>e.action));
    previous=state.memories.findLast(m=>!m.returned&&now-m.at>=1800&&cues.has(m.cue));
  }
  if(!events.length&&!previous)return;
  q.review={events};
  if(previous){
    const {id,at,feeling}=previous;
    q.review.previous={id,at,feeling,ago:now-at};
  }
}

export function copiesPrivate(text,q,note) {
  return copies(text,[q.onMind,q.lines,q.items,q.book,q.previous,q.memories,q.review,q.events,note]);
}

export function copies(text,value){
  if(typeof text!=="string")return false;
  // Match Unicode code points, not UTF-16 halves of supplementary characters.
  const chars=Array.from(text);
  const excerpts=[];
  for(let i=0;i+8<=chars.length;i++)excerpts.push(chars.slice(i,i+8).join(""));
  const values=[value],seen=new WeakSet();
  while(values.length){
    const v=values.pop();
    if(v&&typeof v==="object"){
      if(seen.has(v))continue;
      seen.add(v);
      for(const child of Object.values(v))values.push(child);
    }else if(typeof v==="string"&&(v.includes(text)||(Array.from(v).length>=4&&text.includes(v))||
        excerpts.some(part=>v.includes(part))))return true;
  }
  return false;
}

// An optional first-person impression belongs to the experience actually
// in view. Never ask for source ids, ratings or edits, or infer a target
// from words. Ambiguous multi-event recollections stay unanchored.
export function accept(l,q,os,turn) {
  const packet=q.review;
  if (!packet) return;
  const ids=new Set(packet.events.map(e=>e.id));
  const text=lingering.safe(os);
  const unique=text && !copies(text,[q.lines,q.items,q.onMind,q.previous,packet]) &&
    !copies(text,l.r.spanText??l.r.span()) && !l.retrospect.memories.some(m=>m.feeling===text);
  return {ids,used:unique?[...ids]:[],text:unique?text:null,previous:packet.previous?.id,turn};
}

const wishKey=revision=>"w"+revision.toString(16);

export function commit(l,proposal,now,q){
  // Only evidence metadata may cross to the journal, never the feeling.
  const state=l.retrospect=clean(l.retrospect,now,l.library);
  const memories=state.memories;
  const wishes=memories.filter(m=>m.turn&&m.wishRevision&&
    Object.hasOwn(q.onMind??{},wishKey(m.wishRevision))).map(m=>m.turn);
  if(!proposal&&!wishes.length)return null;
  const info={events:[],feeling:false,wish:false,prior:null,effect:null,wishes};
  if(!proposal)return info;

  const p=proposal, selected=state.events.filter(e=>p.ids.has(e.id));
  if(selected.length){
    // Declining a review is not a retry. Unselected material ages out too.
    const cutoff=Math.max(...selected.map(e=>e.id));
    state.events=state.events.filter(e=>e.id>cutoff);
  }
  for(const m of [...memories]){
    if(m.id!==p.previous)continue;
    if(m.offered)m.returned=true;
    m.offered=true;
    info.prior=m.turn;
    info.effect="offered";
  }
  const accepted=!!p.text&&number(state.seq+1)&&p.used.length>0&&
    p.used.every(id=>selected.some(e=>e.id===id));
  info.events=selected.map(({source,action,status,at,turn,id})=>({
    source,action,status,at,turn,used:accepted&&p.used.includes(id)
  }));
  if(accepted){
    const cue=selected.find(e=>e.id===p.used[0]).action;
    const m={id:++state.seq,at:Math.trunc(now),turn:p.turn,feeling:p.text,offered:false,cue};
    if (p.used.length===1) for(const e of selected){
      if(!p.used.includes(e.id)||e.status!=="completed")continue;
      const anchor=effect(e.action);
      if(anchor){m.anchor=anchor;break;}
    }
    info.feeling=true;
    memories.push(m);
    if(memories.length>3)memories.shift();
  }
  return info;
}

// Only a World operation needs the pre-action page and position. A quiet
// observation can recall an earlier event without selecting a new action.
export function capture(l,q,now,step) {
  const before=lingering.capture(l,now,q.onMind);
  const source=step.action==="read" && {view:l.view,r:{cursor:{...l.r.cursor},spanText:l.r.spanText??l.r.span()}};
  return (note,at)=>{
    const thoughts=before(impression(step,note));
    const memo=source && readingNote(source,note,now);
    if (memo) l.memo=memo;
    lingering.commit(l,thoughts,at);
    return thoughts.concern;
  };
}

export function remember(l,turn,at,{speech,note}={}) {
  const {q}=turn;
  if (note && copies(note,[q.lines,q.items,q.onMind,q.review,q.previous,speech || null])) note=undefined;
  const used=turn.remember?.(note,at);
  if (turn.recalled) l.associations=turn.recalled;
  const info=commit(l,accept(l,q,used?undefined:note,l.journal.key),at,q);
  if (info) l.journal.safe(l.journal.reviewed,info);
}
