// A separate, time-bounded entrance for the local Penguin workbench. It never
// exposes the standalone bookmark, including to the embedding document.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname,join } from "node:path";

const digest=data=>createHash("sha256").update(data).digest("hex");

export async function installedHome(file,identity,now=Date.now) {
  if (!file || !existsSync(file)) return null;
  const raw=readFileSync(file,"utf8"), d=JSON.parse(raw);
  if (d.v!==1 || d.actor!==identity.id || !/^[0-9a-f]{64}$/.test(d.proof) ||
      !/^[a-zA-Z0-9_-]{1,80}$/.test(d.project)) throw Error("Room pairing mismatch");
  const { openPackage }=await import("../../../../packages/ema-world-room/workbenches/room/ui/packages.mjs");
  async function install(name,kind,expected) {
    const bytes=readFileSync(join(dirname(file),"installed",name));
    if (digest(bytes)!==expected) throw Error("Installed asset changed");
    return openPackage(new Blob([bytes]),kind);
  }
  const world=await install("world.ema-room","room",d.world);
  const model=await install("resident.ema-avatar","avatar",d.avatar);
  if (world.adapter!=="hd0-v1" || model.adapter!=="ema.partner.v1" || model.id!==identity.id)
    throw Error("Installed appearance mismatch");
  const data=Buffer.from(model.data);
  const room=Buffer.from(world.data);
  const textures=new Map();
  for (const [name,item] of world.files)
    if (name.startsWith("tex/")) textures.set(name,Buffer.from(item.buffer,item.byteOffset,item.byteLength));

  const seen=new Map(),leases=new Map();
  const sign=msg=>createHmac("sha256",d.proof).update(msg).digest("hex");
  function current() {
    try {return raw===readFileSync(file,"utf8");} catch {return false;}
  }
  function issue(headers) {
    const msg=headers["x-ema-visit"], proof=headers["x-ema-proof"];
    if (!current() || typeof msg!=="string" || typeof proof!=="string" ||
        !/^[a-f0-9]{64}$/.test(proof) ||
        !timingSafeEqual(Buffer.from(sign("open|"+msg)),Buffer.from(proof))) return;
    const [origin,actor,project,nonce,time,extra]=msg.split("|");
    const start=now();
    if (!/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::[1-9][0-9]{0,4})?$/.test(origin) ||
        actor!==identity.id || project!==d.project || extra!==undefined ||
        !/^[a-f0-9]{48}$/.test(nonce) || !/^\d{13}$/.test(time) ||
        Math.abs(start-Number(time))>15000) return;
    for (const [key,end] of seen) if (start>=end) seen.delete(key);
    for (const [id,lease] of leases) if (start>=lease.end) leases.delete(id);
    if (seen.has(nonce) || leases.size>=32) return;
    seen.set(nonce,start+31000);
    const id=randomBytes(24).toString("hex");
    leases.set(id,{origin,end:start+30000,entered:false});
    return {id,signature:sign("frame|"+msg+"|"+id)};
  }
  function resolve(req) {
    const key=req.url.slice(1,49);
    const lease=leases.get(key);
    if (!lease || req.url[0]!=="/" || req.url[49]!=="/" || now()>=lease.end) return;
    const path=req.url.slice(50), document=path==="" || path.split("?")[0]==="index.html";
    if (document) {
      if (req.method!=="GET" || req.headers["sec-fetch-dest"]!=="iframe" || !current()) return;
      if (lease.entered && req.headers["sec-fetch-site"]!=="same-origin") return;
      lease.entered=true;
    } else if (!lease.entered || req.headers["sec-fetch-site"]!=="same-origin") return;
    lease.end=now()+30*60000;
    return {path:path||"index.html",origin:lease.origin};
  }
  return {issue,resolve,room,textures,partner:{data,hash:digest(data)}};
}
