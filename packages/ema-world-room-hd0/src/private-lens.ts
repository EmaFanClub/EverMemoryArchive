import { bindLens, roomEntities, details, visualDigest } from "../resident/lens.mjs"
import { randomBytes } from "node:crypto"
import { createConnection } from "node:net"
import { lstatSync } from "node:fs"
import { join } from "node:path"
import { offerConversationSight,describeExposure,type ConversationVisualPorts,type ConversationLens,type ConversationAim as Aim } from "@prism-shadow/EverMemoryArchive/world-sdk"

// The room adapter runs under the same account and owns a private single-use
// pipe. Only the aim leaves through this socket, not a prompt or a reply.
export async function takeExposure(pipe:string,turn:string,actor:string,choice:Aim&{id:string}){
  const socket=createConnection(pipe)
  const timer=setTimeout(()=>socket.destroy(Error("no view")),12000)
  try{
    socket.write(JSON.stringify({turn,actor,choice})+"\n")
    let raw=""
    for await(const chunk of socket.setEncoding("utf8")){
      raw+=chunk
      if(raw.length>192000)throw Error("no view")
    }
    return JSON.parse(raw) as {image:string;marks:unknown}
  }finally{
    clearTimeout(timer)
    socket.destroy()
  }
}

// Only the standalone installation owns this socket, sight grant and meter.
// No runtime loader, planner process, or fallback to a different budget.
export async function privateLens(opts:{channel:unknown;actorId:string;directory:string;turn:string;project:string;
  vision(id:string):Promise<ConversationVisualPorts["run"]|undefined>}):Promise<ConversationLens|undefined>{
  try{
    const {actorId,directory,turn,project}=opts
    const grant=opts.channel as {nonce:string;service:string}
    if(project!=="default_project"||!grant||typeof grant.nonce!=="string"||!/^[a-f0-9]{32}$/.test(grant.nonce)||
       typeof grant.service!=="string"||!/^ema-[a-z0-9-]{1,54}-life$/.test(grant.service))return
    const dir="/tmp/ema-turn-"+grant.nonce
    const uid=process.getuid?.(),pipe=join(dir,"frame")
    const endpoint=()=>{
      const folder=lstatSync(dir),socket=lstatSync(pipe)
      if(uid===undefined||!folder.isDirectory()||folder.uid!==uid||(folder.mode&0o077)||!socket.isSocket()||socket.uid!==uid)return
      return [folder.dev,folder.ino,socket.dev,socket.ino].join(":")
    }
    const original=endpoint()
    if(!original)return
    const account=bindLens(actorId,grant.service,directory)
    if(!account)return
    const targets=details.filter((k:string)=>["place","person"].includes(roomEntities[k].kind))
    const id=randomBytes(12).toString("hex")
    const labels=Object.fromEntries(details.map((k:string)=>[k,roomEntities[k].name]))
    return offerConversationSight({id,targets,details,labels,current:account.current,async inspect(choice){
      // A delayed turn must not reconnect to a new sender at the same path.
      if(endpoint()!==original)return
      const {image,marks}=await takeExposure(pipe,turn,actorId,{...choice,id})
      const frame=account.frame({image,marks,focus:choice.focus})
      if(!frame)return
      try{
        const run=await opts.vision(id)
        if(!run)return
        return await describeExposure({hold:account.hold,settle:account.settle,digest:visualDigest,run},frame,choice)
      }finally{account.close()}
    }})
  }catch{return}
}
