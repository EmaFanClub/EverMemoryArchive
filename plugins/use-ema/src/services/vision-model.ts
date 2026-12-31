import { readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { parse } from "smol-toml"
import type { ConversationVisualPorts } from "@prism-shadow/EverMemoryArchive/world-sdk"

// The paired installation owns its model and tariff, not the incoming scene.
export async function visionModel(project:string,id:string):Promise<ConversationVisualPorts["run"]|undefined>{
  const home=homedir()
  const lib=join(home,".penguin/lib/node_modules/@prismshadow/penguin-core/dist/index.js")
  const core=await import(pathToFileURL(lib).href)
  const file=core.projectConfigPath(join(home,".penguin/data"),project)
  const config=core.projectConfigFromTable(file,parse(readFileSync(file,"utf8")))
  const model={provider:"custom",model_id:"gpt-6.3-astra"}
  const price=config.models.find((m:any)=>m.provider===model.provider&&m.model_id===model.model_id)?.pricing
  if(price?.unit!=="usd_per_mtok"||!Object.entries({cache_read:.04,cache_write:.8,output:4}).every(
    ([k,v])=>Number.isFinite(price[k])&&Math.abs(7*price[k]-v)<1e-6))return
  return (system,parts,done)=>core.streamProjectModel({
    config,model,sessionId:"ema-sight-"+id,
    messages:[{role:"user",content_items:parts}],signal:AbortSignal.timeout(38000),idleTimeoutMs:30000,
    uniConfig:{system_prompt:system,thinking_level:core.mapThinkingLevel("low"),thinking_summary:false,max_tokens:768}
  },(fin:any)=>done(fin?.status,fin?.usage&&core.usageToTokenCounts(fin.usage)))
}
