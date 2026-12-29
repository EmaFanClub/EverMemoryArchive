// A bounded private retrospective. A source records an observed transition;
// only a later, settled turn may associate a feeling or release an old one.
import {habitat} from "../hd0/reading.mjs";
import {lingering} from "./reading-awareness.mjs";
import {ACTIONS,ROOM,PLACES,roomReceipt,witnessKey} from "./journal.mjs";
import {PAIR_ACTIONS,ROOM_TERMINALS} from "./continuity.mjs";
import {IDS} from "../hd0/dwelling.mjs";
import {TARGETS,effect} from "./association.mjs";
import {record as object,exact,reject} from "../io.mjs";

export {ROOM};
export const DAY=86400;
export const number=x=>Number.isSafeInteger(x)&&x>0;
const clip=(s,n)=>Array.from(s).slice(0,n).join("");

function valid(event,source){
  const {action,status}=event;
  if(source==="room")return !!roomReceipt(event);
  if(source==="home")return IDS.includes(action)&&["completed","cancelled"].includes(status);
  if(source!=="hd0")return false;
  if(action==="read"&&["page_end","last_line"].includes(status))return true;
  return ACTIONS.includes(action)&&!IDS.includes(action)&&["applied","failed"].includes(status);
}

export function clean(data,now,library){
  // Decode the saved state and age it for a review. Never round-trip surplus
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
        Object.assign(item,{action:r.action,status:r.status,source});
        if(source==="room"&&Object.hasOwn(r,"ticket"))item.ticket=r.ticket;
        if(!valid(item,source))continue;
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
  const event={action,status,at};
  return valid(event,source)&&append(l,event,source,turn);
}

function append(l,{action,status,at,ticket},source,turn){
  // The event clock orders facts. It is not a new clock for the actor:
  // an earlier World completion may arrive after a more recent Room event.
  const state=l.retrospect;
  const rows=state.events;
  // Repetition of a page flip or unchanged pose has no extra weight.
  if(source==="hd0"&&["read","next","rest"].includes(action)&&status==="applied"&&
      rows.at(-1)?.action===action)return true;
  if(!number(state.seq+1))return false;
  const item={id:++state.seq,at:Math.trunc(at),action,status,source,turn:number(turn)?turn:null};
  if(ticket)item.ticket=ticket;
  if(source==="hd0"){
    item.place=l.habitat.at;
    const hand=l.habitat.hand;
    if(["take","read","next"].includes(action)&&lingering.paper(hand,l.library))item.book=hand;
  }
  rows.push(item);
  rows.sort((a,b)=>a.at-b.at);
  if(rows.length>8)rows.shift();
  return true;
}

export function outcome(l,req,now){
  // A private, authenticated broker receipt. No actor or prose from the page.
  const fact=roomReceipt(req);
  const age=Math.trunc(now)-fact?.at;
  if(!fact||req.op!=="outcome"||!exact(req,["op",...Object.keys(fact)])||!(age>=0&&age<=120))return reject("invalid");
  const key=witnessKey(fact);
  // A replay may repair a busy journal, but must not repeat a reflection.
  if(l.journal?.safe(l.journal.witnessed,fact)===false||l.retrospect.events.some(e=>
      e.source==="room"&&witnessKey(e)===key))return reject("stale");
  if(!append(l,fact,"room"))return reject("invalid");
  if(Object.hasOwn(PAIR_ACTIONS,fact.action)&&ROOM_TERMINALS.includes(fact.status))l.episodesUntil=undefined;
  l.persist();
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

const wishKey=revision=>"w"+revision.toString(16);

export function remember(l,turn,at,{speech,note}={}) {
  const {q}=turn, {review}=q;
  const visible=[q.lines,q.items,q.onMind,review,q.previous];
  if (note && copies(note,[visible,speech || null])) note=undefined;
  const used=lingering.impress(l,turn.memory,note,at);
  if (turn.recalled) l.associations=turn.recalled;
  const text=review&&!used&&lingering.safe(note);
  const unique=text && (text===note||!copies(text,visible)) &&
    !copies(text,l.r.spanText??l.r.span()) && !l.retrospect.memories.some(m=>m.feeling===text);

  const state=l.retrospect=clean(l.retrospect,at,l.library);
  const memories=state.memories;
  const wishes=memories.filter(m=>m.turn&&m.wishRevision&&
    Object.hasOwn(q.onMind??{},wishKey(m.wishRevision))).map(m=>m.turn);
  if(!review&&!wishes.length)return;

  const ids=new Set(review?.events.map(e=>e.id));
  const selected=state.events.filter(e=>ids.has(e.id));
  const confirmed=new Set(selected.map(e=>e.id));
  if(confirmed.size){
    // Declining a review is not a retry. Unselected material ages out too.
    const cutoff=Math.max(...confirmed);
    state.events=state.events.filter(e=>e.id>cutoff);
  }
  const prior=memories.find(m=>m.id===review?.previous?.id);
  if(prior){
    if(prior.offered)prior.returned=true;
    prior.offered=true;
  }
  // All offered events must still be present. Only a single completed
  // experience can supply an anchor; never infer one from the words.
  const accepted=!!unique&&number(state.seq+1)&&ids.size>0&&confirmed.size===ids.size;
  if(accepted){
    const cue=selected.find(e=>e.id===review.events[0].id).action;
    const m={id:++state.seq,at:Math.trunc(at),turn:l.journal.key,feeling:text,offered:false,cue};
    const anchor=ids.size===1&&selected[0].status==="completed"&&effect(cue);
    if(anchor)m.anchor=anchor;
    memories.push(m);
    if(memories.length>3)memories.shift();
  }
  // Only evidence metadata may cross to the journal, never the feeling.
  l.journal.safe(l.journal.reviewed,{
    events:selected.map(({source,action,status,at,turn})=>({source,action,status,at,turn,used:accepted})),
    feeling:accepted,wish:false,prior:prior?.turn??null,effect:prior?"offered":null,wishes
  });
}
