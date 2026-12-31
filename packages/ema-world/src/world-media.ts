type RecordLike=Record<string,unknown>;
const rec=(x:unknown):x is RecordLike=>!!x&&typeof x==="object"&&!Array.isArray(x);
const int=(x:unknown):x is number=>Number.isSafeInteger(x)&&Number(x)>0;
const key=(x:unknown):x is string=>typeof x==="string"&&/^[a-zA-Z][a-zA-Z\d_.:-]{0,47}$/.test(x);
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
