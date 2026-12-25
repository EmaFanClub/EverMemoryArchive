// Suppress all ambient logs. No tool calls, account material, messages or model reasoning in stdout.
import {decide} from './turn.mjs'
import {json as readJSON} from 'node:stream/consumers'
import {createRequire} from 'node:module'
import {audienceFor} from './private-route.mjs'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
const lib=join(process.env.HOME,'.penguin/lib/node_modules/@prismshadow/penguin-core/dist/index.js')
const core=await import(pathToFileURL(lib))
const source=process.env.EMA_SRC
const {assembleActorTurn,runLifeActor}=await import(pathToFileURL(join(source,'packages/use-ema/dist/module.js')))
// Installed EMA SDK, or the same source tree when running an offline fixture.
const entry=async name=>import(pathToFileURL(join(source,'packages/ema',name)))
const sdk={...await entry('dist/world-actions.js'),...await entry('dist/worlds/hd0-actions.js')}
const result=packet=>process.stdout.write('\nLIFE '+JSON.stringify(packet)+'\n')

try{
 const {parse}=createRequire(lib)('smol-toml')
 const dataRoot=join(process.env.HOME,'.penguin/data')
 const file=core.projectConfigPath(dataRoot,'default_project')
 const config=core.projectConfigFromTable(file,parse(readFileSync(file,'utf8')))
 const marker=new URL('./installed-resident',import.meta.url)
 const actorId=readFileSync(marker,'utf8').trim()
 const entries=JSON.parse(readFileSync(new URL('./identities.json',import.meta.url),'utf8'))
 if(!Object.hasOwn(entries,actorId))throw Error()
 const sub=entries[actorId].root
 if(!/^[a-z0-9_/-]+$/.test(sub)||!sub.endsWith('/'+actorId))throw Error()
 const ema=join(process.env.HOME,'.penguin/data/projects/default_project/agents/system_agent/app/data/ema')
 const role=join(ema,sub)
 const configPath=join(ema,'config.toml')
 const audience=()=>audienceFor(actorId,parse(readFileSync(configPath,'utf8')),
   JSON.parse(readFileSync(new URL('./outside-grant.json',import.meta.url),'utf8')))
 const model={provider:'custom',model_id:'gpt-6.3-astra'}
 const mp=config.models.find(m=>m.provider===model.provider&&m.model_id===model.model_id)?.pricing
 if(!mp||![['cache_read',.04],['cache_write',.8],['output',4]].every(([k,v])=>Math.abs(7*mp[k]-v)<1e-6))throw Error()
 // The SDK can put the stdin pipe into non-blocking mode. An image spans
 // several pipe buffers: consume through EOF instead of treating EAGAIN as a bad turn.
 const state=await readJSON(process.stdin)
 const checking=process.argv[2]==='check'
 const root=checking ? process.env.EMA_CHECK_BINDING || undefined : undefined
 // Only live private vision uses a non-retaining transport. No device
 // is offered on such an observation and the frame never enters a trace.
 const see=async({actor,decision,image,signal,usage})=>{
   const messages=[{role:'user',content_items:[{type:'text.done',text:decision.view},image]}]
   let status,stop,invalid=false,done='',raw=''
   for await(const e of core.streamProjectModel({config,model,messages,signal,idleTimeoutMs:34000,
     uniConfig:{system_prompt:actor.identity+'\n\n'+decision.rules,thinking_level:core.mapThinkingLevel('low'),thinking_summary:false,max_tokens:768}},
     end=>{status=end.status;if(end.usage)usage(core.usageToTokenCounts(end.usage))})){
     if(e.event_type==='stop')stop=e.finish_reason
     for(const p of e.content_items??[]){
       if(p.type.includes('tool'))invalid=true
       if(p.type==='text.delta')raw+=p.text
       if(p.type==='text.done')done+=p.text
     }
   }
   return {text:done||raw,invalid:invalid||status!=='completed'||stop!=='stop'}
 }
 const turn=(runActor,assembleActorTurn)=>decide({state,role,actorId,sub,runActor,assembleActorTurn,sdk,checking,root})
 const packet=checking?await turn(undefined,assembleActorTurn):await runLifeActor({role,dataRoot,configPath,model,audience,see},turn)
 result(packet)
 if(packet.error)process.exitCode=1
}catch{
 result({error:'setup',cause:'setup',usage:null})
 process.exitCode=1
}
