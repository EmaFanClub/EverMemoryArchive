import { expect, it } from "vitest";
import { actorEvidence } from "@prism-shadow/ema-cognition/evidence.js";
import { audienceScope } from "@prism-shadow/ema-world/settings.js";
import { actorHistory } from "../src/cognition/dialogue.js";
import { actorProjection } from "../src/cognition/projection.js";
import { localRecollection } from "../src/cognition/memory-association.js";

const now=Date.parse("2026-10-10T12:00:00Z"), actor="river";
const here={world:"studio-club",channel:"studio-club:blue"};
type Line=[text:string, senderId?:string, senderName?:string, route?:typeof here];

function archive(history:Line[]) {
  const messages=history.map(([text,senderId="a",senderName="Noa",route=here],i)=>({
    ...route,text,senderId,senderName,role:"user",speaker:"guest",actorTurn:i+1,
    at:new Date(now-10*86400000+i*60000).toISOString(),
  }));
  return actorEvidence({personaId:actor,messages},actor,now,here);
}

function pick(history:Line[], focus:string, visible=0, prior?:number[]) {
  return localRecollection(archive(history),focus,visible,prior)?.picks.map(p=>p.index)??[];
}

function projected(history:Line[], focus:string, latest:Line=["刚刚到场。"]) {
  // Keep only the latest line in the ordinary window; earlier ones must be retrieved.
  const source=archive([...history,["x".repeat(32*1024)],latest]);
  const dialogue=actorHistory(source,actor,now,here);
  const direct=actorProjection({actor,dialogue,experience:[],scenes:[]},"message");
  expect(direct.visible).toBe(1);
  const {context}=direct.withRecall(localRecollection(source,focus,direct.visible));
  return JSON.parse(context.split("<ActorContext>")[1].split("</ActorContext>")[0]).dialogue as string[][];
}

it("connects distinct clues through more than one earlier exchange, not through a shared word",()=>{
  const log:Line[]=[
    ["The copper map was handed to Amber Wing."],
    ["The balcony overlooks the park."],
    ["Amber Wing recorded it in the Mallow Ledger."],
    ["Wing repairs start today.","b"],
    ["The Mallow Ledger is in cabinet five."],
  ];
  expect(pick(log,"copper map")).toEqual([0,2,4]);
  const rare:Line[]=[["The copper map goes to Calliope."],["Calliope signed the Amber Ledger.","b"],
    ["Amber Ledger moved upstairs.","c"],["The door squeaks."],["Lunch at two."]];
  expect(pick(rare,"copper map")).toEqual([0,1,2]);
  expect(pick([...rare,["Calliope sold the old piano."]],"copper map")).toEqual([0]);
  expect(pick([["Cartography at noon."]],"Art")).toEqual([]);
  expect(pick([["Copper maps on the balcony."],["No news."],["A piano on the balcony.","b"]],"Copper maps")).toEqual([0]);
});

it.each([
  ["copper map","The copper map went to Calliope.","Calliope signed the Amber Ledger.",
    "Amber Ledger arrived at the printer.","Calliope gave music lessons."],
  ["铜版画","铜版画送给雁翎。","雁翎把货物暂存在黑曜礼堂。",
    "黑曜礼堂转交给长老。","雁翎参加了别人的婚礼。"],
])("follows the independently supported branch, retaining both accounts in a genuine tie: %s",
  (focus,start,link,end,other)=>{
    const log:Line[]=[[start],[link,"b"],[end,"c"],[other,"d"],["Dinner"],["Tea"],["Lunch"],["Tickets"]];
    expect(pick(log,focus)).toEqual([0,1,2]);
    log[2]=["Lights out."];
    expect(pick(log,focus).sort()).toEqual([0,1,3]);
  });

it("keeps each namesake's actual words, speaker and origin in the projection",()=>{
  const route = {world:"group", channel:"group:x"};
  const pin = {world:route.world, channelId:route.channel, scope:"friends"};
  expect(audienceScope(route.world, route.channel, pin)).toBe("friends");
  expect(audienceScope("other", route.channel, pin)).toBeUndefined();
  expect(audienceScope("group", "group:y", pin)).toBe("group:y");
  const history:Line[]=[["南岸村的阿遥预订了蓝风铃。","a","阿遥"]];
  const west:Line=["西林村的阿遥预订了绿松石。","b","阿遥",{world:"qqbot",channel:"qqbot:off"}];
  const question="西林村的阿遥预订了什么？";
  const south=["2026-09-30T12:00Z studio-club","阿遥",history[0][0]];
  expect(projected(history,question)[0]).toEqual(south);
  expect(projected([...history,west],question).slice(0,2)).toEqual([
    south,["2026-09-30T12:01Z 别处:qqbot","阿遥",west[0]],
  ]);
  expect(pick(history,"南岸村的阿遥预订了什么？")).toEqual([0]);
  expect(pick(history,"昨天阿遥预订了什么？")).toEqual([0]);
  expect(pick(history,"我说的阿遥预订了什么？")).toEqual([0]);
});

it("preserves repeated statements at distinct times and by distinct witnesses",()=>{
  const claim="The pink parcel is here.";
  expect(projected([[claim],[claim],[claim,"b","Kira"]],"pink parcel").slice(0,3)).toEqual([
    ["2026-09-30T12:00Z studio-club","Noa",claim],["12:01","Noa",claim],["12:02","Kira",claim],
  ]);
});

it("shows the original plan before the visible update without deciding which is true",()=>{
  const first:Line=["白桦队在天鹅湾集合。"];
  const next:Line=["白桦队改到山顶，天鹅湾取消。","a","Renamed"];
  const ask="白桦队集合地点呢？";
  expect(pick([first,next],ask)).toEqual([0,1]);
  expect(projected([first],ask,next)).toEqual([
    ["2026-09-30T12:00Z studio-club","Noa",first[0]],["12:02","Renamed",next[0]],
  ]);
  expect(pick([first,next],"在天鹅湾集合时说了什么？",1)).toEqual([0]);
  expect(pick([first,[next[0],"b"]],ask,1)).toEqual([0]);
  expect(projected([["蓝桥工房的陶艺课，围裙在一楼的左柜。"]],"去蓝桥上课，哪里领围裙？",["蓝桥工房的陶艺课，签到在二楼的服务台。"])[0][2]).toContain("围裙在一楼的左柜");
});

it("makes room for a short recent correction among repeated closer matches",()=>{
  const old="The Mulberry workshop is in room 301.", newer="Mulberry cancelled.";
  const history:Line[]=Array.from({length:9},()=>[old]);
  const rows=projected([...history,[newer]],"Which room for the Mulberry workshop?");
  expect(rows.slice(-3)).toEqual([
    ["12:08","Noa",old],["12:09","Noa",newer],["12:11","Noa","刚刚到场。"],
  ]);
});

it("does not suppress an earlier plan because the update is past the actual cutoff",()=>{
  const old="白桦队在天鹅湾集合。", update="白桦队改到山顶，天鹅湾取消。";
  const messages=[old,"x".repeat(36000)+update].map((text,i)=>({
    ...here,text,role:"user",speaker:"guest",senderId:"a",actorTurn:i+1,
    at:new Date(now-10*86400000+i*1000).toISOString(),
  }));
  const source=actorEvidence({personaId:actor,messages},actor,now,here);
  const dialogue=actorHistory(source,actor,now,here);
  const view=actorProjection({actor,dialogue,experience:[],scenes:[]},"message");
  expect(view.visible).toBe(1);
  expect(view.context).not.toContain(update);
  const plan=localRecollection(source,"白桦队集合地点呢？",view.visible);
  expect(view.withRecall(plan).context).toContain(old);
});

it("rechecks only eligible predicted positions with current evidence, without searching another topic",()=>{
  const log:Line[]=[["Coral paper arrived."],["Cobalt ribbon arrived."]];
  expect(pick(log,"Cobalt ribbon",0,[0])).toEqual([]);
  expect(pick(log,"Coral paper",0,[0])).toEqual([0]);
  expect(pick(log,"Coral paper",2,[0])).toEqual([]);
  expect(pick(log,"Coral paper",0,[])).toEqual([]);
});

it("keeps the middle of a chain outside the model reader's small menu",()=>{
  const log:Line[]=Array.from({length:500},(_,i)=>["今日照常营业，提醒领取物品，第"+i+"号。"]);
  log[0]=["The copper map went to Calliope."];
  log[3]=["Calliope signed the Amber Ledger.","b"];
  log[7]=["The Amber Ledger moved to the reading room.","c"];
  log[9]=["Calliope music lessons begin at eight.","d"];
  expect(pick(log,"copper map",120)).toEqual([0,3,7]);
});

it("counts raw positions before the visible private pair, including gaps",()=>{
  function boundary(count:number) {
    const at=new Date(now).toISOString(), route={world:"hd0",channel:"hd0:room",actorTurn:count+1,at};
    const messages=[{...here,at,text:"Sundial",role:"user",actorTurn:1}, ...Array(count-1).fill(null),
      {...route,text:"这边",role:"user",speaker:"player",senderId:"player"},
      {...route,text:"好",role:"companion",speaker:actor}];
    const source=actorEvidence({personaId:actor,messages},actor,now,here);
    return localRecollection(source,"Sundial",1)?.picks.map(p=>p.index);
  }
  expect(boundary(2048)).toEqual([0]);
  expect(boundary(2049)).toBeUndefined();
});

it("charges the UTF-8 source and distinct query words before reading further back",()=>{
  // Two rows each pay 5 B for 'amber'; the older line costs another 5 B.
  const fill="🟠".repeat((256*1024-16)/4)+"x";
  expect(pick([["amber"],[fill]],"amber amber")).toEqual([0]);
  expect(pick([["amber"],[fill+"x"]],"amber amber")).toEqual([]);
});

it("keeps separate subjects in the same question even when one speaker reuses a phrase",()=>{
  const history:Line[]=[["夜班凭黄铜牌入场。"],["值日凭黄铜牌领工具。"]];
  expect(pick(history,"夜班和值日怎么分？",1)).toEqual([0]);
});

it("does not follow a shared footer into a record unrelated to the question",()=>{
  const footer="统一记录，按时归档。";
  expect(pick([["厨房器具已清点。"+footer],["灰蓝信封已签收。"+footer]],"灰蓝信封",1)).toEqual([]);
});
