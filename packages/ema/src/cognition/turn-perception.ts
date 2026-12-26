/** One conversational observation, never a queue or a background observer.
 * A world supplies its own permissions, sight lines and media validator. */
type Choice = {id:string;action:string;target?:string;focus?:string}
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
  let ended=false, issued=false, delivered=false
  let choice:Choice|undefined
  let deadline=0, timer:ReturnType<typeof setTimeout>|undefined
  let resume:((v:Frame|undefined)=>void)|undefined
  function close(){
    ended=true
    clearTimeout(timer)
    resume?.(undefined)
    resume=undefined
  }
  function fresh(){
    if(ended)return false
    try{if(now()<deadline&&ports.current())return true}catch{}
    close()
    return false
  }
  return {
    request(raw:unknown){
      if(ended||choice)return
      choice=ports.select(raw)
      deadline=now()+ttl
      if(!choice||!fresh()){close();return}
      return new Promise<Frame|undefined>(ok=>{
        resume=ok
        timer=setTimeout(close,ttl)
      })
    },
    exchange(q:{client:string;id:string;op:string;viewId?:string}){
      if(!q||q.client!==client||q.id!==turn||ended)return {ok:false}
      if(q.op==="poll"){
        if(!choice||issued||!fresh())return {ok:true}
        issued=true
        return {ok:true,eyes:{...choice,phase:"chosen"}}
      }
      if(q.op!=="submit"||!choice||!issued||!resume||q.viewId!==choice.id||!fresh())return {ok:false}
      let frame:Frame|undefined
      try{frame=ports.validate(choice,q)}catch{}
      delivered=!!frame
      resume(frame)
      close()
      return {ok:true}
    },
    receipt(raw:unknown){
      if(!choice||!issued)return
      const r=raw as {phase:string;id:string;proof:string;keepPhoto?:unknown}|null
      return delivered&&r?.phase==="used"&&r.id===choice.id&&typeof r.proof==="string"&&/^[a-f0-9]{64}$/.test(r.proof)
        ? {id:choice.id,phase:"used",proof:r.proof,...(r.keepPhoto===true?{keepPhoto:true}:{})}
        : {id:choice.id,phase:"failed"}
    },
    close,
  }
}
