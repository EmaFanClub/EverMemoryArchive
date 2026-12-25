import {it, expect} from "vitest";
import {reviewTrajectory,reviewTag,type TrajectoryFact,type ReviewSource} from "../src/cognition/trajectory-review.js";

const t=Date.parse("2026-08-07T15:58:00Z")/1000;
const scope={actor:"someone",space:"private:owner",now:t+7200,days:30,timeZone:"Asia/Shanghai"};
const fact=(turn:number,offset:number,more:Partial<TrajectoryFact>={}):TrajectoryFact=>({
  turn,at:t+offset,result:"applied",action:"walk",situation:"outdoors",menu:["walk","read"],...more
});
const src=(facts:TrajectoryFact[],world="park"):ReviewSource=>({...scope,world,catalog:["walk","read","post"],facts});
it("groups independent findings by civil days across worlds; repetition or another actor never establishes interest",()=>{
  const a=fact(1,0);
  const x=reviewTrajectory([{...src([a,a,fact(2,1),fact(3,2),fact(4,240)]),
    observations:[{turn:1,topic:"植物绘画"},{turn:3,topic:"耳机"}]},
    {...src([fact(1,300)],"museum"),observations:[{turn:1,topic:"植物绘画"}]},
    {...src([fact(7,800)]),space:"group",observations:[{turn:7,topic:"耳机"}]},
    {...src([fact(8,900)]),actor:"other",observations:[{turn:8,topic:"耳机"}]}],scope);
  expect(x.turns).toBe(5);
  expect(x.interests.map(g=>[g.label,g.days,g.count])).toEqual([["植物绘画",2,2]]);
  expect(x.routines.map(g=>g.last.action)).toEqual(["walk"]);
  expect(reviewTrajectory([{...src([a,fact(2,300)]),observations:[1,2].map(turn=>({turn,topic:"耳机"}))}],
    {...scope,timeZone:"UTC"}).interests).toEqual([]);
});
it("a failure, a denied but registered operation and an unlisted intention are three different things",()=>{
  const a={...src([fact(1,0,{result:"failed"}),fact(2,1),fact(3,2),fact(4,3)]),
    observations:[{turn:2,desire:{label:"邮寄",skill:"post"}},{turn:3,desire:{label:"种树",skill:"plant"}},
                  {turn:4,desire:{label:"休假"}}]};
  expect(reviewTrajectory([a],scope).gaps.map(g=>g.kind)).toEqual(["unresolved","unlisted","registered"]);
  expect(reviewTrajectory([{...a,catalog:["post","plant"]}],scope).gaps[1].kind).toBe("registered");
});
it("compares actual earlier choices, never requests a counterfactual from the actor",()=>{
  const history=[fact(1,-1500),fact(2,-320),fact(3,0,{feeling:true})];
  const p={ref:3,effect:"echo",action:"read"} as const;
  const rows=[...history,fact(4,200,p),fact(5,300,{...p,result:"cancelled"}),
    fact(6,400,{...p,effect:"offered"}),fact(7,500,{...p,menu:["read"]}),
    fact(8,600,{...p,situation:"indoors"}),fact(9,700,{...p,effect:"release"}),fact(10,800,{...p,ref:24}),
    fact(11,900,{...p,ref:2}),fact(12,1000,{...p,result:"started"})];
  const got=reviewTrajectory([src(rows)],scope);
  expect(got.links.map(x=>x.kind)).toEqual(["echo","release","echo","echo","offered","echo","contrast"]);
  expect(got.links.at(-1)).toMatchObject({yesterday:true,from:{turn:3},to:{turn:4},matched:[{turn:2},{turn:1}]});
  expect(got.unresolvedReferences).toBe(2);
  const other=reviewTrajectory([src(history),src([{...rows[3],refWorld:"park"}],"library")],scope);
  expect(other.links[0].kind).toBe("echo");
  expect(reviewTrajectory([src(rows.slice(1,5))],scope).links.some(x=>x.kind==="contrast")).toBe(false);
});
it("never attributes yesterday's events to the time of a later reflection",()=>{
  const x=reviewTrajectory([src([fact(1,250,{feeling:true,experiencedAt:t}),fact(2,600,{effect:"echo",ref:1})])],scope);
  expect(x.links[0]).toMatchObject({experienceDay:"2026-08-07",yesterday:true});
});
it("private fields, expired facts, ambiguous duplicate ids and future turns are not evidence",()=>{
  const a=fact(1,0), b=fact(2,1);
  const result=reviewTrajectory([src([a,b,{...b,action:"read"},fact(3,-91*86400),fact(4,7201)])],scope);
  expect(result.turns).toBe(1);
  for(const s of ["a@b","www", "１２３","abc\n123","很多字很多字很多字很多字很多字","<tag>",null])
    expect(reviewTag(s)).toBeUndefined();
  expect(()=>reviewTrajectory([],{...scope,days:91})).toThrow();
});

it("connects only named choices to their own receipts, not proximity, wishes or an available menu",()=>{
  const x={goalSource:1,goalAction:"read"} as const;
  const reach={ref:4,source:1};
  const before=fact(1,0,{course:{...x,goal:"formed",...reach,change:"formed"}});
  const wait=fact(2,1,{course:{...x,goal:"blocked",...reach,change:"wait"}});
  const attempt=fact(3,2,{course:{...x,goal:"possible",...reach,change:"attempt",channel:"voice"}});
  const unrelated=fact(4,3,{action:"read",result:"completed"});
  const uncommitted=fact(5,4,{encounter:true,course:{...x,goal:"attempted"}});
  const last=fact(6,5,{action:"read",result:"cancelled",course:{...x,goal:"chosen"}});
  const rows=[before,wait,attempt,unrelated,uncommitted,last];
  const snapshot=JSON.stringify(rows);
  const report=reviewTrajectory([src([...rows].reverse()),src(rows)],scope);
  expect(JSON.stringify(rows)).toBe(snapshot);
  expect(report.intentions.map(t=>t.steps.map(s=>s.step))).toEqual([
    ["formed","blocked","possible","attempted","chosen"],["formed","wait","attempt"],
  ]);
  const [a,b]=report.intentions;
  expect(a.steps.at(-1)).toMatchObject({turn:6,result:"cancelled"});
  expect(b.steps.at(-1)).toMatchObject({turn:3,result:"unconfirmed"});
  expect(report.unmatched).toBe(0);
  expect(reviewTrajectory([src([before]),src([last],"elsewhere")],scope).unmatched).toBe(1);
  const dropped=fact(2,1,{course:{...x,goal:"dropped"}});
  const late=reviewTrajectory([src([before,dropped,last])],scope);
  expect(late.unmatched).toBe(1);
  expect(late.intentions.find(t=>t.kind==="activity")?.steps.at(-1)?.step).toBe("dropped");
});

it("keeps replacements separate and treats a missing origin or a conflicting attempt as unknown",()=>{
  const first=fact(1,0,{course:{goalSource:1,goal:"formed",goalAction:"read",change:"formed",source:1,ref:1}});
  const second=fact(2,1,{course:{goalSource:2,goal:"formed",goalAction:"post",goalReplaces:1,
    change:"replaced",ref:2,source:2,replaces:1}});
  const corrupt=fact(3,2,{course:{goalSource:2,goal:"chosen",goalAction:"read",change:"attempt",ref:1,source:2}});
  const result=reviewTrajectory([src([first,second,corrupt])],scope);
  expect(result.intentions).toHaveLength(4);
  expect(result.intentions.filter(t=>t.source===1).map(t=>t.steps.at(-1)?.step)).toEqual(["superseded","superseded"]);
  expect(result.unmatched).toBe(2);
  const unrelated={...src([first]),actor:"elsewhere"};
  expect(reviewTrajectory([unrelated,src([corrupt])],scope).intentions).toHaveLength(0);
  expect(reviewTrajectory([src([{...first,course:{...first.course,goalAction:"unregistered"}}])],scope)
    .intentions.map(t=>t.kind)).toEqual(["contact"]);
});

it("does not let a contextual encounter or a forged fresh contact finish an older intention",()=>{
  const contact={ref:7,source:1,change:"formed"} as const;
  const goal={goalSource:1,goalAction:"read"} as const;
  const rows=[
    fact(1,0,{course:{...contact,...goal,goal:"formed"}}),
    fact(2,300,{encounter:true,action:"read",result:"completed",
      course:{...contact,...goal,goal:"chosen"}}),
    fact(3,310,{encounter:true,course:{...contact,change:"attempt",channel:"outside",delivery:"sent"}}),
    fact(4,320,{action:"read",course:{...goal,goal:"chosen"}}),
    fact(5,330,{course:{source:5,ref:8,change:"unavailable"}})
  ];
  const result=reviewTrajectory([src(rows)],scope);
  expect(result.unmatched).toBe(2);
  expect(result.intentions.map(t=>t.steps.map(s=>s.step))).toEqual([
    ["unavailable"],["formed","chosen"],["formed","attempt"],
  ]);
  expect(result.intentions[2].steps.at(-1)?.result).toBe("sent");
  expect(result.routines.map(r=>[r.label,r.count])).toEqual([["park/walk",2]]);
});
