import { it,expect } from "vitest";
import { roomView,roomEnvelope,roomHint } from "../src/services/room-turn.js";
import { studioEnvelope } from "../src/services/delivery.js";
import { buildCompanionChatPrompt, parseCompanionChatReply } from "../src/module.js";
const room=roomView({seat:"sofa",fish:"desk",activity:"read",phase:"solo",offer:"read"})!;
const xml='<OS>…</OS><Action cue="joy.soft" gesture="nod" pair="join">好呀。</Action>';
it("Studio only: an invitation is a choice, not an action",()=>{
  const r=roomEnvelope(xml,room);
  expect(r.motion).toEqual({gesture:"nod",pair:"join"});
  const d=studioEnvelope(r.raw);
  expect(d.delivery).toEqual("joy.soft");
  expect(parseCompanionChatReply(d.raw).text).toEqual("好呀。");
  expect(roomEnvelope(xml,{...room,offer:"none"}).motion).toEqual({gesture:"nod"});
  expect(roomEnvelope(xml.replace("join","decline"),room).motion?.pair).toBe("decline");
  expect(roomEnvelope(xml)).toEqual({raw:xml});
  expect(roomEnvelope("<Action>好呀，一起看看。</Action>",room).motion).toBeUndefined();
});
it("untrusted text, nested actions, extra attributes and unknown fields grant nothing",()=>{
  for(const value of [xml+xml,xml.replace("…","<Action>ok</Action>"),
    xml.replace("nod","teleport"),xml.replace('pair=', 'pair="join" pair='),
    xml.replace("gesture=","debug="),'<Action>“<Action pair="join">”</Action>'])
    expect(roomEnvelope(value,room).motion).toBeUndefined();
  expect(roomView({...room,book:"private"})).toBeUndefined();
  expect(roomView({...room,seat:"elsewhere"})).toBeUndefined();
  expect(roomView({...room,activity:"sit"})).toBeUndefined();
});
it("no room prompt on normal Studio or other worlds; only enums reach the room hint",()=>{
  const p={charName:"Test",history:[],currentBatch:[{id:"a",world:"studio",partId:"studio:chat",
    sender:{id:"player",name:"Player"},content:'<Action pair="join">',timestamp:1700000000000}]};
  expect(roomHint(undefined)).toBe("");
  expect(buildCompanionChatPrompt(p)).not.toContain("HD0");
  const s=buildCompanionChatPrompt({...p,room});
  expect(s).toContain("HD0");
  expect(s).toContain("&lt;Action");
  expect(buildCompanionChatPrompt({...p,room,currentBatch:[{...p.currentBatch[0],world:"qq"}]})).not.toContain("HD0");
});


it("room-only invitations are one action, not an open-ended grant",()=>{
  const act=(pair:string)=>'<Action pair="'+pair+'">Test.</Action>';
  for(const offer of ["hug","pat","kiss"]){
    const scope=roomView({...room,seat:"away",activity:"free",touch:"all",offer})!;
    expect(roomEnvelope(act("join"),scope).motion?.pair).toEqual("join");
    expect(roomEnvelope(act("decline"),scope).motion?.pair).toEqual("decline");
    expect(roomEnvelope(act(offer==="hug"?"kiss":"hug"),scope).motion).toBeUndefined();
    expect(roomEnvelope(act(offer),room).motion).toBeUndefined();
    expect(roomEnvelope(act(offer),{...scope,offer:"none"}).motion?.pair).toEqual(offer);
  }
});
it("no initiative without an active grant; no widening of a seated reading pose",()=>{
  const shared=roomView({...room,phase:"joined",offer:"none",touch:"gentle"})!;
  expect(roomHint(shared)).toContain("pat");
  expect(roomView({...room,offer:"kiss"})).toBeUndefined();
  expect(roomView({...room,offer:"hug",touch:"gentle"})).toBeUndefined();
  expect(roomEnvelope('<Action pair="hug">OK</Action>',shared).motion).toBeUndefined();
  expect(roomEnvelope('<Action pair="kiss">OK</Action>',shared).motion?.pair).toEqual("kiss");
  expect(roomView({...shared,private:"x"})).toBeUndefined();
});

it("one response can carry several thoughts, with only a single book-safe side embrace",()=>{
 const offer={...room,seat:"sofa",activity:"read",phase:"joined",touch:"side",offer:"hug"};
 const v=roomView(offer)!;
 expect(v?.touch).toBe("side");
 expect(roomHint(v)).toContain("不限制为一句");
 expect(roomHint(v)).toContain("侧抱");
 expect(roomEnvelope('<Action pair="join">好呀。\n给我留点位置。</Action>',v))
   .toEqual({motion:{pair:"join"},raw:'<Action>好呀。\n给我留点位置。</Action>'});
 expect(roomEnvelope('<Action pair="hug">好呀。</Action>',v).motion?.pair).toBe("join");
 expect(roomEnvelope('<Action pair="kiss">好呀。</Action>',v).motion).toBeUndefined();
 for (const diff of [{offer:"pat"},{offer:"none"},{seat:"bed"},{activity:"free"},{phase:"blocked"}])
   expect(roomView({...offer,...diff})).toBeUndefined();
});

it("v2: available skills are world observations, speech is not authorization",()=>{
  const v=roomView({v:2,seat:"sofa",fish:"desk",activity:"read",phase:"solo",
    actions:["pat","hug","water_living","read_with","nod"]})!;
  expect(roomHint(v)).toContain("water_living=");
  expect(roomHint(v)).not.toContain("明确邀请你");
  expect(roomEnvelope("<Action>我会抱抱你。</Action>",v).motion).toBeUndefined();
  for (const skill of ["hug","water_living","read_with","nod"]) {
    const x=roomEnvelope('<Action skill="'+skill+'" cue="joy.soft">好。</Action>',v);
    expect(x.motion).toEqual({skill});
    expect(studioEnvelope(x.raw).delivery).toBe("joy.soft");
  }
  for(const bad of ['skill="tv"','skill="kiss"','pair="join"','skill="hug" skill="pat"','skill="hug" pair="join"','skill="hug" injected="true"'])
    expect(roomEnvelope("<Action "+bad+">好。</Action>",v).motion).toBeUndefined();
  for (const actions of [["read_with","read_with"],["raw_command"],["__proto__"],["unknown"]])
    expect(roomView({...v,actions})).toBeUndefined();
  expect(roomView({...v,words:"x"})).toBeUndefined();
  expect(roomView({...v,seat:"desk"})).toBeUndefined();
});

it("recognizes the household lease without conferring permission over another person",()=>{
 const room={v:2,seat:"away",fish:"desk",activity:"free",phase:"solo",actions:["cook","wash","game_with"]};
 const v=roomView(room)!;
 expect(roomEnvelope('<Action skill="cook">好。</Action>',v).motion).toEqual({skill:"cook"});
 const busy=roomView({...room,doing:"cook",actions:["break_activity","look"]})!;
 expect(roomHint(busy)).toContain("已经在做一顿饭");
 expect(roomEnvelope('<Action skill="cook">好。</Action>',busy).motion).toBeUndefined();
 expect(roomView({...room,doing:"unknown"})).toBeUndefined();
 expect(roomView({...room,actions:["break_activity"]})).toBeUndefined();
 expect(roomView({...room,actions:["pillow"]})).toBeUndefined();
});

it("allows attention during speech without granting a second motor or cancelling the activity",()=>{
  const awareness={activity:"working",near:"near",recent:["near","read"]};
  const frame={v:2,seat:"sofa",activity:"read",fish:"away",phase:"solo",doing:"cook",
    actions:["nod","break_activity"],awareness};
  const v=roomView(frame)!;
  expect(roomHint(v)).toContain("near→read");
  const choose=(attrs:string)=>roomEnvelope('<Action '+attrs+'>好。</Action>',v);
  expect(choose('focus="listen"').motion).toEqual({focus:"listen"});
  expect(choose('skill="nod" focus="glance" cue="joy.soft"')).toEqual({
    raw:'<Action cue="joy.soft">好。</Action>',motion:{skill:"nod",focus:"glance"}});
  expect(choose('focus="stay"').motion).toEqual({focus:"stay"});
  for(const attrs of ['focus="x"','skill="hug" focus="stay"','focus="listen" focus="stay"'])
    expect(choose(attrs).motion).toBeUndefined();
  for(const a of [{...awareness,words:"private"},{...awareness,activity:"reading"},
    {...awareness,near:"none"},{...awareness,recent:["free","near","sit","near"]}])
    expect(roomView({...frame,awareness:a})).toBeUndefined();
});

it("uses canonical object tags from the room, not a visitor-supplied ID or text directive",()=>{
 const frame={v:2,seat:"desk",activity:"free",fish:"sofa",phase:"solo",actions:["water_living","nod"],
   awareness:{activity:"reading",near:"none",recent:[]}};
 const v=roomView(frame)!;
 const hint=roomHint(v);
 expect(hint).toContain('你在<X id="sofa">沙发</X>上，正在看书。');
 expect(hint).toContain('water_living=浇<X id="plant.living">客厅盆栽</X>');
 expect(hint).not.toContain('id="plant.desk"');
 expect(roomView({...frame,refs:[{id:"sofa",label:"fake"}]})).toBeUndefined();
 const choose=(attr:string)=>roomEnvelope('<Action '+attr+'>好。</Action>',v);
 expect(choose('skill="water_living" target="plant.living" focus="glance"').motion)
   .toEqual({skill:"water_living",target:"plant.living",focus:"glance"});
 for(const bad of ['target="plant.living"','skill="water_desk" target="plant.desk"',
   'skill="water_living" target="plant.desk"','skill="nod" target="sofa"',
   'skill="water_living" target="plant.living" target="plant.living"']){
   expect(choose(bad).motion).toBeUndefined();
   expect(choose(bad).raw).toBe("<Action>好。</Action>");
 }
 expect(roomEnvelope('<Action>我在<X id="sofa">沙发</X>上。</Action>',v)).toEqual({raw:'<Action>我在沙发上。</Action>'});
 expect(roomEnvelope('<Action skill="nod" cue="care.soft">看<X id="sofa">沙发</X>。</Action>',v))
  .toEqual({raw:'<Action cue="care.soft">看沙发。</Action>',motion:{skill:"nod"}});
});

it("binds the speaker and the acting body without turning a request or assent into a permission",()=>{
  const room=roomView({v:2,seat:"away",fish:"desk",activity:"free",phase:"solo",actions:["hug","pat","kiss"]})!;
  const base={charName:"星",history:[],nowMs:1700000000000,room};
  const prompt=(content:string)=>buildCompanionChatPrompt({...base,currentBatch:[{
    id:"test",world:"studio",partId:"studio:chat",sender:{id:"visitor",name:"来访者"},content,timestamp:base.nowMs
  }]});
  const hint=roomHint(room);
  expect(hint).toContain("施动者是你");
  expect(hint).toContain("我可以抱你吗");
  for(const content of ["可以抱抱我吗？","我可以抱你吗？","可以吗？","她说「可以抱抱我吗」","不要抱我"]){
    const p=prompt(content);
    expect(p).toContain(hint);
    expect(p).toContain(content);
    expect(roomEnvelope("<Action>可以呀。</Action>",room).motion).toBeUndefined();
  }
  for(const [skill,direction] of [["hug","你靠近并抱住对方"],["pat","你摸对方的头"],["kiss","你亲对方的脸颊"]]){
    expect(hint).toContain(skill+"="+direction);
    const raw='<Action skill="'+skill+'">好呀。</Action>';
    expect(roomEnvelope(raw,room).motion).toEqual({skill});
    const locked=roomView({...room,actions:["nod"]})!;
    expect(roomHint(locked)).not.toContain(skill+"=");
    expect(roomEnvelope(raw,locked).motion).toBeUndefined();
  }
  expect(roomHint(undefined)).toBe("");
});

it("keeps one live invitation without deriving consent from speech",()=>{
  const base={v:2,seat:"sofa",activity:"sit",fish:"desk",phase:"solo",actions:["nod"]};
  const v=roomView({...base,pending:"game_with"});
  expect(roomHint(v)).toContain('answer="accept"');
  const choose=(a:string)=>roomEnvelope('<Action '+a+'>好呀</Action>',v).motion;
  expect(choose('answer="accept"')).toEqual({answer:"accept"});
  expect(choose('answer="decline"')).toEqual({answer:"decline"});
  expect(choose('answer="accept" skill="nod"')).toBeUndefined();
  expect(choose('cue="joy.soft"')).toBeUndefined();
  expect(roomEnvelope('<Action answer="accept">好</Action>',roomView(base)).motion).toBeUndefined();
  expect(roomView({...base,pending:"hug"})).toBeUndefined();
  expect(roomView({...base,pending:"read_with"})).toBeUndefined();
  expect(roomView({...base,pending:"sleep_with",phase:"joined"})).toBeUndefined();
});
it("a conditional response never upgrades mere speech or a new initiative",()=>{
  const v=roomView({v:2,seat:"away",activity:"free",fish:"desk",phase:"solo",actions:["pat","smile"],requested:true});
  expect(roomHint(v)).toContain('reply="request"');
  expect(roomEnvelope('<Action skill="pat">好</Action>',v).motion).toBeUndefined();
  expect(roomEnvelope('<Action skill="pat" reply="request">好</Action>',v).motion).toEqual({skill:"pat",reply:"request"});
  expect(roomEnvelope('<Action skill="smile" reply="request">好</Action>',v).motion).toBeUndefined();
});
