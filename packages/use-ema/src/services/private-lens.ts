import { randomBytes } from "node:crypto"
import { createConnection } from "node:net"
import { execFile } from "node:child_process"
import { existsSync, readFileSync, realpathSync, lstatSync } from "node:fs"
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

// The active installation already owns the permission, world schema, and
// crash-safe allowance journal. Never create a second ledger or wake a planner.
const meter=String.raw`
import json,sys,time
from pathlib import Path
from identity import STATE,ACTOR,PERSONA
import eyes,energy
data=json.load(sys.stdin)
assert data['actor']==ACTOR
home=Path.home()/STATE
assert (home/'energy.sqlite').is_file() and (Path.home()/PERSONA).samefile(data['directory'])
if data.get('key'):
    energy.Energy(home).settle(data['key'],data['counts'])
    print('true')
else:
    assert eyes.ENABLED and eyes.jpeg(data['image']) and eyes.valid_marks(data['marks'],data['focus'])
    print(json.dumps(energy.Energy(home).hold(time.time())))
`
export async function privateLens(opts:{channel:unknown;actorId:string;directory:string;turn:string;project:string;
  actor:{identity:string;context:string};question:string;actions:readonly string[];context:SightContinuation}):Promise<ConversationLens|undefined>{
  try{
    const {actorId,directory,turn,project}=opts
    const grant=opts.channel as {nonce:string;service:string}
    if(project!=="default_project"||!grant||typeof grant.nonce!=="string"||!/^[a-f0-9]{32}$/.test(grant.nonce)||
       typeof grant.service!=="string"||!/^ema-[a-z0-9-]{1,54}-life$/.test(grant.service))return
    const dir="/tmp/ema-turn-"+grant.nonce
    const folder=lstatSync(dir),pipe=join(dir,"frame")
    if(!folder.isDirectory()||folder.uid!==process.getuid?.()||(folder.mode&0o077)||!lstatSync(pipe).isSocket())return
    const home=homedir(),base=join(home,".local/share",grant.service,"current/life")
    const active=realpathSync(base)
    const allowed=()=>realpathSync(base)===active&&["installed-resident","eye-actor"].every(
      file=>readFileSync(join(active,file),"utf8").trim()===actorId)
    if(!allowed()||!existsSync(join(home,".local/share",grant.service,"state/energy.sqlite")))return
    const load=(file:string)=>import(pathToFileURL(join(active,file)).href)
    const {roomEntities,details}=await load("eye-world.mjs")
    const {visualPacket,visualDigest}=await load("vision.ts")
    const targets=details.filter((k:string)=>["place","person"].includes(roomEntities[k].kind))
    const id=randomBytes(12).toString("hex")
    const labels=Object.fromEntries(details.map((k:string)=>[k,roomEntities[k].name]))
    return offerConversationSight({id,targets,details,labels,current:allowed,async inspect(choice){
      const {image,marks}=await takeExposure(pipe,turn,actorId,{...choice,id})
      if(!allowed())return
      const frame=visualPacket({image,marks,focus:choice.focus},roomEntities)
      if(!frame)return
      const lib=join(home,".penguin/lib/node_modules/@prismshadow/penguin-core/dist/index.js")
      const core=await import(pathToFileURL(lib).href)
      const file=core.projectConfigPath(join(home,".penguin/data"),project)
      const config=core.projectConfigFromTable(file,parseToml(readFileSync(file,"utf8")))
      const model={provider:"custom",model_id:"gpt-6.3-astra"}
      const price=config.models.find((m:any)=>m.provider===model.provider&&m.model_id===model.model_id)?.pricing
      if(!price||!Object.entries({cache_read:.04,cache_write:.8,output:4}).every(([k,v])=>Math.abs(7*price[k]-v)<1e-6))return
      const account=(input:object)=>new Promise<number|undefined>((ok,fail)=>{
        const proc=execFile("python3",["-B","-c",meter],{cwd:active,timeout:6500,maxBuffer:2048},
          (error,stdout)=>{
            if(error)return fail(Error("meter unavailable"))
            try{ok(JSON.parse(stdout))}catch{fail(Error("meter unavailable"))}
          })
        proc.stdin?.on("error",()=>fail(Error("meter closed")))
        proc.stdin?.end(JSON.stringify({actor:actorId,directory,...input}))
      })
      return continueConversation({
        hold:()=>allowed()?account({image,marks,focus:choice.focus??null}):undefined,
        settle:(key,counts)=>account({key,counts}),
        digest:visualDigest,
        run:(system,parts,done)=>core.streamProjectModel({
          config,model,sessionId:"ema-sight-"+id,
          messages:[{role:"user",content_items:parts}],signal:AbortSignal.timeout(38000),idleTimeoutMs:30000,
          uniConfig:{system_prompt:system,thinking_level:core.mapThinkingLevel("low"),thinking_summary:false,max_tokens:768}
        },(fin:any)=>done(fin?.status,fin?.usage&&core.usageToTokenCounts(fin.usage)))
      },frame,opts.actor,opts.question,choice,opts.actions,opts.context)
    }})
  }catch{return}
}
