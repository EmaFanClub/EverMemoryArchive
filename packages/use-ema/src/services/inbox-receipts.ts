import type { ActorPort, Actors } from "./actor-host.js";
import { useMedium } from "./text-world.js";
import { randomBytes, randomUUID } from "node:crypto";
import { constants, openSync, fstatSync, closeSync, existsSync, lstatSync, readFileSync, chmodSync, type Stats } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { contactGrant, escapeXml, remoteActivityHint, sharedRoute, type ContextPerception, type ContextSink, type EmaGlobalConfig, type EmaInput, type InboxAttention,
  type ActorBinding, type SharedRoute, type InboxBasis, type InboxEvent, type InboxMode,
} from "@prism-shadow/EverMemoryArchive";
import { boundActor, contactFor } from "./shared-turn.js";
export { routePosts } from "./shared-turn.js";
import { sanitizeSingleLineText } from "./persona-store.js";

type Target = {personaId:string;latestCfg:EmaGlobalConfig};
type Resolve = (world:string, preferred?:string)=>Target|null;
const TTL=30*86400_000;
const columns=["session","submitted","returned","posted"] as const;
const terminal=["failed","done","changed","unrouted"] as const;

// These are dispatch hints, not authorizations or inferences from message text.
// A transport may declare the intended audience in its normalized envelope.
// Only a pinned peer in the pinned channel can get the relationship boost.
export function priorityBasis(input:EmaInput,target:Target):InboxBasis {
  const m=input.metadata;
  if(m?.partyAudience==="member" || m?.audience==="other")return "ordinary";
  if(m?.partyAudience==="companion" || m?.audience==="reply")return "reply";
  if(input.sender.isOwner===true)return "owner";
  if(m?.audience==="direct" || m?.audience==="mention")return "direct";
  if(input.world==="qqbot" && (m?.eventType==="C2C_MESSAGE_CREATE" || m?.eventType==="GROUP_AT_MESSAGE_CREATE"))return "direct";
  const match=contactFor(input.world,input.partId,target.personaId,target.latestCfg);
  if(match?.people.includes(input.sender.id))return "contact";
  return "ordinary";
}

// A preference for this exchange, not a sender name or identity claim.
export function addressCue(name?:string) {
  const label=sanitizeSingleLineText(name ?? "");
  return label ? `\n这次交谈中，若要称呼对方，可以用「${escapeXml(label)}」。` : "";
}

// A group transport is not proof of a group conversation. Only the
// existing, independently pinned one-peer projection may supply this cue.
// It changes neither the recipient, source membership nor permission to post.
export function conversationCue(batch:readonly EmaInput[],paired:boolean,name?:string):string {
  if (!paired || !batch.length || batch.some(m=>m.metadata?.partyAudience==="member" ||
      m.metadata?.audience==="other"))return "";
  return "\n【收信环境】这是你和已绑定联系人的双人对话。对方自然说话也在跟你交谈，不需要点名或 @。"+
    "当轮 Message 是来信；GroupContext 只是先前的片段，别当作新消息逐条补回。是否回应、怎么回应由你决定。"+
    addressCue(name)+"\n";
}

function regular(st:Stats,max=Infinity){
  return st.isFile() && st.nlink===1 && st.size<=max &&
    (!process.getuid || (st.uid===process.getuid() && !(st.mode&0o077)));
}
export function modeFor(dir:string|undefined):InboxMode {
  if(dir)try{
    const p=join(dir,"inbox-mode.json");
    if(regular(lstatSync(p),64)){
      const v=JSON.parse(readFileSync(p,"utf8"));
      if(v.mode==="arrival"||v.mode==="balanced")return v.mode;
    }
  }catch{ /* unset */ }
  return "prompt";
}

/** One row per accepted input; no sender, route, source message ID, prompt,
 * raw content, generation, or skill parameters. Receipt keys never leave EMA. */
export function recordReceipt(dir:string, event:InboxEvent){
  const p=join(dir,"inbox.sqlite");
  if(existsSync(p)&&!regular(lstatSync(p)))return;
  let db:DatabaseSync|undefined;
  try {
    db=new DatabaseSync(p);
    chmodSync(p,0o600);
    db.exec("PRAGMA busy_timeout=50; PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS inbox ("+
      "ref TEXT PRIMARY KEY, queued INTEGER NOT NULL, mode TEXT NOT NULL, basis TEXT NOT NULL,"+
      "batched INTEGER, session INTEGER, submitted INTEGER, returned INTEGER, posted INTEGER,"+
      "closed INTEGER, stage TEXT NOT NULL, size INTEGER, attempts INTEGER NOT NULL DEFAULT 0);"+
      "CREATE INDEX IF NOT EXISTS inbox_queued ON inbox(queued); BEGIN IMMEDIATE;");
    db.prepare("DELETE FROM inbox WHERE queued<=?").run(event.at-TTL);
    if(event.queued>event.at-TTL){
      db.prepare("INSERT OR IGNORE INTO inbox(ref,queued,mode,basis,stage) VALUES(?,?,?,?,'queued')")
        .run(event.ref,event.queued,event.mode,event.basis);
      const stage=event.stage;
      const hasPhone=(stage==="batched"||stage==="phone") &&
        db.prepare("PRAGMA table_info(inbox)").all().some(x=>x.name==="phone");
      if(stage==="phone"){
        // Add the nullable column only on the first real interrupt. Never
        // relabel an old reply, or assume that a phone implies a delivery.
        if(!hasPhone)db.exec("ALTER TABLE inbox ADD COLUMN phone INTEGER");
        db.prepare("UPDATE inbox SET phone=? WHERE ref=? AND submitted IS NOT NULL AND phone IS NULL").run(event.at,event.ref);
      }else if(stage==="observed"){
        db.prepare("UPDATE inbox SET stage=? WHERE ref=? AND stage='queued'").run(stage,event.ref);
      }else if(stage==="superseded"){
        // An official envelope won the transport pairing. Its real input
        // records the turn; the provisional background row is redundant.
        db.prepare("DELETE FROM inbox WHERE ref=? AND stage IN ('queued','observed')").run(event.ref);
      }else if(stage==="included"){
        db.prepare("UPDATE inbox SET stage=?,submitted=? WHERE ref=? AND stage IN ('queued','observed')").run(stage,event.at,event.ref);
      }else if(stage==="contextReturned"||stage==="contextFailed"){
        db.prepare("UPDATE inbox SET stage=?,returned=?,closed=? WHERE ref=? AND stage IN ('queued','observed','included')")
          .run(stage,stage==="contextReturned"?event.at:null,event.at,event.ref);
      }else if(stage==="batched"){
        db.prepare("UPDATE inbox SET stage=?,size=?,attempts=attempts+1,batched=?,session=NULL,submitted=NULL,returned=NULL,closed=NULL"+
          (hasPhone?",phone=NULL":"")+" WHERE ref=?")
          .run(stage,event.count,event.at,event.ref);
      }else if(columns.some(k=>k===stage)){
        db.prepare("UPDATE inbox SET stage=?, "+stage+"=? WHERE ref=?").run(stage,event.at,event.ref);
      }else if(terminal.some(k=>k===stage)){
        db.prepare("UPDATE inbox SET stage=?,closed=? WHERE ref=? AND stage NOT IN ('changed','unrouted')")
          .run(stage,event.at,event.ref);
      }
    }
    db.exec("COMMIT");
  } finally {db?.close();}
}

export function sharedAccess(b:ActorBinding,route:SharedRoute,at?:number) {
  const g=examine(join(b.privateDir,"shared-access.json"),8192);
  return contactGrant(b,g,sharedRoute(route),at??Date.now());
}

// The World ID comes from the mounted host, not the event. Use only the
// already-approved one-peer route, including both identity namespaces. No
// synthetic EmaInput, extra schedule, self-activity, model call or reply.
export function contextSink(world:string, resolve:Resolve, personasDir:string, tracker:ContextPerception, actors?:Actors):ContextSink {
  return notice=>{
    if(notice.reason!=="reply-unavailable")return;
    const channel=notice.channel,sender=notice.sender;
    const check=()=>{
      const target=resolve(world);
      if(!target || target.latestCfg.personasDir!==personasDir)return;
      const actor=target.personaId;
      const route=contactFor(world,channel,actor,target.latestCfg);
      if(!route?.people.includes(sender))return;
      const b=boundActor(join(personasDir,actor),"default_project",actors);
      if(!b||b.persona!==actor||!regular(lstatSync(join(b.privateDir,"shared-access.json"))))return;
      const g=sharedAccess(b,route);
      return g && {dir:b.privateDir,actor,grant:[b.source,g.route,g.since].join(":")};
    };
    try {
      const bound=check();
      if(!bound)return;
      const {actor,dir}=bound;
      const event={ref:randomUUID(),actor,queued:Date.now(),basis:"contact" as const,mode:modeFor(dir),count:0};
      const valid=()=>{
        try {
          const current=check();
          return current?.actor===actor && current.dir===dir && current.grant===bound.grant;
        } catch { return false; }
      };
      const release=actors?.port(actor)?.notice(world,valid);
      const handle=tracker.capture({actor,world,channel},stage=>{
        if(stage==="included"||stage==="superseded")release?.();
        if(stage==="observed" || valid())recordReceipt(dir,{...event,at:Date.now(),stage});
      },valid);
      return {...handle,release};
    }catch{return;}
  };
}


function examine(file:string,max:number) {
  const fd=openSync(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
    if(!regular(fstatSync(fd),max))throw Error("untrusted");
    return JSON.parse(readFileSync(fd,"utf8"));
  }finally{closeSync(fd);}
}

// A device belongs to a live actor instance. A replacement, even at the same
// directory and with the same grant, cannot inherit a turn in progress.
type Turn = {scope:string; port:ActorPort; expires:number; phone?:()=>void};
type LiveBody = {
  v:number; source:string; space:string; actor:string; at:number;
  current:{activity?:unknown; sleep?:[number,number]; glance?:{begin:number; until:number; token:string; posted:number}};
  events?:{at:number; source?:string; kind:string}[];
  media?:("phone"|"computer")[];
  device?:{world:string; via:string; phase:string; begin:number; until:number};
};
export function residentBody(b:ActorBinding,actors?:Actors) {
  const port=actors?.port(b.persona);
  if(!port||port.directory!==b.directory||port.key!==b.key||port.source!==b.source)throw Error("actor unavailable");
  const snap=port.body() as LiveBody|undefined,now=Date.now();
  if(!snap||snap.v!==1||snap.source!==b.source||snap.space!==b.space||snap.actor!==b.persona||
     !Number.isSafeInteger(snap.at)||now-snap.at>120000||snap.at>now+1000)throw Error("stale body");
  return {snap,now,port};
}
export function responseAccess(resolve:Resolve,personasDir:string,actors?:Actors){
  const turns=new Map<string,Turn>();
  const key=(world:string,channel:string)=>JSON.stringify([world,channel]);
  const connected=new Set<string>();
  function inspect(world:string,channel:string){
    const target=resolve(world);
    if(!target||target.latestCfg.personasDir!==personasDir)throw Error("route unavailable");
    const actor=target.personaId;
    const b=boundActor(join(personasDir,actor),"default_project",actors);
    if(!b){
      if(connected.has(actor)||turns.has(key(world,channel))||
         (actors&&actors.status(actor).state!=="unmanaged"))throw Error("actor unavailable");
      return; // hosts without a resident retain their normal transport contract
    }
    connected.add(actor);
    const {snap,now,port}=residentBody(b,actors);
    if(b.persona!==actor||!snap.current)throw Error("stale body");
    const {sleep,glance}=snap.current;
    const awake=sleep===undefined;
    if(awake&&world!=="qqbot")return;
    if(!awake&&(!Array.isArray(sleep)||sleep.length!==2||!sleep.every(Number.isSafeInteger)||
        sleep[0]*1000>now||sleep[1]*1000<=now))throw Error("sleep transition");
    // An awake resident can use the ordinary transport. Sleep requires a live pairing.
    const route=contactFor(world,channel,actor,target.latestCfg);
    if(awake&&(!route||!existsSync(join(b.privateDir,"shared-access.json"))))return;
    if(!route)throw Error("unbound route");
    const g=sharedAccess(b,route,now);
    if(!g){
      if(awake)return;
      throw Error("unbound person");
    }
    const scope=JSON.stringify([g.route,g.since,...(sleep??[])]);
    if(awake){
      const media=snap.media?.filter(v=>v==="phone"||v==="computer")??[];
      return {awake:true as const,actor,port,route,media,device:snap.device,
        activity:snap.current.activity,observedAt:snap.at,
        since:g.since,routeKey:g.route,scope};
    }
    const recent=snap.events?.some(x=>
      x?.source==="bedside"&&x.kind==="activity"&&Number.isSafeInteger(x.at)&&
      x.at>=Math.max(g.since,sleep[0]*1000)&&x.at<=now);
    return {awake:false as const,actor,port,route,recent,scope,glance,device:snap.device};
  }
  function begin(actor:string,batch:readonly EmaInput[],phone:()=>void){
    const first=batch[0];
    const none={hint:"",canReply:true,close(){}};
    if(!first)return none;
    const {world,partId:channel}=first;
    try {
      const s=inspect(world,channel);
      if(!s||s.actor!==actor||!batch.every(m=>m.world===world&&m.partId===channel&&
        s.route.people.includes(m.sender.id)&&(m.metadata?.targetPersona===undefined||m.metadata.targetPersona===actor)&&
        m.metadata?.partyAudience!=="member"&&m.metadata?.audience!=="other"))return none;
      const k=key(world,channel);
      const turn={scope:s.scope,port:s.port,phone,expires:Date.now()+120000};
      turns.set(k,turn);
      const close=()=>{if(turns.get(k)===turn)turns.delete(k);};
      if(s.awake)return {hint:remoteActivityHint(s.activity,s.observedAt,Date.now()),canReply:s.media.length>0,close};
      const last=s.glance;
      const state=last&&last.until>Date.now()
        ? "你刚才短暂醒来拿起了手机。"+(last.posted?"刚才的回复已发出。":"还没有确认发送。")
        : (s.recent?"这段睡眠中，你之前曾短暂醒来拿起手机，随后放下继续睡了。":"")+"你在睡眠中，手机有新提醒。";
      return {hint:"\n【此刻的身体】"+state+"可以不回应。只有选择实际回复，才会先自动短暂醒来、在床上拿起手机再发；连续回复时沿用手里的手机。放下后继续原来的睡眠。这不是已经发送的凭据，不必解说动作，不向群里透露私下信息。\n",
        canReply:true,close};
    }catch{return {...none,canReply:false};}
  }
  function bind(world:string){
    function check(channel:string){
      const s=inspect(world,channel);
      const turn=turns.get(key(world,channel));
      if(!s){
        if(turn)throw Error("turn no longer bound");
        return;
      }
      if(!turn&&s.awake)return; // Other channels and authorized autonomous sends.
      if(!turn||turn.port!==s.port||turn.scope!==s.scope||turn.expires<=Date.now())throw Error("no live turn");
      return {...s,turn};
    }
    function available(channel:string){
      try{check(channel);return true;}catch{return false;}
    }
    async function prepare(channel:string,passive:boolean,via?:"phone"|"computer"){
      const s=check(channel);
      if(!s){
        if(via)throw Error("No device grant");
        return {valid:()=>!check(channel),posted(){}};
      }
      if(s.awake){
        if(!passive)throw Error("Device reply needs an open window");
        // Reuse a live device only if the World still offers it. Otherwise keep its order.
        const now=Date.now(), device=s.device;
        const held=device?.world===world && device.begin<=now && now<device.until
          ? s.media.find(v=>v===device.via) : undefined;
        const choice=via??held??s.media[0];
        if(!choice||!s.media.includes(choice))throw Error("No available reply device");
        const session={via:choice,route:s.routeKey,since:s.since,token:randomBytes(32).toString("hex")};
        const change=(phase:"opening"|"active"|"posted")=>
          useMedium(s.port.directory,s.port.source,{...session,phase},
            ()=>actors?.port(s.actor)===s.port ? s.port : undefined);
        const {begin,delay}=await change("opening");
        if(delay)await new Promise<void>(ok=>setTimeout(ok,delay+20));
        if(check(channel)?.turn!==s.turn)throw Error("Device turn expired");
        await change("active");
        const valid=()=>{
          const state=check(channel);
          return !!(state?.awake && state.turn===s.turn && state.device?.via===choice &&
            state.device.phase==="active" && state.device.begin===begin && Date.now()<state.device.until);
        };
        return {valid,async posted(){await change("posted")}};
      }
      if(via && via!=="phone")throw Error("Only the bedside phone is reachable");
      const token=randomUUID();
      if(!passive||!s.port.glance(token,"begin"))throw Error("cannot interrupt sleep");
      const change=(phase:"posted"|"end")=>{
        if(actors?.port(s.actor)===s.port)s.port.glance(token,phase);
      };
      const cancel=()=>change("end");
      try {
        const current=()=>{
          const state=check(channel);
          return state?.turn===s.turn&&!state.awake&&state.glance?.token===token&&
            state.device?.via==="phone"&&state.device.begin===state.glance.begin ? state.glance : undefined;
        };
        const action=current();
        if(!action)throw Error("resident did not acknowledge phone");
        const ready=action.begin+2350, lifting=ready-Date.now();
        if(lifting>0)await new Promise<void>(done=>setTimeout(done,lifting));
        const valid=()=>{
          const now=Date.now();
          return now>=ready && now+3000<action.until && current()!==undefined;
        };
        if(!valid())throw Error("Device turn expired");
        const phone=s.turn.phone;
        delete s.turn.phone;
        try{phone?.();}catch{/* evidence cannot authorize or duplicate sends */}
        return {valid,posted:()=>change("posted"),cancel};
      } catch (err) {
        cancel();
        throw err;
      }
    }
    return {available,prepare};
  }
  return {begin,bind};
}

export function createInbox(resolve:Resolve,personasDir:string,actors?:Actors): InboxAttention {
  const folder=(actor:string)=>boundActor(join(personasDir,actor),"default_project",actors)?.privateDir;
  return {
    classify(input){
      const preferred=input.metadata?.targetPersona;
      const target=resolve(input.world,typeof preferred==="string"?preferred:undefined);
      if(!target || target.latestCfg.personasDir!==personasDir)return;
      const actor=target.personaId;
      return { actor, basis:priorityBasis(input,target), mode:modeFor(folder(actor)) };
    },
    record(event){
      actors?.port(event.actor)?.input(event.ref,event.stage);
      const dir=folder(event.actor);
      if(dir)recordReceipt(dir,event);
    }
  };
}
