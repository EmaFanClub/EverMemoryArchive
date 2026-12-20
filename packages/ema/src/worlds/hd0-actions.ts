/** Portable HD0 vocabulary. This is metadata, not an executor or a grant.
 * No player words, asset paths, arbitrary targets, command strings or scripts. */
import type { ActionDefinition, WorldFact, WorldObjectRef } from "../world-actions.js";
const family = (group:string, labels:Record<string,string>):ActionDefinition[] =>
  Object.entries(labels).map(([id,label])=>Object.freeze({id,group,label}));

export const hd0Personal = Object.freeze(family("life",{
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
export const hd0Plants = Object.freeze(["living","balcony","desk","shelf"].flatMap((pot,i)=>{
  const name=["客厅","阳台","书桌","书架"][i];
  return family("plant",{["check_"+pot]:"检查"+name+"盆栽",["water_"+pot]:"浇"+name+"盆栽",["wipe_"+pot]:"擦"+name+"叶片"});
}));
export const hd0Objects = Object.freeze(family("fixture",{
  curtain_open:"拉开窗帘",curtain_close:"拉上窗帘",curtain_auto:"窗帘随天光",
  lamp_dim:"调暗阅读灯",lamp_bright:"调亮阅读灯",lamp_off:"关阅读灯",
}));
export const hd0Local = Object.freeze([...hd0Places,...hd0Objects,...hd0Plants]);
// localV2 was shipped as a bitset. Keep its ordering frozen; portable actions
// use identifiers instead. Joint actions can only REQUEST owner participation.
export const hd0House = Object.freeze([...hd0Objects,...hd0Plants,...family("house",{
  water_break:"去喝一杯水",night_on:"开自己的床头灯",night_off:"关自己的床头灯",
  cook:"做一顿饭",meal:"吃已备好的饭",clear:"收拾餐具",laundry:"晾晒衣物",collect:"收干衣物",
  wash:"洗漱",shower:"淋浴",sleep:"上床睡觉",music:"听一面唱片（虚拟）",climate:"开房间空调",
  climate_off:"关房间空调",game:"自己玩游戏",brew:"为自己泡茶",drink:"喝泡好的茶",
  refill:"给对方刚喝过的茶杯续茶（只添茶，不代喝）",
})]);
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
export function hd0Book(id:unknown):WorldObjectRef|undefined {
  if(typeof id==="number"&&Number.isInteger(id)&&id>=0&&id<=10)return {id:"book."+id,label:"实体书"};
  return undefined;
}
type Visitor={seat?:unknown;activity?:unknown};
type Habitat={at?:unknown;hand?:unknown;near?:readonly {id:number;zone:string;canTake:boolean}[]};
type LifeView={current?:string;contact?:unknown;roomActivity?:unknown;visitor?:Visitor;habitat?:Habitat;home?:{nowDoing?:string|null}};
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
export function hd0LifeFacts(q:LifeView):WorldFact[] {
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
export function matchesHD0Target(s:LifeView,skill:string,target:unknown,index?:number,to?:string):boolean {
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
const stageIds=new Set(hd0Stage.map(d=>d.id));
export function readHD0Scene(input:unknown):HD0Scene|undefined {
  if(!input || typeof input!=="object"||Array.isArray(input))return;
  const o=input as HD0Scene;
  const seats=["bed","sofa","desk","away"];
  const busy=o.doing!==undefined;
  if(busy&&!hd0House.some(d=>d.id===o.doing))return;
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
    !Array.isArray(o.actions)||o.actions.length>stageIds.size||new Set(o.actions).size!==o.actions.length)return;
  for(const id of o.actions){
    if(!stageIds.has(id))return;
    if(id==="break_activity"){
      if(!busy||o.phase==="interrupted")return;
      continue;
    }
    if(busy&&(!hd0Gestures.some(x=>x.id===id)||o.doing==="sleep"))return;
    if(hd0Company.some(x=>x.id===id)&&(o.phase!=="solo"||id==="pillow"&&o.seat!=="sofa"))return;
    if(hd0House.some(x=>x.id===id)&&o.phase!=="solo"&&!(id==="refill"&&o.phase==="joined"))return;
    if(hd0Gestures.some(x=>x.id===id))continue;
    if(["blocked","interrupted"].includes(o.phase))return;
    if(id==="leave"){if(!["joined","joining"].includes(o.phase))return;continue;}
    if(o.phase==="joining")return;
    if((id==="hug"&&(o.seat==="desk"||o.seat==="bed"||o.activity==="read"&&o.seat!=="sofa"))||
       (Object.hasOwn(hd0Join,id)&&(o.seat!=="sofa"||o.phase!=="solo"))||
       (id==="read_with"&&o.activity!=="read")||(id==="listen_with"&&o.activity!=="listen"))return;
  }
  return {v:2,seat:o.seat,fish:o.fish,activity:o.activity,phase:o.phase,actions:[...o.actions],...(busy?{doing:o.doing}:{}),
    ...(a?{awareness:{activity:a.activity,near:a.near,recent:[...a.recent]}}:{})};
}
