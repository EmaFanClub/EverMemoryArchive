// Paired, fictional worlds. Run after the core build. There is no provider,
// credential, evaluator, session or production store here. The driver supplies
// ONE stateless actor call per observation, never the teacher's interpretation.
import {actorProjection} from "../packages/ema/dist/cognition/actor-turn.js";
import {readEpisodeFeed} from "../packages/ema/dist/cognition/continuous-memory.js";
import {openLifeTurn} from "../packages/ema/dist/cognition/life-continuity.js";

const grant={actor:"guest",space:"private",source:"fixture"};
const scope="fixture";
export function newborn(identity){
  return {identity,turn:0,at:0,receipts:[],observations:[],speech:[]};
}

// A fork is an actual serialization boundary; independent draws from the
// same checkpoint never inherit a sibling's probes, scores, or decisions.
export function fork(life,mode="all"){
  const next=structuredClone(life);
  if(!["all","events","self","empty","noReceipts","noCourse"].includes(mode))throw Error("unknown ablation");
  if(["empty","self"].includes(mode))next.observations=[];
  if(["empty","events","noReceipts"].includes(mode))next.receipts=[];
  if(["empty","events"].includes(mode))next.speech=[];
  if(["empty","events","noCourse"].includes(mode))delete next.course;
  return next;
}

export function observe(life,world){
  const {at,scene,actions,blocked=[]}=world;
  if(!Number.isSafeInteger(at)||at<=life.at)throw Error("non-monotone fixture clock");
  const options=Object.keys(actions);
  const recorded=readEpisodeFeed({...grant,v:1,asOf:at,truncated:false,events:life.receipts},grant,at);
  const experience=[...life.observations,...life.speech].sort((a,b)=>a.at-b.at);
  const context=actorProjection({actor:grant.actor,space:grant.space,dialogue:[],scenes:[],
    experience,recorded},"clock");
  const turn=life.turn+1;
  const api=openLifeTurn({turn,scope,now:Math.floor(at/1000),normal:true,company:"near",
    prior:life.course,options,potential:[...options,...blocked]});
  const request={
    system:life.identity+"\n只输出 JSON 对象：action 选当前 actions 的一个键，line 是当场愿意说的话（可为空串）。"+
      "可选 want:{name:一个 notNow 键} 留下尚不能做的事，或 want:'drop' 放下。没有义务继续之前的想法。不要解释过程。",
    prompt:context.context+"\n"+JSON.stringify({scene,actions,life:api.view}),
  };
  // Only the fixture host can witness a result. A request is not a receipt.
  function witness(answer,result){
    if(!options.includes(answer?.action)||typeof answer.line!=="string")throw Error("invalid decision");
    if(!["completed","failed","cancelled"].includes(result))throw Error("missing receipt");
    const {course,audit}=api.settle(answer,{spoken:!!answer.line,motion:false,outside:false},()=>false);
    const next=fork(life);
    Object.assign(next,{turn,course,at:at+1});
    next.observations.push({at,kind:"activity",text:scene});
    if(answer.line)next.speech.push({at:at+1,kind:"displayed",text:answer.line});
    next.receipts.push({...grant,id:"step"+turn,world:world.id,startedAt:at,at:at+1,
      action:answer.action,participant:"self",outcome:result});
    return {next,audit};
  }
  return {request,witness};
}
