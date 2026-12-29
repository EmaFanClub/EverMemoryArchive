import { expect, it } from "vitest";
import { actorEvidence } from "../src/cognition/actor-memory.js";
import { actorHistory, actorProjection } from "../src/cognition/actor-turn.js";
import { localRecollection } from "../src/cognition/memory-association.js";

const now=Date.parse("2026-10-10T12:00:00Z"), actor="river";
const here={world:"studio-club",channel:"studio-club:blue"};
type Line=[text:string, senderId?:string, senderName?:string];

function pick(history:Line[], focus:string, visible=0, prior?:number[]) {
  const messages=history.map(([text,senderId="a",senderName="Noa"],i)=>({
    ...here,text,senderId,senderName,role:"user",speaker:"guest",actorTurn:i+1,
    at:new Date(now-10*86400000+i*1000).toISOString(),
  }));
  const source=actorEvidence({personaId:actor,messages},actor,now,here);
  return localRecollection(source,focus,visible,prior)?.picks.map(p=>p.index)??[];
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

it("does not identify people by a shared nickname or lose a second witness",()=>{
  const history:Line[]=[["南岸村的阿遥预订了蓝风铃。","a","阿遥"]];
  expect(pick(history,"西林村的阿遥预订了什么？")).toEqual([]);
  expect(pick(history,"南岸村的阿遥预订了什么？")).toEqual([0]);
  expect(pick(history,"昨天阿遥预订了什么？")).toEqual([0]);
  expect(pick(history,"我说的阿遥预订了什么？")).toEqual([0]);
  const claim="The pink parcel is here.";
  expect(pick([[claim],[claim],[claim,"b"]],"pink parcel")).toEqual([2,1]);
});

it("keeps an update with its context until that witness's new account is already visible",()=>{
  const first:Line=["白桦队在天鹅湾集合。"];
  const next:Line=["白桦队改到山顶，天鹅湾取消。","a","Renamed"];
  const ask="白桦队集合地点呢？";
  expect(pick([first,next],ask)).toEqual([0,1]);
  expect(pick([first,next],ask,1)).toEqual([]);
  expect(pick([first,next],"在天鹅湾集合时说了什么？",1)).toEqual([0]);
  expect(pick([first,[next[0],"b"]],ask,1)).toEqual([0]);
  expect(pick([first,["白桦队下月组织野餐。"]],ask)).toContain(0);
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
