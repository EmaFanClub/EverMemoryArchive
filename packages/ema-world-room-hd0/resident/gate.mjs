import { basename } from "node:path";
import { exact, reject } from "../../ema/runtime/io.mjs";
import { permitted } from "../../ema/runtime/actor/identity.mjs";

// Only the exact private World operations below can reach the writer.
export const privateOp = op => typeof op==="string" && op.startsWith("world.");

export async function handle(l,req,grant) {
  if (!privateOp(req?.op)) return reject("invalid");
  const binding=grant?.(l.home);
  if (!binding || req.key!==basename(binding[0]) || req.source!==binding[1].source)
    return reject("unbound");
  const now=l.clock();
  const keys=["op","key","source"];
  if (req.op==="world.view") {
    const {action,object}=req;
    if (action==="describe" || action==="inspect") keys.push("action");
    if (action==="inspect" && typeof object==="string") keys.push("object");
    if (exact(req,keys)) return {ok:true,frame:await l.interact({op:"view",action,object},now)};
  }
  if (req.op==="world.act" && exact(req,[...keys,"selection"])) return l.interact({op:"select",selection:req.selection},now);
  if (req.op==="world.device" && exact(req,[...keys,"session"]))
    return permitted(binding,req.session,Math.trunc(now*1000)) ?
      l.interact({op:"medium",selection:req.session},now) : reject("unbound");
  return reject("invalid");
}
