import { basename } from "node:path";
import { exact, reject } from "../io.mjs";
import { permitted } from "./identity.mjs";

// Keep the whole private namespace off the visitor port. Only the exact
// operations below can reach the writer, even from a bound owner.
export const privateOp = op => typeof op==="string" && op.startsWith("world.");

async function privateWorld(l,req,now,grant) {
  const binding=grant?.(l.home);
  if (!binding || req.key!==basename(binding[0]) || req.source!==binding[1].source)
    return reject("unbound");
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

// Both Room transports get the same refusal. A lost reply is not evidence
// that World rejected the action: it may already have happened.
const roomRefusals = new Set(["full","covered","moved","surface","stale","busy"]);
export async function handle(l,req,grant) {
  const now=l.clock();
  if (privateOp(req.op)) return privateWorld(l,req,now,grant);
  try {
    if (!Object.hasOwn(req,"op")) return {ok:true,layout:await l.move_book(req,now)};
    return await l.signal(req,now,l.clock);
  } catch (error) {
    const reason=error instanceof Error && error.message;
    if (roomRefusals.has(reason)) return reject(reason);
    return reject(reason==="bad-request" ? "invalid" : "unconfirmed");
  }
}
