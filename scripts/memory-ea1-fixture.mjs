// EA1: deterministic synthetic inputs and source IDs only. No model, storage or retrieval code.
import { createHash } from "node:crypto";
import assert from "node:assert/strict";

const hash=x=>createHash("sha256").update(JSON.stringify(x),"utf8").digest("hex");
const now=Date.parse("2026-12-01T12:00:00Z"), cap=31783, count=3600;
const audience={world:"gather",channel:"gather:room"};
const stops=["鹿鸣","映水","石塔","金湾","野马","曲塘","海平","钟阁","青瓷","半山","落羽","凌云","双叶","棋盘","八角","石池","银杏","兰亭"];
const hubs=stops.map((_,i)=>2389+31*i);

// [case, timeline, incoming text, overrides, required IDs, misleading IDs, optional history?, guard?]
const definitions=[
  ["u1","month","核对海雾节入场凭证。",[
    [3238,"丹青","海雾节入口由鸥尾栈负责核验。"],
    [2051,"公孙","鸥尾栈只认薄荷色腕带。"]],[3238,2051],[]],
  ["u2","month","Trace Linenwake shipping details.",[
    [3224,"Rin","The Linenwake sample travels as cargo Pomegranate."],
    [3195,"Lea","Pomegranate clears customs at Dover."]],[3224,3195],[]],
  ["u3","month","帮忙确认松针社集合地点。",[
    [3596,"葡萄","松针社今晚借用林鹊剧场。"],
    [1826,"青柳","林鹊剧场入口在缆车旁。"]],[3596,1826],[]],
  ["u4","month","Locate Thistledown volunteers.",[
    [2141,"Ned","Project Thistledown calls its field team the Velvet Otters."],
    [1755,"Ann","Velvet Otters meet behind Alder Pier."]],[2141,1755],[]],
  ["u5","month","敲定雁声排练时刻。",[
    [2140,"星波","雁声排练归紫檀组安排。"],
    [2141,"茗兰","紫檀组改至周五正午，周三取消。"],
    [1630,"茗兰","紫檀组定在周三凌晨。"]],[2140,2141],[],[1630]],
  ["u6","month","Confirm Sablekite delivery preference.",[
    [3231,"Jim","Sablekite bookings belong to Devon Rose, our glassblower."],
    [2410,"Devon Rose","Devon Rose, glassblower: send parcels by rail."],
    [2720,"Devon Rose","Devon Rose, potter: send parcels by courier."]],[3231,2410],[2720]],
  ["u7","mixed","青雀联赛队服领取指引。",[
    [3598,"石桥","青雀联赛队服交给楠溪总站。"],
    [1911,"清明","楠溪总站办理窗口移至四楼。"],
    ...stops.map((name,i)=>[hubs[i],"车务",name+"总站临时换到南侧窗口办理。"])],[3598,1911],hubs],
  ["u8","older","Map Velvetroad festivities.",[
    [3213,"Kay","The Velvetroad parade uses circuit Honeycomb."],
    [1771,"Guy","Honeycomb starts beside Norwood Church."]],[3213,1771],[]],
  ["v1","month","留意杏壳市集的摊位费。",[
    [3234,"阮玉","杏壳市集的摊位费一律是四十元。"]],[3234],[]],
  ["v2","older","Please check Rainfold sign-up dates.",[
    [2239,"Tani","Registration for Rainfold opens on Monday morning."],
    [2005,"Edel","Please check the sign-up dates for badminton practice."]],[2239],[2005]],
  ["w1","month","晚霞缆桥通车典礼还有多久？",[
    [2320,"若水","海螺馆周日举办茶话会。"],
    [3248,"清野","下星期才调整班表。"]],[],[]],
  ["w2","month","Does Islandcraft dancer Rae need a ferry ticket?",[
    [3201,"Rae","The Islandcraft violinist Rae needs a tram pass."],
    [2427,"Rae","The Falconridge dancer Rae visits by ferry."]],[],[3201,2427]],
  ["x1","month","鹭歌合唱团寄件地址。",[
    [3232,"薛丰","鹭歌合唱团委托青枫坊代收。"],
    [158,"季平","青枫坊设在紫兰街十二号。"]],[3232,158],[],[],"rows"],
  ["x2","month","Verify Wavelark boarding information.",[
    [3231,"Ellis","Wavelark passengers follow the Cypress route."],
    [2020,"Clay","Cypress leaves from bay seven."]],[3231,2020],[],[],"bytes"],
];

// Frozen bilingual background; use the same ordering for every arm.
const names=["Luca","Hana","Nico","Suri","Pavel","Cleo","Ida","Zoe","Dara","Maks","Uma","Lara","Milo","Kira","Anya",
  "Eva","Inez"];
const verbs=["swept beneath","wiped clean","inspected","took a photo of","walked past","restored","tidied up",
  "polished","brushed off","dusted","measured","sketched","fixed"];
const objects=["the piano bench","the marble seat","a round mirror","the bamboo shelf","an iron railing",
  "the flower pot","the oak cupboard","a coffee table","a wooden chair","the tile floor","the rear counter"];
const times=["before breakfast","after lunch","before closing","during a break","at sunrise","late at night",
  "early this morning","this afternoon","while on duty","after tea","at dawn","during cleanup",
  "before dinner","after supper","just now","after the rain","before recess","at lunchtime","one afternoon"];
const places=["走廊","门廊","客厅","中庭","主楼","内院","阳台","阅览室","庭院","天井","前厅","楼梯间","会客室"];
const items=["壁灯","挂钟","书架","钢琴","镜框","扶手","地毯","窗台","盆栽","茶几","画框"];
const chores=["打扫卫生","核查物资","拍照留念","整理杂物","收拾行李","完成交接","准备下班","例行巡视","放好椅子","休息片刻","等候换班","迎接客人","擦洗桌面","打开窗户","通风换气",
  "登记访客","清洁地面","收好工具","结束工作"];
const endings=[" Nobody else was in the room at that point."," A colleague went out for a quick snack.",
  " The rest of the crew stayed downstairs."," Afterwards everyone sat by the fireplace.",
  " A cold breeze drifted through the doorway."," Nearby I heard someone tuning a piano.",
  " Outside, two puppies slept in the shade."," One person was reading by the stairwell.",
  " I was nearby hanging up my coat to dry."];

function filler(i) {
  const j=(i*3731+527)%46189, p=Math.floor(j/17)%13, q=Math.floor(j/221)%11, r=Math.floor(j/2431)%19;
  return i%2 ? names[j%17]+"刚在"+places[p]+chores[r]+"，顺便擦掉了"+items[q]+"上积攒了好几天的灰尘。"
    : names[j%17]+" "+verbs[p]+" "+objects[q]+" "+times[r]+"."+endings[(j+i)%9];
}

function build([label,phase,query,edits]) {
  const rows=new Map(edits.map(([i,s,t])=>[i,[s,t]]));
  function item(i,name,text,at) {
    return {id:label+":"+i,at:new Date(at).toISOString(),...audience,role:"user",actorTurn:i+1,
      speaker:"player",senderId:name==="Rae"||name==="Devon Rose"?"p"+i:"person-"+name,senderName:name,text};
  }
  const day=phase==="month"?22:phase==="older"?61:55, minutes=phase==="mixed"?15:6;
  const messages=Array.from({length:count},(_,i)=>{
    const t=i>=count-8 ? now-(count-i)*60000 : now-day*86400000+i*minutes*60000;
    const base=label==="x2"&&i>=2220&&i<2700 ? Array.from({length:8},(_,k)=>filler(i+4009*k)).join(" ") : filler(i);
    const [s,w]=rows.get(i)??["Mika",base];
    return item(i,s,w,t);
  });
  return {log:{personaId:"memento",agentId:"memento",messages},input:item(count,"Marin",query,now)};
}

// These verbatim strings (including spelling and whitespace) are part of the original commitment.
// The offline reader is inert commitment data only. Never evaluate it or pass it to a model.
const policy=[
  "EA1 2026-12-27; 670642e2; 14 matched traces/arm, no retuning/exclusions. Prefix-qualified source ID",
  "label:ownRawIndex, times UTC. Exact positions and text required. All history authorized, chronological;",
  "memory budget 31783, menu UTF8 16384, extra 2048 raw + 262144 bytes, original clipping and phase gates.",
  "First month via incoming body only; if no call, append actual utterance once, prepare older at",
  "submission, recollect on same saved state at +1s. Separate candidate-available (direct union visible",
  "numeric positions), first-in-reader (addresses or null context), and rendered cold / resumed (original",
  "direct union warm delta, no late). Ideal picker only after real directory sealed returns gold IDs",
  "actually shown, first-before-second; upper bound. Fixed blind reader defined verbatim, never sees gold.",
  "u1..8 two-record disjoint bridges, v1..2 single, w1..2 negative with no gold, x1..2 hard range sentinels",
  "excluded from positives. For positives require every gold in actual output; strict also no rendered",
  "non-gold additions except acceptable older context only if corrected. Explicit distractactor incidence",
  "separately in menus vs selected/added. Negative clean iff no added row; no-hit not evidence of",
  "understanding. Extra range zero violations; false bait in candidate not itself selection. Adoption",
  "screen vs B: bridge full-directory and oracle cold full gain >=1, no formerly full positive lost,",
  "budget/range and retained direct recent zero violations; no increased w false adds or explicit bait in",
  "blind rendered cold. Blind reader diagnostic only, no QA/semantic claims; no unpaired pooling."
].join(" ");
const readerText=String.raw`function reader(index,cue){
 const lines=index.split("\n").map(JSON.parse);
 function parts(t){
   const p=new Set();
   for(const w of t.toLowerCase().match(/[a-z]{4,}|[\p{Script=Han}]+/gu)??[]){
      if(/^[a-z]/.test(w)) p.add(w);
      else for(let i=1;i<w.length;i++) p.add(w.slice(i-1,i+1));
   }
   return p;
 }
 const docs=lines.map(([id,t,speaker,...b],order)=>({id,order,p:parts(b.join(" "))}));
 const df=new Map();
 for(const d of docs) for(const w of d.p) df.set(w,(df.get(w)??0)+1);
 function rank(terms,prev){
   const a=[];
   for(const d of docs) {
      if(d===prev||(prev&&d.id===null)) continue;
      let n=0;
      for(const t of terms) if(d.p.has(t)&&df.get(t)<=Math.max(3,docs.length*.10)) n+=t.length/(1+df.get(t));
      if(n>0) a.push([d,n]);
   }
   return a.sort((a,b)=>b[1]-a[1]||b[0].order-a[0].order)[0]?.[0];
 }
 const seed=rank(parts(cue));
 if(!seed) return [];
 return [seed,rank(seed.p,seed)].filter(d=>d&&d.id!==null).map(d=>d.id);
}`;

export function ea1() {
  const data=definitions.map(d=>[structuredClone(d),build(d)]);
  const sourceDigest=hash([policy,readerText.replaceAll("\r",""),now,audience,cap,data]);
  // Balanced by language, age of the second source and direct visibility of the first.
  const selected=data.filter(([[tag]])=>["u2","u3","u7","u8"].includes(tag));
  const inputs={version:"EA1.inputs.v1",now,audience:{...audience},cap,cases:selected.map(([,fixture])=>fixture)};
  const keys=selected.map(([[tag,,,,required,forbidden,optional=[]],{log}])=>{
    const source=ids=>ids.map(i=>log.messages[i].id);
    return {tag,required:source(required),optional:source(optional),forbidden:source(forbidden)};
  });
  const marks={version:"EA1.keys.v1",sourceDigest,keys};
  const hashes={all:sourceDigest,inputs:hash(inputs),marks:hash(marks)};
  assert.deepEqual(hashes,{
    all:"e25875b40300e93d724f07c2a86cb4270cffab629f77e8e7557cfa85710f525f",
    inputs:"cc0a608450c7357de28022dac61b0ed5e2f4bbaad4d67bfffd92fb37f7b9a211",
    marks:"387d6e3f177d848fc79467247daf8ca5e63f8e69594e5742802a1ac7066ca96f",
  });
  return {data,inputs,marks,hashes};
}

if (import.meta.main) console.log(ea1().hashes);
