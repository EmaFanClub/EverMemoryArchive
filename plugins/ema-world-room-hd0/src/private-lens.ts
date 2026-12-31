import { randomBytes } from "node:crypto"
import { createConnection } from "node:net"
import { lstatSync, readFileSync, realpathSync } from "node:fs"
import { homedir } from "node:os"
import { join, resolve } from "node:path"
import {
  visualDigest, visualPacket, offerConversationSight, describeExposure,
  type VisualInput, type ConversationVisualPorts, type ConversationLens, type ConversationAim as Aim,
} from "@prism-shadow/ema-world/scene"
import { installation, privateGrant } from "../resident/identity.ts"
import { owned, record } from "../resident/io.ts"
import { Energy } from "../resident/energy.ts"
import { roomEntities, details } from "./hd0-vision.ts"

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
    const frame: unknown = JSON.parse(raw)
    if (!record(frame)) throw Error("no view")
    return frame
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
    const grant=opts.channel
    if(project!=="default_project"||!record(grant)||typeof grant.nonce!=="string"||!/^[a-f0-9]{32}$/.test(grant.nonce)||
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

    const root=homedir(), state=join(".local/share",grant.service,"state");
    const home=join(root,state), active=join(root,".local/share",grant.service,"current/life");
    const here=realpathSync(active);
    function current() {
      try {
        if (realpathSync(active)!==here || realpathSync(home)!==home) return false;
        const entry=installation(here);
        if (!entry.installed || entry.actor!==actorId || entry.state!==state || resolve(directory)!==join(root,entry.persona))
          return false;
        const file=join(here,"eye-actor"), marker=lstatSync(file);
        return marker.isFile() && marker.nlink===1 && marker.size<=128 && readFileSync(file,"utf8").trim()===actorId &&
          owned(join(home,"energy.sqlite"),false,null) && !!privateGrant(home,root,entry);
      } catch { return false; }
    }
    const targets=details.filter(k=>["place","person"].includes(roomEntities[k].kind))
    const id=randomBytes(12).toString("hex")
    const labels=Object.fromEntries(details.map(k=>[k,roomEntities[k].name]))
    return offerConversationSight({id,targets,details,labels,current,async inspect(choice){
      // The World grants one attempt. Never reconnect to another sender.
      if(endpoint()!==original)return
      const {image,marks}=await takeExposure(pipe,turn,actorId,{...choice,id})
      if(!current())return
      const frame=eyePacket({image,marks,focus:choice.focus})
      if(!frame)return
      const run=await opts.vision(id)
      if(!run)return
      let ledger: Energy | undefined, ticket: number | bigint | null
      try{
        return await describeExposure({
          run, digest:visualDigest,
          hold(){
            if(ledger||!current())return
            ledger=new Energy(home)
            ticket=ledger.hold(Date.now()/1000)
            return ticket===null ? undefined : Number(ticket)
          },
          // Settle the original reservation even after revocation. Never reopen the ledger.
          settle(key,counts){
            if(!ledger||!ticket||key!==Number(ticket))throw Error("invalid reservation")
            if(!record(counts))throw Error("usage")
            const {cache_write,cache_read,output}=counts
            if(typeof cache_write!=="number"||typeof cache_read!=="number"||typeof output!=="number")throw Error("usage")
            ledger.settle(ticket,{cache_write,cache_read,output})
            ticket=null
          },
        },frame,choice)
      }finally{ledger?.close()}
    }})
  }catch{return}
}

const prefix = "data:image/jpeg;base64,";
// The shared visual contract validates entities and planes. This provider
// additionally requires a real 896 x 576, three-channel JPEG frame header.
function jpeg(url: unknown) {
  if (typeof url !== "string" || url.length > 180000 || !url.startsWith(prefix)) return false;
  const encoded = url.slice(prefix.length);
  const bytes = Buffer.from(encoded,"base64");
  if (bytes.length <= 512 || bytes.toString("base64") !== encoded ||
      bytes.readUInt16BE(0) !== 0xffd8 || bytes.readUInt16BE(bytes.length-2) !== 0xffd9) return false;
  for (let i=2; i < bytes.length-9 && bytes[i] === 255;) {
    const tag = bytes[i+1], n = bytes.readUInt16BE(i+2);
    if (n < 2 || i+n+2 >= bytes.length) return false;
    if (tag === 192 || tag === 194)
      return n === 17 && bytes[i+4] === 8 && bytes.readUInt16BE(i+5) === 576 &&
        bytes.readUInt16BE(i+7) === 896 && bytes[i+9] === 3;
    if (tag === 218 || tag === 217) return false;
    i += n+2;
  }
  return false;
}

export function eyePacket(input: VisualInput) {
  return jpeg(input.image) ? visualPacket(input, roomEntities) : undefined;
}
