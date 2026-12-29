// This is the wire allowlist, shared at both ends of the room connection.
// It is not a grant or a source of actions.

export const turnFaults = ['setup','stream','format','auth','quota','rate','upstream','request','timeout','connection','usage','action','transport'];
export const faults = [...turnFaults,'budget_limit'];
export const transient = ["timeout","connection","transport","upstream","stream","budget_limit"];
export const pulseObjects=["tea","dishes","lamp","curtain","rack","cooler","plant.living","plant.shelf","plant.desk","plant.balcony"];
export const pulsePhases=["batch","busy","routine","cooldown","thinking","failed","judged","expired","limited"];
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==="object"&&!Array.isArray(x);
const inList=(keys:string[],v:unknown):v is string=>typeof v==="string"&&keys.includes(v);
export function readPulse(p:unknown){
  if(!object(p)||!inList(pulsePhases,p.phase)||!range(p.count,60)||
    !Array.isArray(p.objects)||p.objects.length>4||!p.objects.every(k=>pulseObjects.includes(k)))return;
  return {phase:p.phase,count:p.count,objects:[...p.objects]};
}
const range=(n:unknown,max:number):n is number=>typeof n==="number"&&Number.isSafeInteger(n)&&n>=0&&n<=max;
const epoch=(x:unknown)=>range(x,4102444800)&&x>946684800;

// An explicit voice cue has its own admission. Only use the observer's
// fresh, validated Room revision, never the last known reference pose.
export const hd0CallDuringBackoff=(fault:unknown)=>fault!=="budget_limit"&&inList(transient,fault);
export function deferredCallRevision(f:unknown) {
  if (!object(f) || f.status!=="deferred" || f.reason || !object(f.timing) ||
      !hd0CallDuringBackoff(f.timing.fault) || !object(f.room) || !object(f.room.habitat)) return;
  const rev=f.room.habitat.revision;
  return range(rev,Number.MAX_SAFE_INTEGER) ? rev : undefined;
}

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
export function readHabitat(h:unknown,limit=11){
  const id=(n:unknown)=>integer(n,0,limit-1);
  if(!object(h) || h.v!==1 || !object(h.bins) || typeof h.at!=="string" || !Object.hasOwn(placeLabel,h.at) ||
    !integer(h.revision,0,Number.MAX_SAFE_INTEGER) || typeof h.vase!=="boolean")return null;
  const {at,revision,hand,version,page,vase}=h;
  if(hand===null ? page!==null||version!==null :
    !id(hand)||!integer(version,0,0xffffffff)||!integer(page,1,64))return null;
  const bins:Record<string,number[]>={},seen=new Set([hand]);
  for(const [name,n] of [["table",11],["night",1],["tray",3]] as const){
    const pile=h.bins?.[name];
    if(!Array.isArray(pile)||pile.length>n)return null;
    for(const i of pile){if(!id(i)||seen.has(i))return null;seen.add(i);}
    bins[name]=[...pile];
  }
  if(h.layout!==undefined){
    const row=h.bins.sofa;
    if(!integer(h.layout,0,Number.MAX_SAFE_INTEGER)||!Array.isArray(row)||row.length>1||
      row.some(i=>!id(i)||seen.has(i)))return null;
    bins.sofa=[...row];
  }
  return {v:1,at,revision,hand,version,page,vase,bins,...(h.layout===undefined?{}:{layout:h.layout})};
}

// Public caption syntax only. The actor also checks its private context
// before publishing; no private fields travel to the Room for comparison.
export function hd0Remark(raw:unknown):raw is string {
  return typeof raw==="string" && !!raw.trim() && Array.from(raw).length<=108 &&
    !/[\p{C}<>{}\[\]/*@]|https?:|www\.|\d{6}/iu.test(raw);
}

// A validated physical scene can still report presence while a decision is
// in flight. Never promote a reference pose or a display-only retry frame
// to a heartbeat, an invitation or a write.
export function hd0ReportRevision(frame:unknown) {
  if (!object(frame) || frame.physicalOnly || frame.reason || frame.auth ||
      frame.age!==undefined && !range(frame.age,31)) return;
  const scene=frame.status==="ready" ? frame :
    frame.status==="deciding" && object(frame.timing) && !frame.timing.fault ? frame.room : undefined;
  if (!object(scene) || !object(scene.habitat)) return;
  const {layout,revision}=scene.habitat;
  if (range(layout,Number.MAX_SAFE_INTEGER) && range(revision,Number.MAX_SAFE_INTEGER)) return revision;
  return;
}
