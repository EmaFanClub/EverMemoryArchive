import { randomBytes } from "node:crypto"
import { createConnection } from "node:net"
import { readFileSync, realpathSync, lstatSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { parse as parseToml } from "smol-toml"
import { offerConversationSight,continueConversation,type SightContinuation,type ConversationLens,type Aim } from "./turn-sight.js"

// The room adapter runs under the same account and owns a private single-use
// pipe. Only the aim leaves through this socket, not a prompt or a reply.
export function takeExposure(pipe:string,turn:string,actor:string,choice:Aim&{id:string}){
  return new Promise<{image:string;marks:unknown}>((resolve,reject)=>{
    const socket=createConnection(pipe)
    const fail=()=>{socket.destroy();reject(Error("no view"))}
    const timer=setTimeout(fail,12000)
    socket.once("close",()=>clearTimeout(timer))
    socket.on("error",fail)
    socket.once("connect",()=>socket.write(JSON.stringify({turn,actor,choice})+"\n"))
    let raw=""
    socket.setEncoding("utf8").on("data",part=>{
      raw+=part
      if(raw.length>192000)fail()
    })
    socket.once("end",()=>{
      try{resolve(JSON.parse(raw))}catch{fail()}
    })
  })
}

// Only the standalone installation owns this socket, sight grant and meter.
// No runtime loader, planner process, or fallback to a different budget.
export async function privateLens(opts:{channel:unknown;actorId:string;directory:string;turn:string;project:string;
  actor:{identity:string;context:string};question:string;actions:readonly string[];context:SightContinuation}):Promise<ConversationLens|undefined>{
  try{
    const {actorId,directory,turn,project}=opts
    const grant=opts.channel as {nonce:string;service:string}
    if(project!=="default_project"||!grant||typeof grant.nonce!=="string"||!/^[a-f0-9]{32}$/.test(grant.nonce)||
       typeof grant.service!=="string"||!/^ema-[a-z0-9-]{1,54}-life$/.test(grant.service))return
    const dir="/tmp/ema-turn-"+grant.nonce
    const uid=process.getuid?.(),folder=lstatSync(dir),pipe=join(dir,"frame"),socket=lstatSync(pipe)
    if(uid===undefined||!folder.isDirectory()||folder.uid!==uid||(folder.mode&0o077)||!socket.isSocket()||socket.uid!==uid)return
    const home=homedir(),base=join(home,".local/share",grant.service,"current/life")
    const active=realpathSync(base)
    for(const name of ["installed-resident","eye-actor"]){
      const file=join(active,name),s=lstatSync(file)
      if(!s.isFile()||s.nlink!==1||s.size>128||readFileSync(file,"utf8").trim()!==actorId)return
    }
    const load=(file:string)=>{
      const path=join(active,file)
      if(!lstatSync(path).isFile())throw Error("missing adapter")
      return import(pathToFileURL(path).href)
    }
    const {bindLens}=await load("lens.mjs")
    const account=bindLens(actorId,grant.service,directory)
    if(!account)return
    const {roomEntities,details}=await load("eye-world.mjs")
    const {visualDigest}=await load("vision.mjs")
    const targets=details.filter((k:string)=>["place","person"].includes(roomEntities[k].kind))
    const id=randomBytes(12).toString("hex")
    const labels=Object.fromEntries(details.map((k:string)=>[k,roomEntities[k].name]))
    return offerConversationSight({id,targets,details,labels,current:account.current,async inspect(choice){
      // The initial text turn can outlive its sender. Never reconnect an
      // old aim to a replacement socket at the same path.
      const f=lstatSync(dir),s=lstatSync(pipe)
      if(f.uid!==uid||(f.mode&0o077)||s.uid!==uid||!f.isDirectory()||!s.isSocket()||
         f.dev!==folder.dev||f.ino!==folder.ino||s.dev!==socket.dev||s.ino!==socket.ino)return
      const {image,marks}=await takeExposure(pipe,turn,actorId,{...choice,id})
      const frame=account.frame({image,marks,focus:choice.focus})
      if(!frame)return
      const lib=join(home,".penguin/lib/node_modules/@prismshadow/penguin-core/dist/index.js")
      const core=await import(pathToFileURL(lib).href)
      const file=core.projectConfigPath(join(home,".penguin/data"),project)
      const config=core.projectConfigFromTable(file,parseToml(readFileSync(file,"utf8")))
      const model={provider:"custom",model_id:"gpt-6.3-astra"}
      const price=config.models.find((m:any)=>m.provider===model.provider&&m.model_id===model.model_id)?.pricing
      if(price?.unit!=="usd_per_mtok"||!Object.entries({cache_read:.04,cache_write:.8,output:4}).every(
        ([k,v])=>Number.isFinite(price[k])&&Math.abs(7*price[k]-v)<1e-6))return
      try{
        return await continueConversation({
          hold:account.hold,settle:account.settle,digest:visualDigest,
          run:(system,parts,done)=>core.streamProjectModel({
            config,model,sessionId:"ema-sight-"+id,
            messages:[{role:"user",content_items:parts}],signal:AbortSignal.timeout(38000),idleTimeoutMs:30000,
            uniConfig:{system_prompt:system,thinking_level:core.mapThinkingLevel("low"),thinking_summary:false,max_tokens:768}
          },(fin:any)=>done(fin?.status,fin?.usage&&core.usageToTokenCounts(fin.usage)))
        },frame,opts.actor,opts.question,choice,opts.actions,opts.context)
      }finally{account.close()}
    }})
  }catch{return}
}
