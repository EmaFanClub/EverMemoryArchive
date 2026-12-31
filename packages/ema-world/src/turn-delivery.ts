// EMA transport-independent delivery of explicit user input. One stable nonce
// per submitted turn, never per HTTP attempt. Only "missing" authorizes resend.
export type Outgoing = {id:string; words:string; at:number}
type Reply = {ok:boolean; id?:string; say?:string; reason?:string; recovered?:boolean; [x:string]:unknown}
type Ports = {
  status:(id:string)=>Promise<Reply>
  sendText:(words:string,id:string)=>Promise<Reply>
  progress:(id:string,state:string)=>void
  available:()=>boolean
  sleep?:(ms:number)=>Promise<void>
  now?:()=>number
}
const valid=(t:Outgoing)=>!!t&&typeof t.words==="string"&&!!t.words.trim()&&t.words.length<=480&&
  Number.isSafeInteger(t.at)&&typeof t.id==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(t.id)
const terminal=new Set(["failed","invalid","unsynced","unavailable","conflict","retired","uncertain"])
const uncertain=():Reply=>({ok:false,reason:"unknown"})
export async function deliverTurn(turn:Outgoing, first:(()=>Promise<Reply>)|undefined, ports:Ports):Promise<Reply> {
  if(!valid(turn))return {ok:false,reason:"invalid"}
  const now=ports.now??Date.now
  const sleep=ports.sleep??((ms:number)=>new Promise<void>(done=>setTimeout(done,ms)))
  let delay=650
  const attempt=async(fn:()=>Promise<Reply>)=>{
    try {
      const r=await fn()
      // An empty caption is a completed silent turn; a missing one is not.
      if(r?.ok===true&&r.id===turn.id&&typeof r.say==="string")return r
      if(r?.ok===false&&typeof r.reason==="string")return r
    } catch { /* transport failure != permission to send */ }
    return uncertain()
  }
  let r=first?await attempt(first):uncertain()
  if(r.ok||terminal.has(r.reason!))return r
  for(;;){
    const working=r.reason==="working"
    ports.progress(turn.id,working?"working":"checking")
    if(first || delay!==650 || !ports.available())await sleep(delay)
    delay=Math.min(12000,Math.round(delay*1.75))
    if(!ports.available())continue
    r=await attempt(()=>ports.status(turn.id))
    if(r.reason==="missing"&&!r.ok){
      if(!ports.available())continue
      // A late claim must never cause an obsolete action in another scene.
      if(now()-turn.at>15*60_000||turn.at>now()+60_000)return {ok:false,reason:"stale"}
      ports.progress(turn.id,"resending")
      r=await attempt(()=>ports.sendText(turn.words,turn.id))
    }
    if(r.ok)return {ok:true,id:turn.id,say:r.say,recovered:true,sceneChanged:true}
    if(terminal.has(r.reason!))return r
  }
}

type Store={getItem(k:string):string|null;setItem(k:string,v:string):void;removeItem(k:string):void}
type Envelope={head:Outgoing; next?:Outgoing}
const clean=({id,words,at}:Outgoing)=>({id,words,at})
// The storage adapter is scoped by the host, project, world and actor. Never
// persist drafts, camera, scene grants, voice ids, roles or server responses.
export function deliveryOutbox(storage:Store,scope:string){
 const key="ema.outbox.v1:"+scope
 function read():Envelope|undefined {
   const text=storage.getItem(key)
   if(text===null)return
   const {head,next}=JSON.parse(text)
   if(!valid(head)||(next&&(!valid(next)||next.id===head.id)))throw Error("Invalid outbox")
   return {head:clean(head),...(next?{next:clean(next)}:{})}
 }
 function write(head:Outgoing,next?:Outgoing){
   if(!valid(head)||(next&&!valid(next)))throw Error("Invalid submission")
   storage.setItem(key,JSON.stringify({head:clean(head),...(next?{next:clean(next)}:{})}))
 }
 return {read,
   save(turn:Outgoing,after?:string){
     const item=read()
     if(after){
       if(item?.head.id!==after||(item.next&&item.next.id!==turn.id))return false
       write(item.head,turn)
     }else{if(item)return false;write(turn)}
     return true
   },
   advance(id:string){
     const item=read()
     if(item?.head.id===id){
       if(item.next)write(item.next)
       else storage.removeItem(key)
     }
   },
   remove(id:string){if(read()?.head.id===id)storage.removeItem(key)}
 }
}
