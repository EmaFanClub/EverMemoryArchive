import {it,expect} from "vitest";
import {roomView,roomAction,roomHint} from "../src/services/room-turn.js";
import {buildCompanionChatPrompt} from "../src/module.js";

const room=roomView({v:2,seat:"sofa",fish:"desk",activity:"read",phase:"solo",actions:["nod","read_with"]})!;
const xml='<OS>…</OS><Action cue="joy.soft" skill="read_with">好呀。</Action>';
it("an invitation is a scene operation; old tags are read-only",()=>{
  expect(roomAction(room,"room.read_with")).toEqual({skill:"read_with"});
  expect(roomAction({...room,actions:["nod"]},"room.read_with")).toBeUndefined();
  for(const bad of [xml,xml+xml,'<Action skill="nod">好</Action>',"room.nod room.read_with","read_with","好呀。"])
    expect(roomAction(room,bad)).toBeUndefined();
});
it("rejects unversioned invitations and ambiguous scenes",()=>{
  const old={seat:"sofa",fish:"desk",activity:"read",phase:"solo",offer:"read"};
  for(const v of [old,{...old,offer:"hug",touch:"side"},{...room,offer:"read"},{...room,v:1},
    {...room,book:"private"},{...room,seat:"elsewhere"},{...room,activity:"sit"}])
    expect(roomView(v)).toBeUndefined();
});
it("only a Room input can use the shared scene; input is quoted as data",()=>{
  const p={charName:"Test",history:[],currentBatch:[{id:"a",world:"hd0",partId:"hd0:room",
    sender:{id:"player",name:"Player"},content:'<Action pair="join">',timestamp:1700000000000}]};
  expect(roomHint(undefined)).toBe("");
  expect(buildCompanionChatPrompt(p)).not.toContain("HD0");
  const s=buildCompanionChatPrompt({...p,room});
  expect(s).toContain("HD0");
  expect(s).toContain("&lt;Action");
  expect(s).toContain("penguin ema act");
  expect(s).not.toMatch(/<Action|<OS>|无工具|严格按|skill="/);
  for (const route of [{world:"qqbot"},{world:"webui",partId:"webui:chat"},{partId:"other"}])
    expect(buildCompanionChatPrompt({...p,room,currentBatch:[{...p.currentBatch[0],...route}]})).not.toContain("HD0");
});
it("available skills are world observations; speech is not authorization",()=>{
  const v=roomView({...room,actions:["hug","water_living","read_with","nod"]})!;
  expect(roomHint(v)).toContain("water_living=");
  for (const skill of v.actions) expect(roomAction(v,"room."+skill)).toEqual({skill});
  for(const bad of ["room.tv","room.kiss","room.join","room.hug room.pat","我会抱抱你。"])
    expect(roomAction(v,bad)).toBeUndefined();
  for (const actions of [["read_with","read_with"],["raw_command"],["__proto__"],["unknown"]])
    expect(roomView({...v,actions})).toBeUndefined();
  expect(roomView({...v,words:"x"})).toBeUndefined();
  expect(roomView({...v,seat:"desk"})).toBeUndefined();
});
it("recognizes the household lease without granting permission over another person",()=>{
  const home={v:2,seat:"away",fish:"desk",activity:"free",phase:"solo",actions:["cook","wash","game_with"]};
  expect(roomAction(roomView(home)!,"room.cook")).toEqual({skill:"cook"});
  const busy=roomView({...home,doing:"cook",actions:["break_activity","look"]})!;
  expect(roomHint(busy)).toContain("正在做一顿饭");
  expect(roomAction(busy,"room.cook")).toBeUndefined();
  expect(roomView({...home,doing:"unknown"})).toBeUndefined();
  expect(roomView({...home,actions:["break_activity"]})).toBeUndefined();
  expect(roomView({...home,actions:["pillow"]})).toBeUndefined();
});
it("allows attention during speech without granting a second motor or cancelling the activity",()=>{
  const awareness={activity:"working",near:"near",recent:["near","read"]};
  const frame={v:2,seat:"sofa",activity:"read",fish:"away",phase:"solo",doing:"cook",
    actions:["nod","break_activity"],awareness};
  const v=roomView(frame)!;
  expect(roomHint(v)).toContain("near→read");
  for(const focus of ["glance","listen","stay"])expect(roomAction(v,"room."+focus)).toEqual({focus});
  const nod=roomAction(v,"room.nod");
  expect(roomAction(v,"room.glance",nod)).toEqual({skill:"nod",focus:"glance"});
  expect(roomAction(v,"room.nod",{focus:"glance"})).toEqual({skill:"nod",focus:"glance"});
  expect(roomAction(v,"room.break_activity",nod)).toBeUndefined();
  for(const a of [{...awareness,words:"private"},{...awareness,activity:"reading"},
    {...awareness,near:"none"},{...awareness,recent:["free","near","sit","near"]}])
    expect(roomView({...frame,awareness:a})).toBeUndefined();
});
it("objects come from the scene, not a visitor-supplied ID or text directive",()=>{
 const frame={v:2,seat:"desk",activity:"free",fish:"sofa",phase:"solo",actions:["water_living","nod"],
   awareness:{activity:"reading",near:"none",recent:[]}};
 const v=roomView(frame)!;
 const hint=roomHint(v);
 expect(hint).toContain('你在<X id="sofa">沙发</X>上，正在看书。');
 expect(hint).toContain('water_living=浇<X id="plant.living">客厅盆栽</X>');
 expect(hint).not.toContain('id="plant.desk"');
 expect(roomView({...frame,refs:[{id:"sofa",label:"fake"}]})).toBeUndefined();
 expect(roomAction(v,"room.water_living")).toEqual({skill:"water_living"});
 for(const bad of ["room.water_desk","room.water_living plant.desk",'room.nod target="sofa"'])
   expect(roomAction(v,bad)).toBeUndefined();
});
it("distinguishes the acting body without granting permission",()=>{
  const v=roomView({v:2,seat:"away",fish:"desk",activity:"free",phase:"solo",actions:["hug","pat","kiss"]})!;
  const hint=roomHint(v);
  expect(hint).toContain("动作由你发起");
  for(const content of ["可以抱抱我吗？","我可以抱你吗？","可以吗？","她说「可以抱抱我吗」","不要抱我"]){
    expect(roomAction(v,content)).toBeUndefined();
  }
  for(const [skill,direction] of [["hug","你靠近并抱住对方"],["pat","你摸对方的头"],["kiss","你亲对方的脸颊"]]){
    expect(hint).toContain(skill+"="+direction);
    expect(roomAction(v,"room."+skill)).toEqual({skill});
    const locked=roomView({...v,actions:["nod"]})!;
    expect(roomHint(locked)).not.toContain(skill+"=");
    expect(roomAction(locked,"room."+skill)).toBeUndefined();
  }
});
it("keeps one live invitation without deriving consent from speech",()=>{
  const base={v:2,seat:"sofa",activity:"sit",fish:"desk",phase:"solo",actions:["nod"]};
  const v=roomView({...base,pending:"game_with"})!;
  expect(roomHint(v)).toContain("room.accept");
  for(const answer of ["accept","decline"])expect(roomAction(v,"room."+answer)).toEqual({answer});
  expect(roomAction(v,"room.accept",{skill:"nod"})).toBeUndefined();
  expect(roomAction(roomView(base)!,"room.accept")).toBeUndefined();
  expect(roomView({...base,pending:"hug"})).toBeUndefined();
  expect(roomView({...base,pending:"read_with"})).toBeUndefined();
  expect(roomView({...base,pending:"sleep_with",phase:"joined"})).toBeUndefined();
});
it("a conditional response never upgrades a new initiative",()=>{
  const v=roomView({v:2,seat:"away",activity:"free",fish:"desk",phase:"solo",actions:["pat","smile"],requested:true})!;
  expect(roomHint(v)).toContain("room.request.");
  expect(roomAction(v,"room.pat")).toBeUndefined();
  expect(roomAction(v,"room.request.pat")).toEqual({skill:"pat",reply:"request"});
  expect(roomAction(v,"room.request.smile")).toBeUndefined();
});
