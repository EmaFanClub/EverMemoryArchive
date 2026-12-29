/** One conversational observation, never a queue or a background observer.
 * A world supplies its own permissions, sight lines and media validator. */
import type { ConversationAim, SightReceipt } from "./conversation-sight.js"
type Choice = ConversationAim & {id:string}
type Frame = {image:string;marks:unknown}
type Ports = {
  current:()=>boolean
  select:(raw:unknown)=>Choice|undefined
  validate:(choice:Choice,frame:unknown)=>Frame|undefined
  now?:()=>number
  ttl?:number
}
export function turnPerception(client:string,turn:string,ports:Ports){
  const now=ports.now??Date.now
  const ttl=Math.min(20000,ports.ttl??10000)
  let ended=false, observed:"issued"|"received"|undefined
  let choice:Choice|undefined
  let deadline=0, timer:ReturnType<typeof setTimeout>|undefined
  let resume:((v:Frame|undefined)=>void)|undefined
  function finish(frame?:Frame){
    ended=true
    clearTimeout(timer)
    if(frame)observed="received"
    resume?.(frame)
    resume=undefined
  }
  function fresh(){
    try{if(choice&&now()<deadline&&ports.current())return true}catch{}
    finish()
    return false
  }
  return {
    request(raw:unknown){
      if(ended||choice)return
      choice=ports.select(raw)
      deadline=now()+ttl
      if(!fresh())return
      return new Promise<Frame|undefined>(ok=>{
        resume=ok
        timer=setTimeout(finish,ttl)
      })
    },
    exchange(q:{client:string;id:string;op:string;viewId?:string}){
      if(!q||q.client!==client||q.id!==turn||ended)return {ok:false}
      if(q.op==="poll"){
        if(!choice||observed||!fresh())return {ok:true}
        observed="issued"
        return {ok:true,eyes:{...choice,phase:"chosen"}}
      }
      if(q.op!=="submit"||!choice||observed!=="issued"||!resume||q.viewId!==choice.id||!fresh())return {ok:false}
      let frame:Frame|undefined
      try{frame=ports.validate(choice,q)}catch{}
      finish(frame)
      return {ok:true}
    },
    receipt(raw:unknown):SightReceipt|undefined{
      if(!choice||!observed)return
      const r=raw as SightReceipt|null
      return observed==="received"&&r?.phase==="used"&&r.id===choice.id&&typeof r.proof==="string"&&/^[a-f0-9]{64}$/.test(r.proof)
        ? {id:choice.id,phase:"used",proof:r.proof,...(r.keepPhoto===true?{keepPhoto:true}:{})}
        : {id:choice.id,phase:"failed"}
    },
    close:()=>finish(),
  }
}
