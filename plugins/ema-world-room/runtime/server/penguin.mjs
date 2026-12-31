// A separate, time-bounded entrance for the local Penguin workbench. It never
// exposes the standalone bookmark, including to the embedding document.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, lstatSync, openAsBlob, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { contents, openPackage } from "../contracts/assets.mjs";

const digest=data=>createHash("sha256").update(data).digest("hex");

async function install(directory,name,kind,expected) {
  const file=join(directory,name);
  let bytes;
  try {
    const stat=lstatSync(file);
    if (!stat.isFile() || stat.size>(kind==="room"?256:96)*2**20) throw Error();
    bytes=readFileSync(file);
  } catch { throw Error("Cannot read installed asset"); }
  if (digest(bytes)!==expected) throw Error("Installed asset changed");
  return openPackage(new Blob([bytes]),kind);
}

// Only the owner's pairing command supplies a new source. An installed grant
// pins one file, never a directory, lookup path or download destination.
export async function pairedWorld(directory,grant,source) {
  if (grant && !Object.hasOwn(grant,"worldSource"))
    return {scene:await install(directory,"world.ema-room","room",grant.world)};
  try {
    const worldSource=grant ? grant.worldSource : resolve(source);
    if (typeof worldSource!=="string" || !isAbsolute(worldSource) || /^[\\/]{2}/.test(worldSource) ||
        !/^[^:]+\.(?:zip|unitypackage|ema-room)$/i.test(basename(worldSource)) ||
        realpathSync(worldSource)!==worldSource || !lstatSync(worldSource).isFile()) throw Error();
    const hd0=/\.ema-room$/i.test(worldSource) ? null : await import("../../../ema-world-room-hd0/src/acquire.ts");
    const file=await openAsBlob(worldSource);
    if (!file.size || file.size>(hd0 ? hd0.HD0_MAX_BYTES : 256*2**20)) throw Error();
    const hash=createHash("sha256");
    for await (const chunk of file.stream()) hash.update(chunk);
    const world=hash.digest("hex");
    if (grant && world!==grant.world) throw Error();
    const scene=hd0 ? contents({kind:"room",id:"hd0",adapter:"hd0-v1"},await hd0.acquireHD0(file))
      : await openPackage(file,"room");
    return {scene,world,worldSource};
  } catch { throw Error("Cannot verify the local HD0 ZIP, .unitypackage or existing .ema-room"); }
}

export async function installedHome(file,identity,now=Date.now) {
  if (!file || !existsSync(file)) return null;
  const raw=readFileSync(file,"utf8"), d=JSON.parse(raw);
  if (d.v!==1 || d.actor!==identity.id || !/^[0-9a-f]{64}$/.test(d.proof) ||
      !/^[a-zA-Z0-9_-]{1,80}$/.test(d.project)) throw Error("Room pairing mismatch");
  const directory=join(dirname(file),"installed");
  const {scene:world}=await pairedWorld(directory,d);
  const model=await install(directory,"resident.ema-avatar","avatar",d.avatar);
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
