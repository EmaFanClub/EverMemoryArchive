import { readFileSync } from "node:fs"
import type { ConversationVisualPorts } from "@prism-shadow/ema-world/scene"

// The paired installation owns its model and tariff, not the incoming scene.
export async function visionModel(dataRoot:string,project:string,id:string):Promise<ConversationVisualPorts["run"]|undefined>{
  const core=await import("@prismshadow/penguin-core")
  const file=core.projectConfigPath(dataRoot,project)
  const config=core.projectConfigFromTable(file,core.parseProjectConfigToml(readFileSync(file,"utf8")))
  const model={provider:"custom",model_id:"gpt-6.3-astra"}
  const price=core.getModel(config,model)?.pricing
  if(price?.unit!=="usd_per_mtok"||![[price.cache_read,.04],[price.cache_write,.8],[price.output,4]].every(
    ([cost,expected])=>Number.isFinite(cost)&&Math.abs(7*cost-expected)<1e-6))return
  return (system,parts,done)=>core.streamProjectModel({
    config,model,sessionId:"ema-sight-"+id,
    messages:[{role:"user",content_items:parts}],
    signal:AbortSignal.timeout(38000),idleTimeoutMs:30000,
    uniConfig:{system_prompt:system,thinking_level:core.mapThinkingLevel("low"),thinking_summary:false,max_tokens:768}
  },fin=>done(fin.status,fin.usage&&core.usageToTokenCounts(fin.usage)))
}
