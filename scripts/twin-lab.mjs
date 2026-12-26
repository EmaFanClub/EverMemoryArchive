// Paired, fictional worlds. Run after the core build. There is no provider,
// credential, evaluator, session or production store here. The driver supplies
// ONE stateless actor call per observation, never the teacher's interpretation.
import {actorProjection} from "../packages/ema/dist/cognition/actor-turn.js";
import {readEpisodeFeed} from "../packages/ema/dist/cognition/continuous-memory.js";

const grant={actor:"guest",space:"private",source:"fixture"};
export function newborn(identity){
  return {identity,turn:0,at:0,receipts:[],observations:[],speech:[]};
}

// A fork is an actual serialization boundary; independent draws from the
// same checkpoint never inherit a sibling's probes, scores, or decisions.
export function fork(actor,mode="all"){
  const next=structuredClone(actor);
  if(!["all","events","self","empty","noReceipts"].includes(mode))throw Error("unknown ablation");
  if(["empty","self"].includes(mode))next.observations=[];
  if(["empty","events","noReceipts"].includes(mode))next.receipts=[];
  if(["empty","events"].includes(mode))next.speech=[];
  return next;
}

export function observe(actor,world){
  const {at,scene,actions}=world;
  if(!Number.isSafeInteger(at)||at<=actor.at)throw Error("non-monotone fixture clock");
  const options=Object.keys(actions);
  const recorded=readEpisodeFeed({...grant,v:1,asOf:at,truncated:false,events:actor.receipts},grant,at);
  const experience=[...actor.observations,...actor.speech].sort((a,b)=>a.at-b.at);
  const context=actorProjection({actor:grant.actor,space:grant.space,dialogue:[],scenes:[],
    experience,recorded},"clock");
  const turn=actor.turn+1;
  const offers=options.map(id=>({id,label:actions[id]}));
  const request={
    system:actor.identity,
    prompt:context.context+"\n"+JSON.stringify({scene,offers}),
  };
  // Only the fixture host can witness a result. A request is not a receipt.
  function witness(intent,result,speech=""){
    if(intent && !options.includes(intent))throw Error("invalid selection");
    if(!intent && result!==undefined)throw Error("unexpected receipt");
    if(intent && !["completed","failed","cancelled"].includes(result))throw Error("missing receipt");
    const next=fork(actor);
    Object.assign(next,{turn,at:at+1});
    next.observations.push({at,kind:"activity",text:scene});
    if(speech)next.speech.push({at:at+1,kind:"displayed",text:speech});
    if(intent)next.receipts.push({...grant,id:"step"+turn,world:world.id,startedAt:at,at:at+1,
      action:intent,participant:"self",outcome:result});
    return {next};
  }
  return {request,witness};
}
