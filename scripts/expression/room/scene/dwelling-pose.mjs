// A projection of the resident's already-authorized activity. Never advance
// a simulation by replaying commands: those controllers can seat BOTH people,
// spend items, request a browser source, or write to the visitor's saves.
import {cupDocks,observeCups,teaPreview} from "./tea-location.mjs";
import {atTray,diningSide} from "./dish-layout.mjs";
import {visitorProps} from "./item-view.mjs";
import {poseView} from "./pose-frame.mjs";
import {household,liveNow,residentJob,residentDevice} from "./household-state.mjs";
import {walks} from "./goals.mjs";
import {sockets,residentLaneFree} from "./places.mjs";
import {potFor,plots,spans} from "./plant-layout.mjs";
import {garden} from "./plant-state.mjs";
import {laundry} from "./laundry-model.mjs";
import {climate} from "./climate-model.mjs";
import {props} from "./objects.mjs";
import {home} from "./home.mjs";
import {washClock} from "./activities.mjs";
import {advanceGroom,duration} from "./groom-plan.mjs";
import {newStool} from "./stool.mjs";

const marks={water_break:"Water",night_on:"Nightstand",night_off:"Nightstand",cook:"MealBench",clear:"DishSink",brew:"TeaBench",refill:"TeaBench",wash:"Vanity",
  shower:"Shower",laundry:"Linetowel",collect:"Linetowel",climate:"ClimatePanel",climate_off:"ClimatePanel",
  game:"desk",sleep:"bed",meal:"sofa",drink:"sofa",music:"sofa"};
const clamp=v=>Math.max(0,Math.min(1,v));
function site(id){
  const [action,name]=id.split("_");
  const plant=potFor(name);
  const mark=plant?.mark??marks[id];
  const yaw=plant?.aim??(id==="wash"?-Math.PI/2:mark==="Linetowel"?Math.PI/2:Math.PI);
  return {mark,yaw,plant,action};
}
export function observeHouse(s,frame){
  const h=s.house,w=household(frame.home);
  if(!w||!Number.isFinite(frame.timing?.at)||!Number.isFinite(frame.age))return;
  if(h.dwelling?.rev>w.rev)return;
  const stamp=frame.timing.at+frame.age;
  // The owner can acknowledge a phone between two integer-second
  // heartbeats. Accept a newer sequence once, never replay its opening.
  const seq=frame.timing.seq,same=h.dwelling?.rev===w.rev;
  const deviceEdge=w.device||h.dwelling?.device;
  if(same&&deviceEdge&&Number.isSafeInteger(h.dwellingSeq)&&
    (!Number.isSafeInteger(seq)||seq<h.dwellingSeq))return;
  const edge=same&&(deviceEdge||w.glance||h.dwelling?.glance)&&Number.isSafeInteger(seq)&&seq>h.dwellingSeq;
  if(same&&stamp<=h.recordedAt&&!(edge&&(deviceEdge||stamp>=h.recordedAt-1)))return;
  if(Number.isSafeInteger(seq))h.dwellingSeq=seq;
  h.recordedAt=h.dwelling?.rev===w.rev?Math.max(liveNow(s),stamp):stamp;
  h.receivedAt=s.now;
  if(w.device)h.deviceAt=s.now-frame.age;
  else delete h.deviceAt;
  if(w.state[0])h.diningSide=diningSide(s);
  else delete h.diningSide;
  observeCups(s,w);
  h.dwelling=w;
  h.foreground=frame.activity;
  if(h.local||s.rehearsal)return;
  if(!s.windowPreview)s.curtains=["auto",1,0][w.state[5]];
}
// Resolve the worksite in the disposable pose, before shared-home checks the
// visitor's position. A person already there is never moved or made to stand.
export function stageHouse(s,pose,frame){
  const job=household(frame.home)?.active;
  if(!job||!pose)return;
  const {mark,yaw}=site(job[0]);
  if(!mark)return;
  const player=s.places?.roles[0];
  const seat=sockets[mark];
  // Bed sides are assigned to the same actor as the sleeping skeleton.
  // A previously reserved sofa cushion must not reverse them.
  const slot=job[0]==="meal"?1-diningSide(s):mark!=="bed"&&seat&&player?.seat===mark&&player.slot===1?0:1;
  const target=seat?.[slot],pos=target?.pos??walks[mark]?.p[1];
  if(!pos)return;
  const role=pose.places.roles[1],at=target?mark:"";
  Object.assign(pose.a,{x:pos[0],z:pos[1],yaw:target?.face??yaw,speed:0});
  Object.assign(role,{seat:at,want:at,site:at,slot,down:target?1:0});
  pose.activities.actors[1].task="idle";
  pose.sofa.people[1].window=0;
  return mark;
}
export function walkToWork(s,frame,mark){
  if(!mark||s.house.revision<0||!s.places||!frame.home.active)return false;
  const [,start,end]=frame.home.active;
  const t=frame.timing.at+frame.age;
  const continuous=s.house.projection && s.now-s.house.receivedAt<=32 &&
    start>=s.house.recordedAt-1 && !s.rehearsal;
  if((t-start>2&&!continuous)||end-t<10)return false;
  const r=s.places.roles[1];
  if(r.seat===mark||!residentLaneFree(s.places,mark))return false;
  // A witnessed departure uses the ordinary route solver for actor 1 only.
  r.want=mark;
  return true;
}
function where(s,mark){
  if(!mark)return true;
  const r=s.places?.roles[1];
  if(r&&(r.phase!=="idle"||s.places.active===1))return false;
  if(sockets[mark])return r?.seat===mark&&r.down>.94;
  const [x,z]=walks[mark].p[1];
  return Math.hypot(s.a.x-x,s.a.z-z)<.12;
}
const stand=()=>({...newStool(),u:1,stage:"stand"});
function kitchen(id,t,u,state,plates,guestTime){
  const eat=id==="meal",cook=id==="cook",dirty=state===2;
  const prep=cook&&t<5.82;
  return {maker:1,guest:0,auto:true,phase:cook?(prep?"prep":"stir"):eat||guestTime!=null?"eat":"done",
    t:prep?t:t%4,stool:cook?stand():newStool(),stopped:"",delivered:!cook,
    lid:cook&&t>1.34?"rack":"pot",onHob:true,heating:cook&&!prep,
    heat:cook?u:0,hot:cook?u:0,tomatoes:prep?Math.max(0,Math.floor((t-1.21)/1.32)):3,
    cooked:!cook,pot:cook?8:0,
    bowls:[0,1].map(slot=>{
      const side=plates?.[slot]??(dirty?2:cook?0:1);
      const guest=!slot&&guestTime!=null;
      const active=guest||!!(eat&&slot);
      const eaten=guest?Math.min(4,Math.floor(guestTime/3.4)):active?Math.floor(4*u):side===2?4:0;
      return {slot,owner:slot,at:active?"hand":cook?"bench":"tray",
        cleared:!cook&&!side,left:side||guest?4-eaten:0,eaten,dirty:side===2,
        ...(guest?{servingT:guestTime,finish:Math.max(0,guestTime-13.6)}:{}),
        bite:guest?(guestTime<13.6?guestTime%3.4:null):active?t%3.4:null,wait:0};
    })};
}
// Only borrow free hands in the rendered frame. No route, new controller,
// displaced visitor, new book loan or input to the local computer.
function projectDevice(s,v){
  const d=residentDevice(s),r=s.places?.roles?.[1],her=s.activities?.actors?.[1];
  if(!d||!r||!her||r.phase!=="idle"||s.places.active===1||s.house.dwelling.active||
     s.house.affection||s.house.joint||s.house.pair||s.reading||s.hug||s.nearPair||
     s.activities.shared||s.activities.flow||s.night?.slots[1]||s.daily||s.sofa?.pillow?.k||
     s.now<s.house.riseUntil||her.bookRest||r.seat&&r.down<.95)return;
  if(d.via==="computer"&&(r.seat!=="desk"||r.slot!==1))return;
  const now=liveNow(s),t=now-d.begin/1000;
  const span=d.via==="phone"?(her.book?1.16:.84):.65;
  const k=clamp(Math.min(t,d.until/1000-now)/span);
  if(r.seat==="sofa"&&s.sofa?.people[1]?.window){
    const [visitor,reader]=s.sofa.people;
    v.sofa={...s.sofa,people:[visitor,{...reader,window:reader.window*(1-k)}]};
  }
  if(her.book){
    if(!["desk","sofa","bed"].includes(r.seat))return;
    const {x,z,yaw}=s.a;
    const bookRest={x,z,yaw,seat:r.seat,slot:r.slot,k:clamp(2*k)};
    v.activities={...s.activities,actors:[s.activities.actors[0],{...her,bookRest}]};
  }
  v.residentDevice={via:d.via,phase:d.phase,time:t,k:her.book?clamp(2*k-1):k};
}
export function homePose(s){
  const h=s.house,w=h?.dwelling;
  if(!w||h.local||s.rehearsal)return s;
  // A stale clock withdraws activity/permission, not physical objects.
  // Keep the last confirmed still life; residentJob still gates moving poses.
  const fresh=s.now-h.receivedAt<=32;
  const v=poseView(s), [food,tea,hung,power,level]=w.state;
  projectDevice(s,v);
  // Use transient state, including when no previous local preferences exist.
  const blank={rehearsal:true};
  const light=s.household??home(blank);
  v.household={...light,levels:{...light.levels,floor:level}};
  v.climate={...(s.climate??climate(blank)),power:!!power};
  const p=s.plants??garden(blank);
  v.plants={...p,pots:{...p.pots}};
  for(const [i,{id}] of plots.entries()){
    const [wet,dust]=w.plants[i];
    v.plants.pots[id]={...p.pots[id],wet:wet/100,dust:dust/100};
  }
  const l=s.laundry??laundry(blank);
  v.laundry={...l,items:{...l.items,towel:{...l.items.towel,at:hung?"line":"home"}}};
  v.objects=s.objects??props(blank);
  if(typeof w.night==="boolean"){
    v.objects={...v.objects,night:[v.objects.night[0],w.night]};
  }
  const me=s.places?.roles?.[0], elapsed=s.now-h.mealAt;
  const guestTime=fresh&&elapsed>=0&&elapsed<15.25&&w.plates?.[0]===2&&
    (!w.active||w.active[0]==="meal")&&!s.daily&&!s.night&&!h.affection&&
    !s.activities?.actors?.[0]?.book&&atTray(s.p,me,diningSide(s))&&me.phase==="idle"&&
    (!s.tea||s.tea.phase==="served")?elapsed:null;
  if(food&&!s.meal)v.meal=kitchen(null,0,0,food,w.plates,guestTime);
  const docks=cupDocks(h);
  const cups=[0,1].map(owner=>({owner,dock:docks[owner],ml:w.cups?.[owner]??(owner&&tea?150:0),celsius:64}));
  const delivered=s.tea?.offerOnly&&s.tea.phase==="served"&&w.cups;
  if(delivered||(!s.tea&&(docks.includes("rest")||w.cups?.some(Boolean)||tea||w.visitor?.includes("refill")||w.available.includes("refill"))))
    v.tea={phase:"served",maker:1,guest:0,cups,t:0,slot:1,temp:64};
  // A confirmed visitor sip is presentation only. Never commandeer their
  // hands while reading, moving, in a paired gesture or in another activity.
  const sipTime=s.now-h.sipAt,role=s.places?.roles?.[0];
  if(fresh&&w.cups&&sipTime>=0&&sipTime<4.4&&!w.active&&!s.daily&&!s.night&&!s.meal&&
     !h.affection&&!s.activities?.actors?.[0]?.book&&role?.seat==="sofa"&&role.phase==="idle"&&
     (!s.tea||delivered))
    v.tea={phase:"sip",maker:0,guest:1,cups,t:sipTime,slot:0,temp:64,drink:[0],repeat:true};
  const job = residentJob(s);
  if(!job&&fresh&&s.now<h.riseUntil&&s.places?.roles[1].seat==="bed"&&!s.night?.slots?.[1]&&!s.house.affection){
    const k=clamp((h.riseUntil-s.now)/1.45);
    const a={id:"sleep",phase:"leaving",time:1.45*(1-k),k,press:-1};
    v.night={freeView:true,...s.night,slots:[s.night?.slots[0]??null,a],focus:s.night?.focus??1};
  }
  if(!job||s.house.affection||(s.daily&&!s.daily.solo)||s.night?.slots[1]||s.meal||(s.tea&&!delivered)||p.job||l.job)return visitorProps(s,v,w,kitchen,cups);
  const [id,start,end]=job;
  const t=Math.max(0,Math.min(liveNow(s),end)-start),u=clamp(t/(end-start));
  const {mark,plant,action,yaw}=site(id);
  const seat=s.places?.roles[1];
  const reclining=id==="sleep" && seat?.site===mark && seat.phase==="in" && seat.want===mark;
  if((!reclining&&!where(s,mark))||(id==="meal"&&!atTray(s.a,s.places?.roles[1],1-diningSide(s))))return visitorProps(s,v,w,kitchen,cups);
  if(mark&&!sockets[mark])v.a={...s.a,yaw};
  if(id==="water_break"&&!s.objects?.job&&!(s.objects?.owner>=0)){
    const pouring=u<.43;
    v.objects={...v.objects,owner:1,sips:pouring?0:4,job:{actor:1,kind:"water",start:0,
      phase:pouring?"pour":"sip",t:pouring?2.3*u/.43:2.2*(u-.43)/.57}};
  }else if(plant){
    const phase=({water:"pour",wipe:"wipe",check:"test"})[action],time=t%spans[phase];
    v.plants.job={id:plant.id,maker:1,action,phase,t:time,held:phase==="pour",
      pouring:phase==="pour"&&time>=1.41&&time<3.22};
  }else if(id==="laundry"||id==="collect"){
    const clip=id==="laundry";
    v.laundry.job={id:"towel",maker:1,phase:clip?"clip":"unclip",t:t%(clip?3.26:2.77),held:clip};
  }else if(id==="cook"||id==="meal")v.meal=kitchen(id,t,u,food,w.plates,guestTime);
  else if(id==="refill"){
    // One pour into cup 0, never an automatic sip for its owner.
    v.tea=teaPreview(cups,1,0,u,false);
  }else if(id==="brew"||id==="drink"){
    v.tea=id==="drink"?{maker:1,guest:0,phase:"sip",drink:[1],repeat:true,
      single:true,slot:1,cups,t:t%4.7,temp:80,heating:false}:teaPreview(cups,1,1,u);
  }else if(["sleep","shower","wash","game"].includes(id)){
    const a={id:id==="shower"?"wash":id==="wash"?"groom":id,phase:"doing",time:t,k:1,press:-1};
    // A live, witnessed landing uses the current seat clock. A cold open
    // has no entry leg and projects the existing sleeper without a replay.
    if(reclining){a.phase="settling";a.k=seat.down;}
    if(id==="sleep"&&w.glance){
      const [begin,until,posted]=w.glance,now=liveNow(s);
      const up=now-begin/1000,left=until/1000-now;
      if(up>=0&&left>0){
        const smooth=x=>{x=clamp(x);return x*x*(3-2*x);};
        const beat=(delay,span)=>smooth((up-delay)/span)*smooth((left-delay)/span);
        // These are functions of the confirmed clock, not local entry/refresh.
        a.glance={eyes:beat(0,.47),rise:beat(.16,1.04),lift:beat(.74,1.38),
          screen:beat(1.1,.68),tap:posted?0:beat(1.78,.38),up};
      }
    }
    if(id==="shower"){a.time=19.5*u;washClock(a,true);}
    if(id==="wash"){
      a.groom={kind:"morning",stool:stand()};
      a.time=0;advanceGroom(a,duration*u);
    }
    // Merge on the disposable render view only. Neither actor can advance,
    // restart or cancel the other's clock, including a bedside phone glance.
    v.night = { freeView:true, ...s.night, slots:[s.night?.slots[0] ?? (s.daily?.solo ? s.daily : null), a], focus:s.daily?.solo ? 0 : (s.night?.focus ?? 1) };
  }else if(id==="music"){
    const [me,her]=s.activities.actors;
    v.activities={...s.activities,actors:[me,{...her,listening:true}]};
  }
  v.residentWork={id,t,u};
  return visitorProps(s,v,w,kitchen,cups);
}
