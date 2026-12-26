import { basename, dirname } from "node:path";
import { exact, reject } from "../io.mjs";
import { permitted } from "./identity.mjs";

async function privateWorld(l,req,now,projection) {
  const binding=projection?.(l.home);
  if (!binding || req.key!==basename(dirname(binding[0])) || req.source!==binding[1].source)
    return reject("unbound");
  const keys=["op","key","source"];
  if (req.op==="world.view" && exact(req,keys)) return {ok:true,frame:await l.interact({op:"view"},now)};
  if (req.op==="world.choose" && exact(req,[...keys,"selection"])) return l.interact({op:"select",selection:req.selection},now);
  if (req.op==="world.device" && exact(req,[...keys,"session"]))
    return permitted(binding,req.session,Math.trunc(now*1000)) ?
      l.interact({op:"medium",selection:req.session},now) : reject("unbound");
  return reject("invalid");
}

export async function handle(l,req,projection) {
  const now=l.clock();
  if (!Object.hasOwn(req,"op")) return {ok:true,layout:await l.move_book(req,now)};
  if (["world.view","world.choose","world.device"].includes(req.op)) return privateWorld(l,req,now,projection);
  if (req.op==="eye") return l.contact.view.deliver(l,req,now);
  const reply=await l.signal(req,now,l.clock);
  if (reply?.ok && ["near","call","visit"].includes(req.op)) {
    const view=l.contact.view.publicView(l,req.client,l.clock());
    if (view) reply.eyes=view;
  }
  return reply;
}
