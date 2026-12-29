/** Portable HD0 vocabulary. This is metadata, not an executor or a grant.
 * No player words, asset paths, arbitrary targets, command strings or scripts. */
import type { ActionDefinition, WorldFact, WorldObjectRef } from "../world-actions.js";
import type { Presence } from "./visit.js";
const family = (group:string, labels:Record<string,string>):ActionDefinition[] =>
  Object.entries(labels).map(([id,label])=>Object.freeze({id,group,label}));

export const hd0Personal = Object.freeze(family("personal",{
  rest:"休息",move:"走到可达位置",take:"拿书",put:"放书",read:"读当前页",next:"翻页",
  lower:"取下高处的书",moveVase:"移花瓶",reader:"电子阅读器",shelf:"线上书库",
  bili:"看推荐",open:"打开条目",later:"换屏",attention:"选择是否留意",
}));
export const hd0Social = Object.freeze(family("social",{
  hug:"拥抱",pat:"摸头",kiss:"亲脸颊",
  sit_with:"坐到旁边",read_with:"邀请共读（需确认）",listen_with:"邀请共听（需确认）",
  tea:"邀请喝茶（需确认）",leave:"离开共同活动",invite:"提出邀请，等待答复",
}));
export const hd0Gestures = Object.freeze(family("gesture",{
  look:"看向对方",nod:"点头",tilt:"歪头",smile:"微笑",wave:"挥手",
}));
export const hd0Places = Object.freeze(family("place",{
  sofa:"自己坐到沙发",bed:"自己坐到床边",desk:"自己去书桌",stand:"自己起身",
}));
const pots = ["living","balcony","desk","shelf"];
export const hd0Plants = Object.freeze(pots.flatMap((pot,i)=>{
  const name=["客厅","阳台","书桌","书架"][i];
  return family("plant",{["check_"+pot]:"检查"+name+"盆栽",["water_"+pot]:"浇"+name+"盆栽",["wipe_"+pot]:"擦"+name+"叶片"});
}));
export const hd0Objects = Object.freeze(family("fixture",{
  curtain_open:"拉开窗帘",curtain_close:"拉上窗帘",curtain_auto:"窗帘随天光",
  lamp_dim:"调暗阅读灯",lamp_bright:"调亮阅读灯",lamp_off:"关阅读灯",
}));
export const hd0Local = Object.freeze([...hd0Places,...hd0Objects,...hd0Plants]);
// Opening and using a device reserve the actor. A visible receipt does not.
export const hd0DeviceBusy = (device?: { phase: string } | null) => !!device && device.phase !== "posted";

// localV2 was shipped as a bitset. Keep its ordering frozen; portable actions
// use identifiers instead. Joint actions can only REQUEST owner participation.
export const hd0House = Object.freeze([...hd0Objects,...hd0Plants,...family("house",{
  water_break:"去喝一杯水",night_on:"开自己的床头灯",night_off:"关自己的床头灯",
  cook:"做一顿饭",meal:"吃已备好的饭",clear:"收拾餐具",laundry:"晾晒衣物",collect:"收干衣物",
  wash:"洗漱",shower:"淋浴",sleep:"上床睡觉",music:"听一面唱片（虚拟）",climate:"开房间空调",
  climate_off:"关房间空调",game:"自己玩游戏",brew:"为自己泡茶",drink:"喝泡好的茶",
  refill:"给对方刚喝过的茶杯续茶（只添茶，不代喝）",
})]);
export const hd0JournalActions = Object.freeze([...hd0Personal,...hd0House].map(d=>d.id));
// The World and readers of its receipts share the same lease durations.
const spans: Record<string, number> = {
  water_break: 18, night_on: 5, night_off: 5, cook: 54, meal: 38, clear: 43, laundry: 45,
  collect: 25, wash: 31, shower: 55, sleep: 43200, music: 240, game: 1200,
  climate: 7, climate_off: 7, brew: 48, drink: 12,
};
for (const {id} of hd0Objects) spans[id] = 4;
for (const pot of pots) {
  spans["check_" + pot] = 18;
  spans["water_" + pot] = 51;
  spans["wipe_" + pot] = 32;
}
export const hd0Durations: Readonly<Record<string, number>> = Object.freeze({ ...spans, refill: 9 });

const integer=(n:unknown,lo:number,hi:number):n is number=>
  typeof n==="number" && Number.isSafeInteger(n) && n>=lo && n<=hi;

// The task bounds the instant effect or the start of a lease. The World
// can confirm completion or cancellation after the task has ended.
export function readExecution(raw:unknown, action:string, issued:number, end?:number|null) {
  if (!raw || typeof raw!=="object" || Array.isArray(raw)) return;
  const receipt=raw as Record<string,unknown>;
  if (!action || action==="attention" || receipt.action!==action) return;
  const {stage,at,revision,start,until}=receipt;
  const duration=hd0Durations[action], latest=end??4102444800;
  if (!integer(latest,issued,4102444800)) return;
  if (!duration) {
    if ((stage!=="applied" && stage!=="failed") || !integer(at,issued,latest)) return;
    if (revision!=null && !integer(revision,0,Number.MAX_SAFE_INTEGER)) return;
    return {action,stage,at,...(revision!=null?{revision}:{})};
  }
  if (!integer(start,issued,latest) || !integer(until,start+1,start+duration)) return;
  if (stage==="started" && at==null) return {action,stage,start,until};
  if (integer(at,start,until) && (stage==="cancelled" || stage==="completed" && at===until))
    return {action,stage,start,until,at};
  return;
}

// Both projections use the same action/target identifiers; a visitor never
// receives a lease on the resident's body. Eligibility comes from the writer.
export const hd0Shared = Object.freeze(hd0House.filter(({id,group}) =>
  group==="plant" || group==="fixture" ||
  ["brew","drink","refill","climate","climate_off","cook","meal","clear","laundry","collect"].includes(id)
));
export const hd0Company = Object.freeze(family("company",{
  pillow:"邀请膝枕",tv:"邀请一起看电视",web_with:"邀请一起上网",game_with:"邀请一起玩游戏",
  meal_with:"邀请一起做饭吃饭",sleep_with:"邀请一起休息",
}));
export const hd0RoomActions = Object.freeze([...hd0Social,...hd0Local,...hd0Gestures,...hd0Company].map(d=>d.id));
export const hd0Stage = Object.freeze([...hd0Gestures,...hd0Social,...hd0Places,...hd0House,
  ...hd0Company,...family("control",{break_activity:"停下自己正在做的事"})]);
export const hd0Catalog = Object.freeze([...hd0Personal,...hd0Stage]);
export const hd0Labels = Object.freeze(Object.fromEntries(hd0Catalog.map(x=>[x.id,x.label])));
export const hd0Join: Readonly<Record<string,string>> = Object.freeze({sit_with:"sit",read_with:"read",listen_with:"listen",tea:"tea"});


// Object identity follows the HD0 fixture, not the verb, pose, option index,
// name on screen or actor. Two sofa seats share a piece of furniture.
// A title, hidden location, browser tab, or user message never creates an ID.
const fixtures:Readonly<Record<string,string>>=Object.freeze({
  sofa:"沙发",desk:"书桌",bed:"床",night:"床头柜",table:"茶几",shelf:"书架",tray:"取书托",vase:"花瓶",
  lamp:"阅读灯",bedlamp:"床头灯",curtain:"窗帘",cooler:"空调",player:"唱机",
  computer:"电脑",tv:"电视",stove:"灶台",sink:"水槽",dishes:"餐具",
  tea:"茶具",water:"饮水处",rack:"晾衣架",basin:"洗手台",shower:"淋浴间",
  "plant.living":"客厅盆栽","plant.balcony":"阳台盆栽","plant.desk":"书桌盆栽","plant.shelf":"书架盆栽",
});
const binding:Readonly<Record<string,string>>=Object.freeze({
  sofa:"sofa",sit_with:"sofa",pillow:"sofa",desk:"desk",bed:"bed",sleep:"bed",sleep_with:"bed",
  moveVase:"vase",water_break:"water",night_on:"bedlamp",night_off:"bedlamp",
  cook:"stove",meal:"dishes",meal_with:"stove",clear:"sink",laundry:"rack",collect:"rack",
  wash:"basin",shower:"shower",music:"player",climate:"cooler",climate_off:"cooler",
  game:"computer",game_with:"computer",web_with:"computer",tv:"tv",brew:"tea",drink:"tea",refill:"tea",
  lamp_dim:"lamp",lamp_bright:"lamp",lamp_off:"lamp",curtain_open:"curtain",curtain_close:"curtain",curtain_auto:"curtain",
  ...Object.fromEntries(hd0Plants.map(d=>[d.id,"plant."+d.id.split("_")[1]])),
});
export function hd0Fixture(id:unknown):WorldObjectRef|undefined {
  if(id==="sofaWindow"||id==="sofaInner")id="sofa";
  if(typeof id==="string"&&Object.hasOwn(fixtures,id))return {id,label:fixtures[id]!};
  return undefined;
}
export function hd0SkillObject(skill:string):WorldObjectRef|undefined {
  if(Object.hasOwn(binding,skill))return hd0Fixture(binding[skill]);
  return undefined;
}
export function isHD0Destination(skill:string):boolean {
  return hd0Places.some(p=>p.id===skill) && !!hd0SkillObject(skill);
}
export function hd0Book(id:unknown):WorldObjectRef|undefined {
  if(typeof id==="number"&&Number.isInteger(id)&&id>=0&&id<=10)return {id:"book."+id,label:"实体书"};
  return undefined;
}
type Visitor={seat?:unknown;activity?:unknown};
type Habitat={at?:unknown;hand?:unknown;near?:readonly {id:number;zone:string;canTake:boolean}[]};
type HD0Observation={current?:string;contact?:unknown;roomActivity?:unknown;visitor?:Visitor;habitat?:Habitat;home?:{nowDoing?:string|null}};
// What is visible is separate from the action registry. An observation
// never grants a motor skill, a partner, a message or a look at the screen.
export const hd0VisitorVerbs = Object.freeze({
  read:"正在看书", listen:"正在听歌", sit:"坐着", free:"",
  game:"在玩游戏",tv:"在看电视",web:"在用电脑上网",sleep:"已睡下",wash:"在洗澡",groom:"在洗漱",water:"在倒水",sip:"在喝水",cup:"拿着水杯",carry:"带着书",nap:"在小憩",window:"在看窗外",cushion:"抱着抱枕",blanket:"盖着毯子",record:"在操作唱机",memo:"在整理便签",walk:"在走动",tea:"在泡茶",drink:"在喝茶",refill:"刚续了茶",cook:"做了饭",meal:"在吃饭",clear:"在收拾餐具",plant:"在照料植物",laundry:"在整理晾晒",climate:"在调节空调",curtain:"在调节窗帘",lamp:"在调灯光",shelf:"在整理书架",
});
export type HD0VisitorActivity = keyof typeof hd0VisitorVerbs;
export const isHD0VisitorActivity = (x:unknown): x is HD0VisitorActivity =>
  typeof x === "string" && Object.hasOwn(hd0VisitorVerbs,x);

const verbs:Readonly<Record<string,string>>={...hd0VisitorVerbs,reading:"正在看书",browsing:"正在浏览",resting:"正在休息"};
function location(who:string,place:unknown,activity:unknown):WorldFact {
  const obj=hd0Fixture(place);
  const verb=typeof activity==="string"&&Object.hasOwn(verbs,activity)?verbs[activity]:undefined;
  if(!obj)return verb?[who,verb,"。"]:[];
  const where=place==="sofaWindow"?"靠窗一侧":place==="sofaInner"?"内侧":obj.id==="sofa"?"上":
    obj.id==="bed"?"边":"前";
  return verb?[who+"在",obj,where+"，"+verb+"。"]:[who+"在",obj,where+"。"];
}
function here(at:unknown,activity:unknown,doing?:string|null):WorldFact {
  if(!doing)return location("你",at,activity);
  const target=hd0SkillObject(doing);
  return target?["你正在做的事：",doing,"，对应",target,"。"]:[];
}
export function hd0SceneFacts(s:Pick<HD0Scene,"fish"|"seat"|"activity"|"doing"|"awareness">):WorldFact[] {
  return [here(s.fish,s.awareness?.activity,s.doing),location("对方",s.seat,s.activity)].filter(r=>r.length);
}
const changeFields:Readonly<Record<string,string>>=Object.freeze({
  otherCupMl:"对方杯中毫升数",myCupMl:"自己杯中毫升数",topped:"续杯状态",
  guestPlate:"对方餐盘状态",residentPlate:"自己餐盘状态",hanging:"晾晒状态",
  level:"亮度",position:"位置",power:"开关",moisture:"湿润度",dust:"积灰",
});
export function hd0ChangeFacts(rows:readonly {
  object:string;field:string;before:number;after:number;peak:number;count:number;
}[]):WorldFact[] {
  const facts:WorldFact[]=[];
  for(const {object,field,before,after,peak,count} of rows){
    const ref=hd0Fixture(object);
    if(!ref||!Object.hasOwn(changeFields,field))continue;
    const middle=peak>Math.max(before,after)?"→"+peak:"";
    const changes=count>1?"（"+count+" 次变化）":"";
    facts.push([ref.label,"："+changeFields[field]+" "+before+middle+"→"+after+changes]);
  }
  return facts;
}
export function hd0ObservationFacts(q:HD0Observation):WorldFact[] {
  const h=q.habitat;
  const rows=[here(h?.at,q.current,q.home?.nowDoing)];
  if(q.visitor&&(q.contact==="near"||q.contact==="beside"))
    rows.push(location("对方",q.visitor.seat,q.visitor.activity));
  else if(q.contact==="room"&&isHD0VisitorActivity(q.roomActivity))
    rows.push(["同室动态：对方",hd0VisitorVerbs[q.roomActivity],"。这不是近距离目击，也不表示对方在邀请你。"]);
  const held=hd0Book(h?.hand);
  if(held)rows.push(["手中：",held,"。"]);
  // Missing books in changes, off-screen bins and recalled wishes are not sight.
  for(const b of h?.near??[]){
    const book=hd0Book(b.id),zone=hd0Fixture(b.zone);
    if(book&&zone)rows.push([zone,"上：",book,"（index="+b.id+"）。"]);
  }
  return rows.filter(r=>r.length);
}
/** Optional equality check, never dispatch by target. Preserve the writer's
 * normal index, reachability, freshness, permission and confirmation gates. */
export function matchesHD0Target(s:HD0Observation,skill:string,target:unknown,index?:number,to?:string):boolean {
  if(target===undefined)return true;
  if(typeof target!=="string")return false;
  if(skill==="take"||skill==="lower"){
    const visible=s.habitat?.near?.find(b=>b.id===index);
    return !!visible&&hd0Book(index)?.id===target&&(skill==="take"?visible.canTake:visible.zone==="shelf");
  }
  if(skill==="read"||skill==="next"||skill==="put")return hd0Book(s.habitat?.hand)?.id===target;
  if(skill==="move")return hd0Fixture(to)?.id===target;
  return hd0SkillObject(skill)?.id===target;
}

/** Compact values only, rehydrated against the installed catalogue at each hop. */
export type HD0Awareness = {
  activity:"reading"|"browsing"|"resting"|"working";
  near:"near"|"beside"|"none";
  recent:("near"|"beside"|HD0VisitorActivity)[];
};
export interface HD0Scene {
  v:2;
  seat:"sofa"|"desk"|"bed"|"away";
  fish:"sofa"|"desk"|"bed"|"away";
  activity:HD0VisitorActivity;
  phase:"solo"|"joining"|"joined"|"blocked"|"interrupted";
  actions:string[];
  doing?:string;
  awareness?:HD0Awareness;
}
const stageGroups=new Map(hd0Stage.map(d=>[d.id,d.group]));
// Fixtures and plants follow the same lease rules as other household work.
for(const {id} of hd0House)stageGroups.set(id,"house");

function possible({doing,phase,seat,activity}:HD0Scene,id:string) {
  const group=stageGroups.get(id);
  if(!group)return false;
  if(id==="break_activity")return doing!==undefined && phase!=="interrupted";
  if(group==="gesture")return doing!=="sleep";
  if(doing!==undefined || phase==="blocked" || phase==="interrupted")return false;
  if(id==="leave")return phase==="joined" || phase==="joining";
  if(phase==="joining")return false;
  if(group==="company")return phase==="solo" && (id!=="pillow" || seat==="sofa");
  if(group==="house")return phase==="solo" || id==="refill";
  if(id==="hug")return seat!=="desk" && seat!=="bed" && (activity!=="read" || seat==="sofa");
  if(Object.hasOwn(hd0Join,id) && (seat!=="sofa" || phase!=="solo"))return false;
  return (id!=="read_with" || activity==="read") && (id!=="listen_with" || activity==="listen");
}

export function readHD0Scene(input:unknown):HD0Scene|undefined {
  if(!input || typeof input!=="object"||Array.isArray(input))return;
  const o=input as HD0Scene;
  const seats=["bed","sofa","desk","away"];
  const busy=o.doing!==undefined;
  if(o.doing!==undefined&&stageGroups.get(o.doing)!=="house")return;
  // Transient observations of an already visible scene. No arbitrary
  // text, hand content, coordinates or action-granting fields.
  const a=o.awareness;
  if(a!==undefined){
    if(!a||typeof a!=="object"||Array.isArray(a)||Object.keys(a).length!==3||
      !["reading","browsing","resting","working"].includes(a.activity)||
      (a.activity==="working")!==busy||!["near","beside","none"].includes(a.near)||
      !Array.isArray(a.recent)||a.recent.length>3||a.near==="none"&&a.recent.length||
      !a.recent.every(v=>v==="near"||v==="beside"||isHD0VisitorActivity(v)))return;
  }
  if(o.v!==2 || Object.keys(o).length!==6+Number(busy)+Number(a!==undefined) || !seats.includes(o.seat) || !seats.includes(o.fish) ||
    !isHD0VisitorActivity(o.activity) ||
    !["solo","joining","joined","blocked","interrupted"].includes(o.phase) ||
    !Array.isArray(o.actions)||o.actions.length>stageGroups.size||new Set(o.actions).size!==o.actions.length)return;
  for(const id of o.actions)if(!possible(o,id))return;
  return {v:2,seat:o.seat,fish:o.fish,activity:o.activity,phase:o.phase,actions:[...o.actions],...(busy?{doing:o.doing}:{}),
    ...(a?{awareness:{activity:a.activity,near:a.near,recent:[...a.recent]}}:{})};
}

const planChoices = ["stand","sofa","desk","bed","hug","pat","kiss","sleep_with"];
const planStates = ["preparing","acting","completed","failed","cancelled","rejected","unconfirmed"];
type Feedback = {goal:string;status:string;step:string};
export type HD0View = HD0Scene & {pending?:string;requested?:true;goals?:string[];feedback?:Feedback};
export function readHD0View(input:unknown):HD0View|undefined {
  if(!input||typeof input!=="object"||Array.isArray(input))return;
  const {pending,requested,goals,feedback,...base}=input as Record<string,unknown>;
  const live: HD0View|undefined=readHD0Scene(base);
  if(!live)return;
  // Future goals are NOT available skills. Validate against a free actor
  // without granting the current actor any new executable operation.
  if(goals!==undefined){
    if(!live.doing||live.phase!=="solo"||!live.actions.includes("break_activity")||
       !Array.isArray(goals)||!goals.length||goals.length>planChoices.length||
       new Set(goals).size!==goals.length)return;
    const {doing,...free}=live;
    for(const goal of goals)if(!planChoices.includes(goal)||!possible(free,goal))return;
    live.goals=[...goals];
  }
  if(feedback!==undefined){
    if(!feedback||typeof feedback!=="object"||Array.isArray(feedback)||Object.keys(feedback).length!==3)return;
    const {goal,status,step}=feedback as Feedback;
    if(!planChoices.includes(goal)||!planStates.includes(status)||(step!==goal&&step!=="break_activity"))return;
    live.feedback={goal,status,step};
  }
  if(pending!==undefined){
    if(typeof pending!=="string"||live.phase!=="solo"||live.doing||live.feedback||requested!==undefined||
       !["tea","read_with","listen_with","pillow","tv","web_with","game_with","meal_with","sleep_with"].includes(pending)||
       !possible(live,pending))return;
    return {...live,pending};
  }
  if(requested!==undefined){
    if(requested!==true||![...live.actions,...(live.goals??[])].some(k=>["pat","kiss","hug"].includes(k)))return;
    return {...live,requested:true};
  }
  return live;
}

export interface HD0Motion {
  cancelGoal?: true;
  answer?: "accept" | "decline";
  reply?: "request";
  skill?: string;
  target?: string;
  focus?: "stay" | "glance" | "listen";
}

// Studio, the room bridge and the renderer validate the same wire selection.
// A planned skill still has to pass the executor's live preparation checks.
export function readHD0Motion(input: unknown, motion: unknown): HD0Motion | undefined {
  return bindHD0Motion(input)?.(motion);
}

// For enumerating one menu only. Selection must re-read the live view.
export function bindHD0Motion(input: unknown) {
  const view = readHD0View(input);
  if (!view) return;
  const skills = new Set([...view.actions,...view.goals??[]]);
  return (motion: unknown) => projectMotion(view, skills, motion);
}

function projectMotion(view: HD0View, skills: Set<string>, motion: unknown): HD0Motion | undefined {
  if (motion != null && (typeof motion !== "object" || Array.isArray(motion))) return;
  const m = (motion ?? {}) as Record<string, unknown>;
  const safe: HD0Motion = {};
  const { skill, answer, reply, target, focus } = m;
  // Project away transport metadata, but never mix two action dialects.
  if ("pair" in m || "gesture" in m || "goal" in m) return;
  if (m.cancelGoal !== undefined) {
    if (m.cancelGoal !== true || !view.feedback || !["preparing","acting"].includes(view.feedback.status) ||
        Object.keys(m).some(k => k !== "cancelGoal")) return;
    safe.cancelGoal = true;
  }
  if (skill !== undefined) {
    if (typeof skill !== "string" || !skills.has(skill)) return;
    safe.skill = skill;
  }
  if (answer !== undefined) {
    if (!view.pending || (answer !== "accept" && answer !== "decline") || skill || reply !== undefined) return;
    safe.answer = answer;
  }
  const requested = view.requested && (skill === "hug" || skill === "pat" || skill === "kiss");
  if (requested || (skill === "sleep_with" && (reply !== undefined || view.goals?.includes(skill)))) {
    if (reply !== "request" || view.pending) return;
    safe.reply = reply;
  } else if (reply !== undefined) return;
  if (focus !== undefined) {
    if (!view.awareness || view.phase === "interrupted" || (view.doing === "sleep" && !skill) ||
        (focus !== "stay" && focus !== "listen" && focus !== "glance")) return;
    if (view.doing !== "sleep") safe.focus = focus;
  }
  if (target !== undefined) {
    if (!safe.skill || typeof target !== "string" || hd0SkillObject(safe.skill)?.id !== target) return;
    safe.target = target;
  }
  return Object.keys(safe).length ? safe : undefined;
}

export const hd0Nearby = (cue:unknown) => cue==="near" || cue==="beside";
const hd0PresenceCue = (op:unknown,cue:unknown) =>
  op==="near" ? hd0Nearby(cue)||cue==="room" : op==="call" ? hd0Nearby(cue)||cue==="voice" :
  op==="visit" ? cue==="arrival" : op==="serve" && hd0Nearby(cue);

const localMask = (mask:unknown):mask is number => integer(mask,1,2**hd0Local.length-1);
export const isHD0Witness = (value:unknown):value is string =>
  typeof value==="string" && /^[a-f0-9]{32}$/.test(value);
export const isHD0Sky = (value:unknown):value is string =>
  typeof value==="string" && ["clear","cloudy","rain","snow","fog","storm"].includes(value);

// Upper bound for an unsolicited offer, never a grant. Only the physical
// executor can establish stability, hands free or an invited side embrace.
export const hd0TouchLimit = (seat:unknown,reading:boolean) =>
  !reading && (seat==="sofa" || seat==="away") ? "all" : "gentle";

// Only explicit busy withdraws the menu. Calls carry no ambient field.
export function hd0PresenceMenu({ambient,touch,localV2}:{ambient?:unknown;touch?:unknown;localV2?:unknown}) {
  if (ambient===false) return {local:[],touches:[]};
  const local=localMask(localV2) ? hd0Local.filter((_,i)=>localV2 & (1<<i)).map(d=>d.id) : [];
  const touches=touch==="all" ? ["hug","pat","kiss"] : touch==="gentle" ? ["pat","kiss"] : [];
  return {local,touches};
}

type Wishes=Pick<Presence,"sharing"|"available">;

// A shared visit carries availability in ambient (false means busy).
// Without sharing, only an available listener sends receive.
export function roomReport(scene:{
  revision:number; cue:"near"|"beside"|"room"; visitor?:Pick<HD0Scene,"seat"|"activity">;
  roomActivity?:HD0VisitorActivity; allowSky?:true; touch?:"gentle"|"all"; localV2?:number;
},wishes:Wishes) {
  const packet:Record<string,unknown>={op:"near",...scene};
  if (scene.cue==="room" || scene.visitor) {
    if (wishes.sharing) packet.ambient=wishes.available;
    else if (wishes.available) packet.receive=true;
  }
  return {packet,presence:presenceAt(packet,wishes)};
}

/** Only a witnessed object write supplies prior; it can narrow, never renew, the offer. */
export function roomPresence(packet:Record<string,unknown>,prior?:Presence):Presence {
  const {ambient,receive}=packet;
  return presenceAt(packet,{sharing:typeof ambient==="boolean",available:ambient===true || receive===true},prior);
}

function presenceAt(packet:Record<string,unknown>,{sharing,available}:Wishes,prior?:Presence):Presence {
  const {cue,visitor}=packet;
  const near=hd0Nearby(cue);
  const seat=near && contactRecord(visitor) && typeof visitor.seat==="string" ? visitor.seat : undefined;
  const spot=seat ? `${cue}:${seat}` : String(cue);
  if (prior) {
    const free=sharing && available;
    return {...prior,spot,available:free && prior.available,
      allows:free && spot===prior.spot ? prior.allows : []};
  }
  const observed=cue==="room" || !!seat;
  const {local,touches}=hd0PresenceMenu(packet);
  return {
    at:near ? "near" : "room",
    spot,
    sharing:observed && sharing,
    available:observed && available,
    allows:seat ? [...local,...touches] : [],
  };
}

// The direct port admits the same data properties as a JSON object, never
// inherited, hidden or computed capabilities that disappear across a process.
function contactRecord(x:unknown):x is Record<string,unknown> {
  if (!x || typeof x!=="object" || Array.isArray(x)) return false;
  const proto=Object.getPrototypeOf(x);
  return (proto===null || proto===Object.prototype) && Reflect.ownKeys(x).every(k=>{
    const d=Object.getOwnPropertyDescriptor(x,k)!;
    return typeof k==="string" && d.enumerable && "value" in d;
  });
}

// A write may carry the same observation as a heartbeat but no offer of
// motor rights, camera or weather. Explicit busy is still an observation.
function hd0ContactFields(x:Record<string,unknown>,sky:unknown) {
  const {op,cue,ambient,roomActivity,touch,localV2}=x;
  if (op==="near" && cue==="room") {
    if (typeof ambient!=="boolean") return;
    return {ambient,...(isHD0VisitorActivity(roomActivity)?{roomActivity}:{})};
  }
  if (!hd0Nearby(cue) || !contactRecord(x.visitor)) return {};
  const {seat,activity}=x.visitor;
  if (typeof seat!=="string" || !["sofa","desk","bed","away"].includes(seat) ||
      !isHD0VisitorActivity(activity)) return {};
  const fields:Record<string,unknown>={visitor:{seat,activity}};
  if (op==="serve") return typeof ambient==="boolean" ? {...fields,ambient} : undefined;
  if (op==="near" && x.receive===true && !("ambient" in x)) fields.receive=true;
  if (op==="near" && typeof ambient==="boolean") {
    fields.ambient=ambient;
    if (ambient && isHD0Sky(sky)) fields.sky=sky;
  }
  if (localMask(localV2)) fields.localV2=localV2;
  if (touch==="gentle" || touch===hd0TouchLimit(seat,activity==="read")) fields.touch=touch;
  return fields;
}

/** One Room packet on either transport. Only the page boundary consumes a
 * confirmation and binds the client. A browser cannot supply weather.
 * The receiving port rejects anything outside the packet, never downgrades it. */
export function readHD0Contact(input:unknown,page?:{client:string}) {
  if (!contactRecord(input)) return;
  const {op,revision,cue,serial,skill,bite,seat,kind,id}=input;
  const presence=op==="visit" || op==="call" || op==="near";
  const client=page ? page.client : input.client;
  if (typeof client!=="string" || !/^[a-f0-9-]{36}$/.test(client) ||
      ("client" in input && input.client!==client) || !integer(revision,0,Number.MAX_SAFE_INTEGER)) return;
  const packet:Record<string,unknown>={op,client,revision};
  if (op==="house" || op==="serve") {
    const skills=op==="serve" ? hd0Shared : hd0House;
    if (!integer(serial,0,Number.MAX_SAFE_INTEGER) ||
        !(op==="house" && skill==="break_activity") && !skills.some(d=>d.id===skill)) return;
    Object.assign(packet,{serial,skill});
    if ("bite" in input) {
      if (op!=="serve" || skill!=="meal" || !integer(bite,1,4)) return;
      packet.bite=bite;
    }
  } else if (op==="seated") {
    if ((seat!=="sofaInner" && seat!=="sofaWindow") || typeof kind!=="string" ||
        !["read","listen","sit","tea"].includes(kind)) return;
    Object.assign(packet,{seat,kind});
  } else if (op==="gone") {
    if (input.depart===true) packet.depart=true;
  } else if (op==="shown" || op==="spoken") {
    if (!integer(id,1,Number.MAX_SAFE_INTEGER)) return;
    packet.id=id;
  } else if (presence) {
    if (page && op!=="near" && input.confirm!==true) return;
  } else return;

  if (presence || op==="serve" && "cue" in input) {
    if (!hd0PresenceCue(op,cue)) return;
    const fields=hd0ContactFields(input,page ? undefined : input.sky);
    if (!fields || op==="serve" && !("ambient" in fields)) return;
    Object.assign(packet,{cue},fields);
  }
  if ("receive" in input && packet.receive!==true) return;
  // Echo only on a contemporaneous nearby write. The actor alone can
  // match the identity; a well-formed value is not an authorization.
  if ("witness" in input) {
    if (op!=="serve" || !packet.visitor || !isHD0Witness(input.witness)) return;
    packet.witness=input.witness;
  }
  if (!page || op==="serve" || op==="visit" || op==="house") {
    // An older page may announce its renderer on arrival. It is not a
    // contact capability and never enters the packet.
    const pageOnly=(k:string)=>page && op==="visit" && (k==="confirm" || k==="lens" && input.lens==="quad-v1");
    if (Object.keys(input).some(k=>!Object.hasOwn(packet,k) && !pageOnly(k))) return;
    if ("visitor" in packet && Object.keys(input.visitor as object).length!==2) return;
  }
  return packet;
}
