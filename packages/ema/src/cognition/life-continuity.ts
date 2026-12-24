/**
 * One actor's loose intentions, not a planner. No clock, network, room, text
 * classification, command strings or default social behaviour in this module.
 * Seconds everywhere. The host revalidates and commits after action success.
 */
type RecordLike=Record<string,unknown>;
const rec=(x:unknown):x is RecordLike=>!!x&&typeof x==="object"&&!Array.isArray(x);
const int=(x:unknown):x is number=>Number.isSafeInteger(x)&&Number(x)>0;
const key=(x:unknown):x is string=>typeof x==="string"&&/^[a-zA-Z][a-zA-Z\d_.:-]{0,47}$/.test(x);
const topic=(x:unknown):x is string=>typeof x==="string"&&/^\p{L}{2,14}$/u.test(x);
const kinds=["share","invite","company","ask"] as const;
type Kind=typeof kinds[number];
const kind=(x:unknown):x is Kind=>kinds.some(k=>k===x);
/** A World offers paths, never authority. Device ids belong to the provider,
 * not the model. Each snapshot is for a single actor, operation and revision.
 * A projection is neither an opened medium nor permission to perform an effect. */
export type Medium = {
 id:string; kind:"portable"|"station"; at?:string;
 provides:readonly string[]; needs:readonly string[]; alongside?:boolean;
};
export type WorldMediaSnapshot = {
 revision:number; at:string; operation:string; free:readonly string[];
 media:readonly Medium[];
 activities:readonly {id:string;attention:"free"|"shared"|"busy"}[];
};
export type AccessChoice = {
 revision:number; via:string; operation:string; action:string;
 from:string; at:string; attention:"foreground"|"alongside";
};
type AccessPath = {via:string;kind:Medium["kind"];at:string;with:string[]};
const keys=(v:unknown):v is string[]=>Array.isArray(v)&&v.length<=64&&v.every(key);

/** Intersect an existing grant with real interfaces, resources and activity
 * constraints. No sorting by preference, implicit device, retries or dispatch.
 * Provider MUST recheck this choice before opening and again before use. */
export function openWorldAccess(snapshot:WorldMediaSnapshot|undefined,granted:boolean,allowed:readonly string[]){
 const view:AccessPath[]=[];
 const chosen=new Map<string,Map<string,AccessChoice>>();
 const x=snapshot;
 if(granted===true&&x&&Array.isArray(allowed)&&Number.isSafeInteger(x.revision)&&x.revision>=0&&key(x.at)&&key(x.operation)
    &&keys(x.free)&&Array.isArray(x.media)&&x.media.length<=16&&Array.isArray(x.activities)&&x.activities.length<=64){
   const free=new Set(x.free);
   for(const m of x.media){
     if(!m||!key(m.id)||x.media.filter(v=>v?.id===m.id).length!==1||
        !keys(m.provides)||!m.provides.includes(x.operation)||!keys(m.needs)||!m.needs.every((k:string)=>free.has(k)))continue;
     if(m.kind==="station"){
       if(!key(m.at))continue;
     }else if(m.kind!=="portable"||(m.at!=null&&m.at!==x.at))continue;
     const at=m.at??x.at;
     const options=new Map<string,AccessChoice>();
     for(const a of x.activities){
       if(!a||!key(a.id)||!allowed.includes(a.id)||x.activities.filter(v=>v?.id===a.id).length!==1)continue;
       if(a.attention!=="free"&&!(a.attention==="shared"&&m.alongside===true&&at===x.at))continue;
       options.set(a.id,{revision:x.revision,operation:x.operation,via:m.id,action:a.id,from:x.at,at,
         attention:a.attention==="shared"?"alongside":"foreground"});
     }
     if(options.size){
       chosen.set(m.id,options);
       view.push({via:m.id,kind:m.kind,at,with:[...options.keys()]});
     }
   }
 }
 const choose=(via:unknown,action:unknown,to?:unknown):AccessChoice|undefined=>{
   if(!key(via)||!key(action))return;
   const step=chosen.get(via)?.get(action);
   return step&&(to==null||to===""||to===step.at)?{...step}:undefined;
 };
 return {view,choose};
}

/** Verify ordered, provider-produced facts before an effect. This is NOT an
 * auth token: the World independently checks its grant and delivery policy. */
export function accessReady(proof:unknown,operation:string,start:number,now:number):boolean {
 if(!rec(proof)||!rec(proof.choice)||!rec(proof.snapshot)||!int(start)||!int(now))return false;
 const {choice:c,snapshot:s,taken,opened,at,revision}=proof;
 if(!int(taken)||!int(opened)||!(start<taken&&taken<opened&&opened<now)
    ||!key(operation)||c.operation!==operation||c.at!==at||!Number.isSafeInteger(revision)
    ||typeof revision!=="number"||revision!==proof.openedRevision)return false;
 const match=openWorldAccess(s as WorldMediaSnapshot,true,key(c.action)?[c.action]:[]).choose(c.via,c.action);
 return !!match&&match.revision===c.revision&&match.from===c.from&&match.at===c.at
    &&match.operation===operation&&match.attention===c.attention&&revision>=match.revision;
}

type Thought={id:number;kind:Kind;theme:string;born:number;source:number};
type Aim={name:string;born:number;source?:number};
type Last={via?:string;opened?:boolean;id:number;at:number;result:"attempt"|"displayed"|"sent"|"uncertain"|"declined"|"cancelled"|"completed"};
export type LifeCourse={v:1;scope:string;seq:number;social?:Thought;goal?:Aim;last?:Last};
export type Company="unknown"|"away"|"occupied"|"present"|"near";
export type LifeFrame={
 scope:string;now:number;turn:number;prior?:unknown;company:Company;
 options:readonly string[]; potential:readonly string[]; normal:boolean;
 // A world can witness a meeting without offering a full scheduled turn.
 // It supplies neither a topic nor an obligation to contact the other actor.
 encounter?: boolean;
 // A verified, one-turn offer can let a new intention and its expression
 // coincide. This flag is capability data, never accepted from model output.
 opening?: boolean;
 destinations?:readonly string[]; canWriteOutside?:boolean|"anytime"; access?:WorldMediaSnapshot;
 // World supplies constraints, not preferred activities.
 durations?:Readonly<Record<string,number>>; obstacles?:Readonly<Record<string,string>>;
};
const own=(a:RecordLike,n:string)=>Object.keys(a).length===1&&Object.hasOwn(a,n);
export function readCourse(scope:string,now:number,raw:unknown):LifeCourse {
 if(!scope||scope.length>192||!int(now))throw Error("invalid life frame");
 const s:LifeCourse={scope,v:1,seq:0};
 if(!rec(raw)||raw.v!==1||raw.scope!==scope||!(raw.seq===0||int(raw.seq))||raw.seq>=2**48)return s;
 s.seq=raw.seq;
 const a=raw.social,g=raw.goal,last=raw.last;
 if(rec(a)&&int(a.id)&&a.id<=s.seq&&kind(a.kind)&&topic(a.theme)&&int(a.source)&&int(a.born)&&a.born<=now&&now-a.born<86400)
   s.social={id:a.id,kind:a.kind,theme:a.theme,born:a.born,source:a.source};
 if(rec(g)&&key(g.name)&&int(g.born)&&g.born<=now&&now-g.born<21600)s.goal={
    name:g.name,born:g.born,...(int(g.source)?{source:g.source}:{})};
 if(rec(last)&&int(last.at)&&int(last.id)&&last.id<=s.seq&&last.at<=now&&now-last.at<86400&&
   ["attempt","displayed","sent","uncertain","declined","cancelled","completed"].includes(String(last.result)))
   s.last={id:last.id,result:last.result as Last["result"],at:last.at,...(key(last.via)?{via:last.via,opened:last.opened===true}:{})};
 return s;
}

/** A world deadline is not the time she wants to think again. Do not extend
 * a recording or other finite work to fill the interval. No implicit alarm. */
export function activityClock(interval:number,span:number,after:unknown,minInterval=60){
 if(!int(interval)||!int(span)||!int(minInterval))throw Error("invalid activity clock");
 const duration=Math.min(interval,span);
 const delay=after==="finish"?Math.max(minInterval,duration):Math.max(minInterval,interval);
 return {duration,delay,quietFor:delay-duration};
}

/** These are eligibility conditions only. A delivery choice is never inferred
 * from a wish, idle state, display receipt, silence, or preferred activity. */
export function openLifeTurn(x:LifeFrame){
 if(!int(x.turn))throw Error("missing source turn");
 const base=readCourse(x.scope,x.now,x.prior);
 const canMeet=x.company==="present"||x.company==="near";
 const fresh=x.opening===true&&!base.social;
 const authorized=x.canWriteOutside==="anytime"?x.company!=="occupied":x.canWriteOutside===true&&x.company==="away";
 const access=openWorldAccess(x.access,x.normal&&authorized&&(!!base.social||fresh),x.options);
 const canPost=access.view.length>0;
 const available=new Set(x.options.filter(key));
 const blocked=[...new Set(x.potential.filter(k=>key(k)&&!available.has(k)))].slice(0,64);
 const social=base.social;
 const view={
   company:x.company,
   ...(social?{thought:{id:social.id,kind:social.kind,theme:social.theme,age:x.now-social.born}}:{}),
   ...(base.last?{last:{result:base.last.result,age:x.now-base.last.at,...(base.last.via?{via:base.last.via,opened:base.last.opened}:{} )}}:{}),
   ...(x.normal&&base.goal?{want:{name:base.goal.name,available:available.has(base.goal.name)}}:{}),
   ...(x.normal&&blocked.length?{notNow:blocked}:{}),
   ...(x.normal&&x.obstacles?{needs:x.obstacles}:{}),
   ...(x.normal&&x.destinations?.length?{seats:x.destinations}:{}),
   ...(canPost?{outside:true,media:access.view,...(fresh?{opening:true}:{})}:{}),
 };
 function settle(raw:RecordLike,proof:{spoken:boolean;motion:boolean;outside:boolean},safe:(s:string)=>boolean){
  const course:LifeCourse={...base};
  const audit:{change:string;ref?:number;source?:number;replaces?:number;delay?:number;duration?:number;channel?:string;
    goal?:string;goalAction?:string;goalSource?:number;goalReplaces?:number}=
    {change:social?"offered":"none",...(social?{ref:social.id,source:social.source}:{})};
  const a=raw.reach;
  const path=proof.outside===true&&!proof.spoken&&!proof.motion?access.choose(raw.via,raw.action,raw.to):undefined;
  let external=false;
  if(rec(a)){
   if(fresh&&canPost&&a.choose==="try"){
     audit.channel="outside";
     if(path&&own(a,"choose")){
       external=true;
       audit.change="attempt";audit.ref=++course.seq;audit.source=x.turn;
       course.last={id:course.seq,result:"attempt",at:x.now,via:path.via,opened:false};
     }else audit.change="unavailable";
   }else if((x.normal||(x.encounter===true&&canMeet))&&Object.keys(a).length===2&&kind(a.kind)&&topic(a.theme)&&safe(a.theme)&&
         (!social||a.theme!==social.theme||a.kind!==social.kind)){
     course.social={id:++course.seq,kind:a.kind,theme:a.theme,born:x.now,source:x.turn};
     audit.change=social?"replaced":"formed";audit.ref=course.seq;audit.source=x.turn;
     if(social)audit.replaces=social.source;
   }else if(social&&a.id===social.id&&Object.keys(a).length===2){
     if(a.choose==="drop"){delete course.social;audit.change="dropped";}
     else if(a.choose==="wait")audit.change="wait";
     else if(a.choose==="try"&&((canMeet&&(proof.spoken||proof.motion))||(canPost&&path))){
       external=!!path;
       audit.change="attempt";audit.channel=external?"outside":proof.spoken?"voice":"motion";
       course.last={id:social.id,result:"attempt",at:x.now,...(external&&path?{via:path.via,opened:false}:{})};
       delete course.social; // consume this attempt, never queue or redeliver
     }else audit.change="unavailable";
   }
  }
  if(x.normal){
   if(rec(raw.want)&&own(raw.want,"name")&&key(raw.want.name)&&blocked.includes(raw.want.name)){
     const prior=base.goal;
     const same=prior?.name===raw.want.name;
     course.goal={name:raw.want.name,born:x.now,source:(same&&prior?.source)||x.turn};
     audit.goal="formed";
     if(prior?.source&&!same)audit.goalReplaces=prior.source;
   }else if(base.goal&&raw.want==="drop"){delete course.goal;audit.goal="dropped";}
   else if(base.goal&&raw.action===base.goal.name&&available.has(base.goal.name)){
     delete course.goal;audit.goal="chosen";
   }else if(base.goal)audit.goal=available.has(base.goal.name)?"possible":"blocked";
   // Provenance belongs to the audit, never to the actor's menu. A legacy
   // goal with no source cannot be linked by matching the name or timestamp.
   const aim=course.goal??base.goal;
   if(audit.goal&&aim?.source){
     audit.goalSource=aim.source;
     audit.goalAction=aim.name;
   }
   const span=key(raw.action)?x.durations?.[raw.action]:undefined;
   if(int(span)&&int(raw.seconds)&&raw.seconds>=60&&raw.seconds<=43200){
     const clock=activityClock(raw.seconds,span,raw.after);
     audit.duration=clock.duration;audit.delay=clock.delay;
   }
  }
  return {course,audit,external,...(external&&path?{access:path}:{})};
 }
 return {view,settle};
}

/** The channel owner can waive presence and quiet hours, not the other
 * checks. Never manufacture a departure or change the observed company. */
export const contactHour = (hour:number,anytime?:boolean) => Number.isInteger(hour) && hour>=0 && hour<24 &&
  (anytime===true || hour>=9 && hour<22);
export function outboundOpportunity(p:{now:number;localHour:number;departed:number;lastAttempt:number;
  unique:boolean;available:boolean;active:boolean;normal:boolean;anytime?:boolean}){
 const away=p.active===false&&int(p.departed)&&p.now-p.departed>=300&&p.now-p.departed<86400;
 return p.normal===true&&p.unique===true&&p.available===true&&int(p.now)
   &&contactHour(p.localHour,p.anytime)&&(p.anytime===true||away)
   &&(p.lastAttempt===0||int(p.lastAttempt)&&p.now-p.lastAttempt>=86400);
}
