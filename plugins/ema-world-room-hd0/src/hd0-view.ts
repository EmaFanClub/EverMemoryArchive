// This is the wire allowlist, shared at both ends of the room connection.
// It is not a grant or a source of actions.

import type { actorFaults } from "@prism-shadow/ema-actor/cognition/trajectory-review.js";
export const pulseObjects=["tea","dishes","lamp","curtain","rack","cooler","plant.living","plant.shelf","plant.desk","plant.balcony"];
// The wire and journal must fit one complete observation, including refills.
export const pulseFields=16, pulseSteps=15;
export const pulsePhases=["batch","busy","routine","cooldown","thinking","failed","judged","expired","limited"];
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==="object"&&!Array.isArray(x);
const inList=(keys:readonly string[],v:unknown):v is string=>typeof v==="string"&&keys.includes(v);
export function readPulse(p:unknown){
  if(!object(p)||!inList(pulsePhases,p.phase)||!range(p.count,pulseFields*pulseSteps)||
    !Array.isArray(p.objects)||p.objects.length>pulseObjects.length||!p.objects.every(k=>pulseObjects.includes(k)))return;
  return {phase:p.phase,count:p.count,objects:[...new Set(p.objects)]};
}
const range=(n:unknown,max:number):n is number=>typeof n==="number"&&Number.isSafeInteger(n)&&n>=0&&n<=max;
const epoch=(x:unknown)=>range(x,4102444800)&&x>946684800;

// Indicator only. A device is not an item grant, a visit or an action.
function readDevice(d:unknown){
  if(!object(d)||Reflect.ownKeys(d).length!==5||
     !["world","via","phase","begin","until"].every(k=>Object.hasOwn(d,k)))return;
  const {world,via,phase,begin,until}=d;
  if(world==="qqbot"&&inList(["phone","computer"],via)&&inList(["opening","active","posted"],phase)&&
     range(begin,4102444800000)&&range(until,4102444800000)&&begin>=946684800000&&until<4102444800000&&
     until>begin&&until-begin<=120000)return {world,via,phase,begin,until};
  return undefined;
}

export function readHousehold(x:unknown,houseIds:string[],sharedIds:string[]){
  if(!object(x)||x.v!==1||!range(x.rev,Number.MAX_SAFE_INTEGER))return;
  const {state,plants,available,active}=x;
  if(!Array.isArray(state)||state.length!==6||
    ![2,1,1,1,2,2].every((top,i)=>range(state[i],top)))return;
  if(!Array.isArray(plants)||plants.length!==4||
    !plants.every(p=>Array.isArray(p)&&p.length===2&&p.every(n=>range(n,100))))return;
  if(!Array.isArray(available)||available.length>houseIds.length||
    new Set(available).size!==available.length||!available.every(id=>houseIds.includes(id)))return;
  if(active!==null&&(!Array.isArray(active)||active.length!==3||
    !houseIds.includes(active[0])||!epoch(active[1])||!epoch(active[2])||
    active[2]<=active[1]||active[2]-active[1]>43200||available.length))return;
  const props:{device?:ReturnType<typeof readDevice>;glance?:number[];cups?:number[];visitor?:string[];plates?:number[];bites?:number}={};
  const device=readDevice(x.device);
  if(device)props.device=device;
  const g=x.glance;
  if(active?.[0]==="sleep"&&Array.isArray(g)&&g.length===3&&g.every(n=>range(n,4102444800000))&&
      active[1]*1000<=g[0]&&g[1]<=active[2]*1000&&g[1]-g[0]>=6000&&g[1]-g[0]<=120000&&
      (!g[2]||g[2]>=g[0]&&g[2]<=g[1]))props.glance=[...g];
  if("cups" in x||"visitor" in x){
    const {cups,visitor}=x;
    if(!Array.isArray(cups)||cups.length!==2||!cups.every(x=>range(x,150))||
       Boolean(cups[1])!==Boolean(state[1])||!Array.isArray(visitor)||visitor.length>sharedIds.length||
       new Set(visitor).size!==visitor.length||!visitor.every(id=>sharedIds.includes(id)))return;
    Object.assign(props,{cups:[...cups],visitor:[...visitor]});
    if("plates" in x){
      const sides=x.plates;
      if(!Array.isArray(sides)||sides.length!==2||!sides.every(n=>range(n,2))||
        state[0]!== (sides.includes(1)?1:sides.includes(2)?2:0)||
        (visitor.includes("meal")&&sides[0]!==1)||(available.includes("meal")&&sides[1]!==1))return;
      props.plates=[...sides];
      if("bites" in x){
        if(!range(x.bites,3)||x.bites&&sides[0]!==1)return;
        props.bites=x.bites;
      }
    }
  }
  const pulse=readPulse(x.pulse);
  return {v:1,rev:x.rev,...props,...(pulse?{pulse}:{}),...(typeof x.night==="boolean"?{night:x.night}:{}),state:[...state],plants:plants.map(p=>[...p]),available:[...available],active:active&&[...active]};
}

// Shared whitelist for the SSH pipe and renderer. No titles or filenames on the wire.
export const placeLabel = Object.freeze({
  sofaWindow:"沙发靠窗", sofaInner:"沙发内侧", desk:"书桌前", bed:"床边",
  shelf:"书架前", table:"茶几旁", night:"床头柜旁",
});
const integer=(n:unknown,lo:number,hi:number):n is number=>range(n,hi)&&n>=lo;
export const bookCapacity:Readonly<Record<string,number>>=Object.freeze({table:11,night:1,tray:3,sofa:1});
export function readHabitat(h:unknown,limit=11){
  if(!object(h) || h.v!==1 || !object(h.bins) || typeof h.at!=="string" || !Object.hasOwn(placeLabel,h.at) ||
    !integer(h.revision,0,Number.MAX_SAFE_INTEGER) || typeof h.vase!=="boolean")return null;
  const {at,revision,hand,version,page,vase,spines,layout}=h;
  if(spines!==undefined && !range(spines,11))return null;
  if(layout!==undefined && !range(layout,Number.MAX_SAFE_INTEGER))return null;
  // New frames describe the bound shelf, even in a renderer without books.
  // Older displays can still read their compiled slots but not grant a move.
  const id=(n:unknown)=>integer(n,0,(spines??limit)-1);
  if(hand===null ? page!==null||version!==null :
    !id(hand)||!integer(version,0,0xffffffff)||!integer(page,1,64))return null;
  const bins:Record<string,number[]>={},seen=new Set([hand]);
  for(const [name,n] of Object.entries(bookCapacity)){
    if(name==="sofa" && layout===undefined)continue;
    const pile=h.bins?.[name];
    if(!Array.isArray(pile)||pile.length>n)return null;
    for(const i of pile){if(!id(i)||seen.has(i))return null;seen.add(i);}
    bins[name]=[...pile];
  }
  return {v:1,at,revision,hand,version,page,vase,bins,...(layout===undefined?{}:{layout}),
    ...(spines===undefined?{}:{spines})};
}

// The page checks the last visible arrangement before taking a link. World
// checks the same rule against its own live habitat and actual catalogue.
type Shelf=Pick<NonNullable<ReturnType<typeof readHabitat>>,"hand"|"bins"|"vase"|"layout"|"revision"|"spines">;
export const bookStack=Object.freeze([5,4,3]), highBooks=Object.freeze([6,7]);
export function bookLocation(h:Shelf,id:number) {
  if(h.hand===id)return "hand";
  return Object.keys(h.bins).find(zone=>h.bins[zone].includes(id))??"shelf";
}
export function bookBlock(h:Shelf,id:number,zone:string) {
  if(Object.hasOwn(bookCapacity,zone) && h.bins[zone].at(-1)!==id)return "上面还有书";
  if(zone!=="shelf")return;
  if(highBooks.includes(id))return "高层，先降到取书托";
  if(bookStack.includes(id)){
    if(!h.vase)return "先移开花瓶";
    if(bookStack.slice(bookStack.indexOf(id)+1).some(j=>bookLocation(h,j)==="shelf"))return "先取上面那本";
  }
  return;
}
export function bookConflict(h:Shelf|undefined,move:unknown,limit=h?.spines){
  if(!h || !range(limit,11))return "stale";
  if(!object(move))return "invalid";
  const {book,source,dest,revision,layout}=move;
  if(!range(revision,Number.MAX_SAFE_INTEGER) || !range(layout,Number.MAX_SAFE_INTEGER-1) ||
     revision!==h.revision || layout!==h.layout)return "stale";
  if(!range(book,limit-1) || typeof source!=="string" || typeof dest!=="string")return "invalid";
  if(h.hand===book || source!==bookLocation(h,book) || source===dest)return "moved";
  if(Object.hasOwn(bookCapacity,dest)){
    if(h.bins[dest].length>=bookCapacity[dest])return "full";
  }else if(dest!=="shelf" || book>2)return "surface";
  if(bookBlock(h,book,source) && !(source==="shelf" && highBooks.includes(book) && dest==="tray"))return "covered";
  return;
}

// Public caption syntax only. The actor also checks its private context
// before publishing; no private fields travel to the Room for comparison.
export function hd0Remark(raw:unknown):raw is string {
  return typeof raw==="string" && !!raw.trim() && Array.from(raw).length<=108 &&
    !/[\p{C}<>{}\[\]/*@]|https?:|www\.|\d{6}/iu.test(raw);
}

// The owner and the Room both apply this allowlist. A visible pose alone
// never supplies a live household or the size of its bound shelf.
export function readRoomFrame(x:unknown,monitor:boolean,houseIds:string[],sharedIds:string[],faults:typeof actorFaults){
  if(!object(x))return null;
  const {seq,age,status,auth,activity}=x;
  if(!range(seq,Number.MAX_SAFE_INTEGER)||!range(age,Number.MAX_SAFE_INTEGER)||
    !inList(["ready","deciding","deferred","blocked"],status)||typeof auth!=="boolean")return null;
  const ready=status==="ready", frame={seq,age,status,auth};
  if(!ready && monitor!==true)return frame;
  const t=object(x.timing)?x.timing:undefined, fault=t?.fault;
  const time=(v:unknown)=>integer(v,946684800,4102444799);
  const timing=monitor===true && t && time(t.at) && time(t.since) && time(t.next) && t.since<=t.at ?
    {at:t.at,since:t.since,next:t.next,untilEnd:t.untilEnd===true,
      ...(["deferred","blocked"].includes(status)&&(fault==="budget_limit"||inList(faults.turn,fault))?{fault}:{})}:undefined;
  const view=timing?{...frame,timing}:frame;
  if(!ready && x.habitat===undefined)return view;
  if(!inList(["reading","browsing","resting"],activity)||ready&&auth)return null;
  if(x.habitat===undefined)return {...view,activity};
  const habitat=readHabitat(x.habitat);
  if(!habitat)return null;
  // A deferral needs a publishable retry reason, not an unverified raw fault.
  const visible=(value:unknown)=>value==="budget_limit"||inList(faults.transport,value);
  const live=monitor===true && !auth && (
    ready && fault==null || status==="deciding" && (fault==null || visible(fault)) ||
    status==="deferred" && visible(timing?.fault));
  if(!live || x.home===undefined){
    delete habitat.spines;
    return {...view,activity,habitat};
  }
  const home=readHousehold(x.home,houseIds,sharedIds);
  if(!home || home.active && habitat.hand!==null)return null;
  return {...view,activity,habitat,home};
}

/** The room exists independently of a renderer. This is a snapshot, never
 * photographic evidence, action authority, a visitor signal or a new message.
 * The transport verifies ownership and audience first. No free-form values
 * (titles, places, descriptions or prior conversations) cross this projection. */
const summary = new Map<string, string>([
  ["reading", "读书"], ["resting", "休息"], ["browsing", "浏览资料"],
  ["music", "听音乐"], ["game", "玩游戏"], ["meal", "吃饭"], ["cook", "做饭"],
  ["clear", "收拾餐具"], ["laundry", "做家务"], ["collect", "做家务"],
  ["brew", "泡茶"], ["drink", "喝茶"], ["water_break", "喝水"],
]);
export function activitySummary(activity: string): string | undefined {
  return summary.get(activity);
}
export function remoteActivityHint(activity: unknown, at: number, now: number): string {
  // Outside a pending decision, the writer normally refreshes unchanged
  // activity every two 25 s Room frames. Reject stale evidence independently.
  if (typeof activity !== "string" || !Number.isSafeInteger(now) || !Number.isSafeInteger(at)
      || now < 0 || at < 0 || now - at > 65000 || at - now > 1000) return "";
  const label = activitySummary(activity);
  if (!label) return "";
  return "\n【本轮近况】你正在" + label + "。这是你自己的生活状态，不是镜头画面。此刻没有新画面不等于你离开了那里。" +
    "旧的近况不代表现在。可以继续手头的事，不必汇报，不透露私人细节。\n";
}
