// Suppress all ambient logs. No tool calls, account material, messages or model reasoning in stdout.
import {decide} from './turn.mjs'
import {json as readJSON} from 'node:stream/consumers'
import {createRequire} from 'node:module'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
const lib=join(process.env.HOME,'.penguin/lib/node_modules/@prismshadow/penguin-core/dist/index.js')
const core=await import(pathToFileURL(lib))
const source=process.env.EMA_SRC
const {assembleActorTurn}=await import(pathToFileURL(join(source,'packages/use-ema/dist/module.js')))
// Installed EMA SDK, or the same source tree when running an offline fixture.
const entry=async name=>import(pathToFileURL(join(source,'packages/ema',name)))
const sdk={...await entry('dist/world-actions.js'),...await entry('dist/worlds/hd0-actions.js')}
const result=packet=>process.stdout.write('\nLIFE '+JSON.stringify(packet)+'\n')

try{
 const {parse}=createRequire(lib)('smol-toml')
 const file=core.projectConfigPath(process.env.HOME+'/.penguin/data','default_project')
 const config=core.projectConfigFromTable(file,parse(readFileSync(file,'utf8')))
 const marker=new URL('./installed-resident',import.meta.url)
 const actorId=readFileSync(marker,'utf8').trim()
 const entries=JSON.parse(readFileSync(new URL('./identities.json',import.meta.url),'utf8'))
 if(!Object.hasOwn(entries,actorId))throw Error()
 const sub=entries[actorId].root
 if(!/^[a-z0-9_/-]+$/.test(sub)||!sub.endsWith('/'+actorId))throw Error()
 const ema=join(process.env.HOME,'.penguin/data/projects/default_project/agents/system_agent/app/data/ema')
 const role=join(ema,sub)
 // The preference belongs to the granted conversation, not the persona.
 // A missing preference never changes the availability of the device.
 const welcomesContact=()=>{
  try{
   const {activities,world}=parse(readFileSync(join(ema,'config.toml'),'utf8'))
   const route=activities?.personas?.[actorId],qq=world?.qqbot
   if(route?.initiative!=='outgoing'||route.world!=='qqbot'||route.allow_route_drift!==false||
      world?.bindings?.qqbot!==actorId||qq?.default_persona!==actorId||qq.observer_groups?.length!==1)return false
   const grant=JSON.parse(readFileSync(new URL('./outside-grant.json',import.meta.url),'utf8'))
   const key=JSON.stringify([actorId,String(qq.app_id),route.channel_id,String(qq.observer_groups[0])])
   return grant.actor===actorId&&grant.pin===createHash('sha256').update(key).digest('hex')
  }catch{return false}
 }
 const model={provider:'custom',model_id:'gpt-6.3-astra'}
 const mp=config.models.find(m=>m.provider===model.provider&&m.model_id===model.model_id)?.pricing
 if(!mp||![['cache_read',.04],['cache_write',.8],['output',4]].every(([k,v])=>Math.abs(7*mp[k]-v)<1e-6))throw Error()
 // The SDK can put the stdin pipe into non-blocking mode. An image spans
 // several pipe buffers: consume through EOF instead of treating EAGAIN as a bad turn.
 const state=await readJSON(process.stdin)
 const checking=process.argv[2]==='check'
 const root=checking ? process.env.EMA_CHECK_BINDING || undefined : undefined
 const packet=await decide({state,role,actorId,sub,core,config,model,assembleActorTurn,sdk,checking,root,welcomesContact})
 result(packet)
 if(packet.error)process.exitCode=1
}catch{
 result({error:'setup',cause:'setup',usage:null})
 process.exitCode=1
}
