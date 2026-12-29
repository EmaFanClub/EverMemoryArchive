import { basename } from "node:path";
import { exact, reject } from "../io.mjs";
import { permitted } from "./identity.mjs";

async function privateWorld(l,req,now,grant) {
  const binding=grant?.(l.home);
  if (!binding || req.key!==basename(binding[0]) || req.source!==binding[1].source)
    return reject("unbound");
  const keys=["op","key","source"];
  if (req.op==="world.view" && exact(req,keys)) return {ok:true,frame:await l.interact({op:"view"},now)};
  if (req.op==="world.choose" && exact(req,[...keys,"selection"])) return l.interact({op:"select",selection:req.selection},now);
  if (req.op==="world.device" && exact(req,[...keys,"session"]))
    return permitted(binding,req.session,Math.trunc(now*1000)) ?
      l.interact({op:"medium",selection:req.session},now) : reject("unbound");
  return reject("invalid");
}

export async function handle(l,req,grant) {
  const now=l.clock();
  if (!Object.hasOwn(req,"op")) return {ok:true,layout:await l.move_book(req,now)};
  if (["world.view","world.choose","world.device"].includes(req.op)) return privateWorld(l,req,now,grant);
  return l.signal(req,now,l.clock);
}
