import { observedLeaf, tickObserved, placePath } from "./book-contact.mjs";
import {initPlaces,sockets,advanceResident} from "./places.mjs";
import {actors} from "./activity-model.mjs";
import {library} from "./library.mjs";
import {props} from "./objects.mjs";
import {home} from "./home.mjs";
import {lounge} from "./sofa.mjs";
import {tickCurtains} from "./indoor.mjs";
import {walks} from "./goals.mjs";
import {editions} from "./editions.mjs";
import {readHabitat} from "./resident-state.mjs";

const destinations={
  shelf:["BookRow",1,-Math.PI/2], table:["TeaBooks",1,-Math.PI/2], night:["BookNight",1,Math.PI],
  sofaWindow:["sofa",0], sofaInner:["sofa",1], desk:["desk",1], bed:["bed",1],
};
export const residentSite = place => destinations[place]?.[0];
function decode(frame){
  if(frame?.status!=="ready" || !["reading","resting","browsing"].includes(frame.activity))return null;
  const h=frame.habitat===undefined?null:readHabitat(frame.habitat);
  if(frame.habitat!==undefined&&!h)return null;
  const place=h?.at??(frame.activity==="browsing"?"desk":"sofaWindow");
  const [key,slot,yaw]=destinations[place];
  const socket=sockets[key]?.[slot], b=editions[h?.hand];
  if((frame.activity==="reading"&&!socket)||(b&&(b.version!==h.version||h.page>b.paper.length)))return null;
  return {place,key,slot,yaw,socket,b,h,activity:frame.activity};
}
function settle(s,d){
  const {place,key,slot,socket,yaw,h,b,activity}=d;
  const pos=socket?.pos??walks[key].p[1];
  const seat=socket?key:"";
  s.here=place;s.resident=activity;s.residentRev=h?.revision;s.residentLayout=h?.layout;
  s.places.active=-1;
  Object.assign(s.places.roles[1],{seat,want:seat,site:seat,slot,down:socket?1:0,
    phase:"idle",time:0,path:[],pivot:0,turn:0,pace:0});
  Object.assign(s.a,{x:pos[0],z:pos[1],yaw:socket?.face??yaw,speed:0});
  const a=actors(s)[1], l=library(s), sofa=lounge(s);
  if(h){
    l.bins={sofa:[],...h.bins,bin:[]};l.vase=h.vase;l.change=h.revision;
    l.loans=[null,h.hand];
  }
  const reading=activity==="reading";
  a.task=reading?"read":activity==="resting"&&seat==="sofa"&&!b?"window":"idle";
  sofa.people[1].window=a.task==="window"?1:0;
  delete a.book;
  if(b||reading){
    const page=b?Math.floor((h.page-1)/2):0;
    const lines=b?[b.paper[page*2],b.paper[page*2+1]??[]]:[[],[]];
    a.book={id:b?.id,title:b?.title??"",color:b?.color,phase:reading?"read":"hold",page,
      open:reading?1:0,fold:0,lines};
    if(b)l.marks[b.id].page=page;
  }
  delete s.activities.flow;
  s.trip=null;
}
export function projectResident(s,frame){
  const d=decode(frame);
  if(!d)return null;
  initPlaces(s);
  s.rehearsal=true;
  try{actors(s);home(s);props(s);library(s);lounge(s);}
  finally{delete s.rehearsal;}
  settle(s,d);
  return s;
}

// Only animate the gap between two consecutive authoritative observations.
// Opening a tab after an absence must not re-enact a missed decision.
export function followResident(s,frame){
  const d=decode(frame);
  if(!s?.resident||!d?.h||s.trip||s.residentRev+1!==d.h.revision)return false;
  if(s.here===d.place){
    // Between two observations only: transfer a single prop from the actual
    // shelf/pile to the existing wrist controller. Cold opens skip this step.
    const held=actors(s)[1].book?.id;
    const taking=held==null&&d.b, putting=held!=null&&!d.b;
    if((taking||putting)&&!d.socket){
      const bins=taking?library(s).bins:d.h.bins;
      const id=taking?d.b.id:held;
      const site=["tray","table","night"].find(k=>bins[k].includes(id))??"shelf";
      if(taking)settle(s,d);
      s.activities.flow={actor:1,phase:taking?"lifting":"lowering",site,t:0};
      s.trip={d,elapsed:0,transfer:true};
    }else {
      const a = actors(s)[1], prior = a.book;
      settle(s,d);
      observedLeaf(prior, a.book);
    }
    return true;
  }
  s.trip={d,elapsed:0};
  return true;
}

export function tickResident(s,dt){
  if(!s?.resident||!Number.isFinite(dt)||dt<=0)return;
  const t=Math.min(dt,.1);
  s.now+=t;s.places.age+=t;tickCurtains(s,t);
  const trip=s.trip;
  if(!trip)return tickObserved(actors(s)[1], t);
  const {d}=trip;
  trip.elapsed+=t;
  if(trip.transfer){
    s.activities.flow.t=trip.elapsed;
    if(trip.elapsed>=placePath.seconds)settle(s,d);
    return;
  }
  const a=actors(s)[1];
  if(a.book)a.book.open=Math.max(0,a.book.open-t*3);
  s.sofa.people[1].window=Math.max(0,s.sofa.people[1].window-t*3);
  if(trip.elapsed<.36)return;
  // Do not feed the regular two-person tick, the local keyboard or other activities.
  if(advanceResident(s,d.key,d.slot,t)||trip.elapsed>28)settle(s,d);
}
