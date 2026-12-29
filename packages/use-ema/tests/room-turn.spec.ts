import {it,expect} from "vitest";
import {roomView,roomWorld,roomHint,type RoomMotion,type RoomView} from "../src/services/room-turn.js";
import {buildCompanionChatPrompt} from "../src/module.js";

function scene(view:RoomView) {
  let motion:RoomMotion|undefined;
  const motors:RoomMotion[]=[];
  const room=roomWorld(view,()=>motion,(m,motor)=>{motion=m;if(motor)motors.push(m)});
  return {
    motors,
    describe:()=>room(undefined,{},()=>{}) as {verbs:string[];description:string},
    inspect:(object?:string)=>room("inspect",object===undefined?{}:{object},()=>{}),
    act(action:string,args:Record<string,unknown>={}){
      const result=room(action,args,()=>{});
      if (!result) return;
      expect(result).toEqual({stage:"queued"});
      return motion;
    }
  };
}

const room=roomView({v:2,seat:"sofa",fish:"desk",activity:"read",phase:"solo",actions:["nod","read_with"]})!;
const xml='<OS>…</OS><Action cue="joy.soft" skill="read_with">好呀。</Action>';
it("an invitation is a scene operation; old tags are read-only",()=>{
  expect(scene(room).act("read_with")).toEqual({skill:"read_with"});
  expect(scene({...room,actions:["nod"]}).act("read_with")).toBeUndefined();
  for(const bad of [xml,xml+xml,'<Action skill="nod">好</Action>',"room.nod room.read_with","room.read_with","好呀。"])
    expect(scene(room).act(bad)).toBeUndefined();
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
  expect(buildCompanionChatPrompt(p)).not.toContain("房间实况");
  const s=buildCompanionChatPrompt({...p,room});
  expect(s).toContain("房间实况");
  expect(s).toContain("&lt;Action");
  expect(s).not.toMatch(/HD0|penguin ema|room\.read_with|read_with=/);
  expect(s).not.toMatch(/<Action|<OS>|无工具|严格按|skill="/);
  for (const route of [{world:"qqbot"},{world:"webui",partId:"webui:chat"},{partId:"other"}])
    expect(buildCompanionChatPrompt({...p,room,currentBatch:[{...p.currentBatch[0],...route}]})).not.toContain("房间实况");
});
it("only an explicit query describes the verbs; speech is not authorization",()=>{
  const v=roomView({...room,actions:["hug","water_living","read_with","nod"]})!;
  expect(roomHint(v)).toBe(roomHint({...v,actions:[]}));
  const world=scene(v), {verbs,description}=world.describe();
  expect(verbs).toEqual(["read_with","nod"]);
  expect(description).toContain("inspect");
  expect(world.inspect("visitor")).toMatchObject({verbs:["hug"]});
  expect(world.inspect("plant.living")).toMatchObject({verbs:["water_living"]});
  expect(world.motors).toEqual([]);
  for (const skill of v.actions) expect(scene(v).act(skill)).toEqual({skill});
  for(const bad of ["room.tv","room.kiss","room.join","room.hug room.pat","我会抱抱你。"])
    expect(scene(v).act(bad)).toBeUndefined();
  for (const actions of [["read_with","read_with"],["raw_command"],["__proto__"],["unknown"]])
    expect(roomView({...v,actions})).toBeUndefined();
  expect(roomView({...v,words:"x"})).toBeUndefined();
  expect(roomView({...v,seat:"desk"})).toBeUndefined();
});
it("recognizes the household lease without granting permission over another person",()=>{
  const home={v:2,seat:"away",fish:"desk",activity:"free",phase:"solo",actions:["cook","wash","game_with"]};
  expect(scene(roomView(home)!).act("cook")).toEqual({skill:"cook"});
  const busy=roomView({...home,doing:"cook",actions:["break_activity","look"]})!;
  expect(roomHint(busy)).toContain("正在做一顿饭");
  expect(scene(busy).act("cook")).toBeUndefined();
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
  for(const focus of ["glance","listen","stay"]) expect(scene(v).act(focus)).toEqual({focus});
  const first=scene(v),second=scene(v);
  expect(first.act("nod")).toEqual({skill:"nod"});
  expect(first.act("glance")).toEqual({skill:"nod",focus:"glance"});
  expect(first.act("break_activity")).toBeUndefined();
  expect(second.act("glance")).toEqual({focus:"glance"});
  expect(second.act("nod")).toEqual({skill:"nod",focus:"glance"});
  expect(first.describe().verbs).toEqual(["stay"]);
  expect(first.inspect("visitor")).toMatchObject({verbs:["glance","listen"]});
  expect(scene(v).act("listen",{object:"visitor"})).toEqual({focus:"listen"});
  expect(scene(v).act("glance",{object:"sofa"})).toBeUndefined();
  expect(scene(v).act("stay",{object:"visitor"})).toBeUndefined();
  expect(first.motors).toEqual([{skill:"nod"}]);
  expect(second.motors).toEqual([{skill:"nod",focus:"glance"}]);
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
 expect(scene(v).describe().verbs).toEqual(["nod","stay"]);
 expect(scene(v).inspect("plant.living")).toMatchObject({id:"plant.living",label:"客厅盆栽",verbs:["water_living"]});
 expect(hint).not.toContain('id="plant.desk"');
 expect(roomView({...frame,refs:[{id:"sofa",label:"fake"}]})).toBeUndefined();
 expect(scene(v).act("water_living")).toEqual({skill:"water_living"});
 expect(scene(v).act("water_living",{object:"plant.living"})).toEqual({skill:"water_living",target:"plant.living"});
 for (const args of [{object:"plant.desk"},{target:"plant.living"},{object:42},{text:"nod"}])
   expect(scene(v).act("water_living",args)).toBeUndefined();
 expect(scene(v).act("nod",{object:"sofa"})).toBeUndefined();
 for(const bad of ["room.water_desk","room.water_living plant.desk",'room.nod target="sofa"'])
   expect(scene(v).act(bad)).toBeUndefined();
});
it("shares inspect and move with other rooms without inventing object state or extra destinations",()=>{
  const v=roomView({v:2,seat:"away",fish:"sofa",activity:"free",phase:"solo",
    actions:["lamp_dim","brew","desk","stand"]})!;
  const world=scene(v);
  expect(world.describe().verbs).toEqual(["stand"]);
  expect(world.inspect()).toMatchObject({objects:expect.arrayContaining([
    {id:"sofa",label:"沙发"},{id:"lamp",label:"阅读灯"},{id:"desk",label:"书桌"},{id:"tea",label:"茶具"},
  ])});
  expect(world.inspect("lamp")).toMatchObject({verbs:["lamp_dim"]});
  expect(world.inspect("lamp")).not.toHaveProperty("state");
  expect(world.inspect("sofa")).toMatchObject({verbs:[]});
  expect(world.inspect("desk")).toMatchObject({verbs:["move"]});
  expect(world.inspect("shelf")).toBeUndefined();
  expect(world.inspect("visitor")).toBeUndefined();
  expect(world.motors).toEqual([]);
  for(const object of ["bed","sofaWindow","sofa","stand","lamp","",true,undefined])
    expect(world.act("move",{object})).toBeUndefined();
  expect(world.act("desk",{object:"desk"})).toBeUndefined();
  expect(world.act("desk")).toBeUndefined();
  expect(world.act("move",{object:"desk"})).toEqual({skill:"desk",target:"desk"});
  expect(world.inspect("desk")).toMatchObject({verbs:[]});
  expect(world.motors).toHaveLength(1);
  expect(scene(v).act("move",{object:"desk"})).toEqual({skill:"desk",target:"desk"});
});
it("distinguishes the acting body without granting permission",()=>{
  const v=roomView({v:2,seat:"away",fish:"desk",activity:"free",phase:"solo",actions:["hug","pat","kiss"]})!;
  const hint=roomHint(v);
  expect(hint).not.toMatch(/你靠近并抱住对方|你摸对方的头|你亲对方的脸颊/);
  expect(hint).toContain("双方明确同意");
  for(const content of ["可以抱抱我吗？","我可以抱你吗？","可以吗？","她说「可以抱抱我吗」","不要抱我"]){
    expect(scene(v).act(content)).toBeUndefined();
  }
  for(const [skill,direction] of [["hug","你靠近并抱住对方"],["pat","你摸对方的头"],["kiss","你亲对方的脸颊"]]){
    expect(scene(v).inspect("visitor")).toMatchObject({description:expect.stringContaining(direction)});
    expect(scene(v).act(skill)).toEqual({skill});
    expect(scene(v).act(skill,{object:"visitor"})).toEqual({skill});
    const locked=roomView({...v,actions:["nod"]})!;
    expect(scene(locked).act(skill)).toBeUndefined();
    expect(scene(locked).act(skill,{object:"visitor"})).toBeUndefined();
  }
});
it("keeps one live invitation without deriving consent from speech",()=>{
  const base={v:2,seat:"sofa",activity:"sit",fish:"desk",phase:"solo",actions:["nod"]};
  const v=roomView({...base,pending:"game_with"})!;
  expect(roomHint(v)).toContain("对方明确答应");
  expect(scene(v).describe().verbs).toContain("accept");
  expect(scene(v).describe().verbs).toContain("decline");
  expect(scene(v).act("accept")).toEqual({answer:"accept"});
  expect(scene(v).act("decline")).toEqual({answer:"decline"});
  expect(scene(v).act("accept",{object:"computer"})).toBeUndefined();
  const chosen=scene(v);
  expect(chosen.act("nod")).toEqual({skill:"nod"});
  expect(chosen.act("accept")).toBeUndefined();
  expect(scene(roomView(base)!).act("accept")).toBeUndefined();
  expect(roomView({...base,pending:"hug"})).toBeUndefined();
  expect(roomView({...base,pending:"read_with"})).toBeUndefined();
  expect(roomView({...base,pending:"sleep_with",phase:"joined"})).toBeUndefined();
});
it("a conditional response never upgrades a new initiative",()=>{
  const v=roomView({v:2,seat:"away",activity:"free",fish:"desk",phase:"solo",actions:["pat","smile"],requested:true})!;
  expect(roomHint(v)).toContain("本轮亲近仅限对方明确请求");
  expect(scene(v).inspect("visitor")).toMatchObject({verbs:["pat"],description:expect.stringContaining('args.reply="request"')});
  expect(scene(v).act("pat")).toBeUndefined();
  expect(scene(v).act("pat",{object:"visitor"})).toBeUndefined();
  expect(scene(v).act("pat",{object:"visitor",reply:"request"})).toEqual({skill:"pat",reply:"request"});
  expect(scene(v).act("smile",{object:"visitor"})).toBeUndefined();
  expect(scene(v).act("pat",{reply:"request"})).toEqual({skill:"pat",reply:"request"});
  expect(scene(v).act("smile",{reply:"request"})).toBeUndefined();
});

it("rechecks the scene even after describing it and never queues a revoked action",()=>{
  const v=roomView(room)!;
  const act=roomWorld(v,()=>undefined,()=>{throw Error("unexpected motion")});
  expect(act(undefined,{},()=>{})).toMatchObject({verbs:v.actions});
  expect(()=>act("nod",{},()=>{throw Error("expired")})).toThrow("expired");
  v.actions=[];
  expect(act("nod",{},()=>{})).toBeUndefined();
  expect(act(undefined,{},()=>{})).toMatchObject({verbs:[]});

  const live=roomView({...room,actions:["nod"],awareness:{activity:"reading",near:"near",recent:["near","read"]}})!;
  const turn=scene(live);
  expect(turn.act("nod")).toEqual({skill:"nod"});
  expect(turn.inspect("visitor")).toMatchObject({verbs:["glance","listen"]});
  live.actions=[];
  const visitor=turn.inspect("visitor") as {verbs:string[]}|undefined;
  expect([...(visitor?.verbs??[]),...turn.describe().verbs]).toEqual([]);
  for(const focus of ["glance","listen","stay"]) expect(turn.act(focus)).toBeUndefined();
  expect(turn.motors).toEqual([{skill:"nod"}]);
});
