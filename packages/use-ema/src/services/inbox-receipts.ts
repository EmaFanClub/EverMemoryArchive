import type { Actors } from "./actor-host.js";
import { useMedium } from "./text-world.js";
import { randomBytes, randomUUID } from "node:crypto";
import { constants, openSync, fstatSync,closeSync,writeFileSync,renameSync,unlinkSync,existsSync, lstatSync, readFileSync, chmodSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { escapeXml, remoteActivityHint, sharedRoute, type ContextPerception, type ContextSink, type EmaGlobalConfig, type EmaInput, type InboxAttention,
  type InboxBasis, type InboxEvent, type InboxMode, type WorldPost,
} from "@prism-shadow/EverMemoryArchive";
import { boundActor, contactFor } from "./shared-turn.js";
import { sanitizeSingleLineText } from "./persona-store.js";

type Target = {personaId:string;latestCfg:EmaGlobalConfig};
type Resolve = (world:string, preferred?:string)=>Target|null;
const TTL=30*86400_000;
const columns=["batched","session","submitted","returned","posted"] as const;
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

export function routePosts(posts: readonly WorldPost[] | undefined, world: string, channel: string) {
  return (posts ?? []).filter(p => p.world === world && p.channel === channel &&
    p.messageId?.trim());
}

function regular(p:string){
  const st=lstatSync(p);
  return st.isFile() && st.nlink===1 && (!process.getuid || (st.uid===process.getuid() && !(st.mode&0o077)));
}
export function modeFor(dir:string|undefined):InboxMode {
  if(dir)try{
    const p=join(dir,"inbox-mode.json");
    if(regular(p) && lstatSync(p).size<=64){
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
  if(existsSync(p)&&!regular(p))return;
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
      if(stage==="phone"){
        // Add the nullable column only on the first real interrupt. Never
        // relabel an old reply, or assume that a phone implies a delivery.
        if(!db.prepare("PRAGMA table_info(inbox)").all().some(x=>x.name==="phone"))
          db.exec("ALTER TABLE inbox ADD COLUMN phone INTEGER");
        db.prepare("UPDATE inbox SET phone=COALESCE(phone,?) WHERE ref=? AND submitted IS NOT NULL").run(event.at,event.ref);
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
        if(db.prepare("PRAGMA table_info(inbox)").all().some(x=>x.name==="phone"))
          db.prepare("UPDATE inbox SET phone=NULL WHERE ref=?").run(event.ref);
        db.prepare("UPDATE inbox SET stage=?,size=?,attempts=attempts+1,batched=?,session=NULL,submitted=NULL,returned=NULL,closed=NULL WHERE ref=?")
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
      if(!b||b.persona!==actor)return;
      const file=join(b.privateDir,"shared-access.json");
      if(!regular(file)||lstatSync(file).size>8192)return;
      const g=JSON.parse(readFileSync(file,"utf8"));
      if(g.v!==1||g.key!==b.key||g.actor!==actor||g.space!==b.space||g.source!==b.source||
        g.project!==b.project||g.route!==sharedRoute(route)||!Number.isSafeInteger(g.since)||
        g.since<=0||g.since>Date.now())return;
      return {dir:b.privateDir, actor,grant:[b.source,g.route,g.since].join(":")};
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
        if(stage!=="observed")release?.();
        if(stage==="observed" || valid())recordReceipt(dir,{...event,at:Date.now(),stage});
      },valid);
      return {...handle,release};
    }catch{return;}
  };
}


// One short bodily interruption, not an outgoing queue. The host holds the
// active turn; the resident is the only writer allowed to acknowledge a wake.
type Night = {begin:number; end:number; until:number; token:string; posted:number};
type Turn = {scope:string; actor:string; expires:number; phone:()=>void};
const idle = {valid:()=>true,posted:()=>{}};
export function examine(file:string,max:number) {
  const fd=openSync(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
    const s=fstatSync(fd);
    if(!s.isFile()||s.nlink!==1||s.size>max||process.getuid&&(s.uid!==process.getuid()||s.mode&0o077))throw Error("untrusted");
    return JSON.parse(readFileSync(fd,"utf8"));
  }finally{closeSync(fd);}
}
function storeAction(file:string,action:Night){
  const tmp=file+"."+randomUUID();
  writeFileSync(tmp,JSON.stringify(action),{flag:"wx",mode:0o600});
  try{renameSync(tmp,file);}finally{if(existsSync(tmp))unlinkSync(tmp);}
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
      if(connected.has(actor)||turns.has(key(world,channel)))throw Error("actor unavailable");
      return; // hosts without a resident retain their normal transport contract
    }
    connected.add(actor);
    const snap=examine(join(b.privateDir,"experience.json"),32768),now=Date.now();
    if(snap.v!==1||snap.source!==b.source||snap.space!==b.space||snap.actor!==actor||
       !Number.isSafeInteger(snap.at)||now-snap.at>120000||snap.at>now+1000||!snap.current)throw Error("stale body");
    const {sleep,glance}=snap.current;
    if(sleep===undefined){
      if(world!=="qqbot"||!snap.writer)return;
      const route=contactFor(world,channel,actor,target.latestCfg);
      if(!route||!existsSync(join(b.privateDir,"shared-access.json")))return;
      const g=examine(join(b.privateDir,"shared-access.json"),8192);
      if(g.v!==1||g.key!==b.key||g.actor!==actor||g.space!==b.space||g.source!==b.source||
          g.project!==b.project||g.route!==sharedRoute(route)||!Number.isSafeInteger(g.since)||g.since<=0||g.since>now)return;
      const media:("phone"|"computer")[]=Array.isArray(snap.media)
        ? snap.media.filter((v:unknown)=>v==="phone"||v==="computer") : [];
      return {awake:true as const,actor,route,media,source:b.source,device:snap.device,
        activity:snap.current.activity as unknown,observedAt:snap.at as number,
        since:g.since as number,routeKey:g.route as string,
        scope:JSON.stringify([b.key,b.source,g.route,g.since,"awake"])};
    }
    if(!Array.isArray(sleep)||sleep.length!==2||!sleep.every(Number.isSafeInteger)||
       sleep[0]*1000>now||sleep[1]*1000<=now)throw Error("sleep transition");
    // A group binding alone is not permission to break someone's sleep.
    const route=contactFor(world,channel,actor,target.latestCfg);
    if(!route)throw Error("unbound route");
    const g=examine(join(b.privateDir,"shared-access.json"),8192);
    if(g.v!==1||g.key!==b.key||g.actor!==actor||g.space!==b.space||g.source!==b.source||
       g.project!==b.project||g.route!==sharedRoute(route)||!Number.isSafeInteger(g.since)||g.since<=0||g.since>now)
      throw Error("unbound person");
    const recent=Array.isArray(snap.events)&&snap.events.some((x:{at:number;source:string;kind:string})=>
      x?.source==="bedside"&&x.kind==="activity"&&Number.isSafeInteger(x.at)&&
      x.at>=Math.max(g.since,sleep[0]*1000)&&x.at<=now);
    return {awake:false as const,actor,route,recent,scope:JSON.stringify([b.key,b.source,g.route,g.since,...sleep]),
      path:join(b.privateDir,"response-gesture.json"),end:sleep[1] as number,glance:glance as Night|undefined};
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
      const turn={scope:s.scope,actor,phone,expires:Date.now()+120000};
      turns.set(k,turn);
      const close=()=>{if(turns.get(k)===turn)turns.delete(k);};
      if(s.awake)return {hint:remoteActivityHint(s.activity,s.observedAt,Date.now()),canReply:s.media.length>0,close};
      const last=s.glance;
      const state=last&&last.until>Date.now()
        ? "你刚才短暂醒来拿起了手机。"+(last.posted?"刚才的回复已发出。":"还没有确认发送。")
        : (s.recent?"这段睡眠中，你之前曾短暂醒来拿起手机，随后放下继续睡了。":"")+"你在睡眠中，手机有新提醒。";
      return {hint:"\n【此刻的身体】"+state+"可以不回应。只有选择实际回复，才会先自动短暂醒来、在床上拿起手机再发；连续回复时沿用手里的手机。放下后继续原来的睡眠。这不是已经发送的凭据，不必解说动作，不向群里透露私下信息。\n",
        canReply:true,close};
    }catch{return none;}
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
      if(!turn||turn.scope!==s.scope||turn.actor!==s.actor||turn.expires<=Date.now())throw Error("no live turn");
      return {...s,turn};
    }
    function available(channel:string){
      try{check(channel);return true;}catch{return false;}
    }
    async function prepare(channel:string,passive:boolean,via?:"phone"|"computer"){
      const s=check(channel);
      if(!s){
        if(via)throw Error("No device grant");
        return {...idle,valid:()=>!check(channel)};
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
          useMedium(join(personasDir,s.actor),s.source,{...session,phase},
            actors && actors.status(s.actor).state!=="unmanaged" ? ()=>actors.port(s.actor) : undefined);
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
      const now=Date.now(),until=Math.min(now+26000,s.end*1000);
      if(!passive||until-now<6500)throw Error("cannot interrupt sleep");
      const prior=s.glance;
      const resume=prior && prior.until>now+3000 && now-prior.begin<90000;
      const action:Night={begin:resume?prior.begin:now,until,end:s.end,posted:resume?prior.posted:0,token:randomUUID()};
      storeAction(s.path,action);
      actors?.port(s.actor)?.refresh();
      const valid=()=>{
        const current=check(channel),clock=Date.now();
        return current?.turn===s.turn && current.glance?.token===action.token &&
          clock>=action.begin+2350 && clock+3000<action.until &&
          examine(s.path,512).token===action.token;
      };
      // A stopped service, a superseding gesture or a changed route cannot
      // turn this into a send. No lease survives the turn or schedules work.
      const lifting=action.begin+2350-Date.now();
      if(lifting>0)await new Promise<void>(done=>setTimeout(done,lifting));
      for(let i=0;i<34;i++){
        if(valid()){
          try{s.turn.phone();}catch{/* evidence cannot authorize or duplicate sends */}
          return {valid,posted(){
          if(examine(s.path,512).token===action.token) {
            storeAction(s.path,{...action,posted:Date.now()});
            actors?.port(s.actor)?.refresh();
          }
          }};
        }
        await new Promise<void>(done=>setTimeout(done,100));
      }
      throw Error("resident did not acknowledge phone");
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
