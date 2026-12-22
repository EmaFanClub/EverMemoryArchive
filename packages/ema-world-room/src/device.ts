import { createHmac,randomBytes,timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { startRoom, type Program } from "./launcher.js";
import { Hono } from "hono";

type Pair = {
  v: number; actor: string; project: string; label: string; proof: string;
  launcher?: Program;
};
const slug = /^[A-Za-z0-9_-]{1,80}$/;
const read = async (path:string) => JSON.parse(await readFile(path,"utf8"));

// Device provisioning is separate from the asset installer. A manifest from
// another person is never authority to pick a process, a host or a resident.
async function resident(project:string) {
  if (!process.env.LOCALAPPDATA) return;
  const root=join(process.env.LOCALAPPDATA,"EMA");
  let descriptor;
  try { descriptor=await read(join(root,"Rooms","device.json")); }
  catch (e) { if ((e as NodeJS.ErrnoException).code==="ENOENT") return; throw e; }
  if (descriptor.project !== project) return;
  if (descriptor.v!==1 || typeof descriptor.visit!=="string" || !slug.test(descriptor.visit))
    throw Error("device");
  const endpoint=join(root,"HD0-Visit",descriptor.visit,"room.json");
  const pair:Pair=await read(endpoint+".workbench");
  if (pair.v!==1 || typeof pair.actor!=="string" || !slug.test(pair.actor) || pair.actor!==descriptor.actor ||
      pair.project!==project || typeof pair.proof!=="string" || !/^[0-9a-f]{64}$/.test(pair.proof)) throw Error("pair");
  return {pair, endpoint};
}

async function ticket(port:number,pair:Pair,origin:string) {
  const address="http://127.0.0.1:"+port;
  const nonce=randomBytes(24).toString("hex");
  const sign=(input:string)=>createHmac("sha256",pair.proof).update(input).digest("hex");
  const challenge=[origin,pair.actor,pair.project,nonce,Date.now()].join("|");
  const result=await fetch(address+"/workbench",{
    method:"POST",redirect:"error",signal:AbortSignal.timeout(3500),
    headers:{"x-ema-visit":challenge,"x-ema-proof":sign("open|"+challenge)}
  });
  if (!result.ok) throw Error("unavailable");
  const {id,signature}=await result.json() as {id:string;signature:string};
  if(!/^[a-f0-9]{48}$/.test(id)||!/^[a-f0-9]{64}$/.test(signature)||
     !timingSafeEqual(Buffer.from(signature),Buffer.from(sign("frame|"+challenge+"|"+id))))
    throw Error("confirmation");
  return address+"/"+id+"/";
}

// Share a cold start, never a ticket. Never launch on status, a timeout, a
// protocol error or any response from another process listening on this port.
const starting = new Map<string,Promise<void>>();
class EntryError extends Error {}
async function open(endpoint:string,pair:Pair,origin:string) {
  const {port}=await read(endpoint);
  if (!Number.isInteger(port)||port<1024||port>65535) throw Error("room");
  try { return await ticket(port,pair,origin); }
  catch(e) {
    if ((e as {cause?:NodeJS.ErrnoException}).cause?.code!=="ECONNREFUSED") throw new EntryError("handshake");
    if (!pair.launcher) throw new EntryError("offline");
    if (pair.launcher.runtime!=="penguin-v1") throw new EntryError("upgrade");
    if (!starting.has(endpoint)) {
      const startup = startRoom(pair.launcher,endpoint,pair.actor,port).finally(()=>starting.delete(endpoint));
      starting.set(endpoint,startup);
    }
    try { await starting.get(endpoint); }
    catch(e) { throw new EntryError(e instanceof Error && e.message==="room start" ? "startup" : "installation"); }
    try { return await ticket(port,pair,origin); }
    catch { throw new EntryError("confirmation"); }
  }
}

export function homeRoutes() {
  const app=new Hono();
  app.post("/:action",async c=>{
    c.header("Cache-Control","no-store");
    const u=new URL(c.req.url), h=c.req.raw.headers;
    const action=c.req.param("action");
    const project=h.get("x-ema-project");
    if (!["status","open"].includes(action) || !project || !slug.test(project) ||
        !["127.0.0.1","localhost"].includes(u.hostname) ||
        !["http:","https:"].includes(u.protocol) || u.search ||
        h.get("origin")!==u.origin || h.get("sec-fetch-site")!=="same-origin" ||
        h.get("x-ema-room")!=="1" || h.has("forwarded") || h.has("x-forwarded-host") ||
        h.has("x-forwarded-for") || h.has("transfer-encoding") || Number(h.get("content-length"))!==0)
      return c.json({error:"local"},403);
    try {
      const home=await resident(project);
      if (!home) return c.json({paired:false});
      const {pair,endpoint}=home;
      if(action==="status") return c.json({paired:true,label:pair.label,
        host: !pair.launcher ? "external" : pair.launcher.runtime==="penguin-v1" ? "embedded" : "legacy"});
      const url=await open(endpoint,pair,u.origin);
      return c.json({paired:true,url});
    } catch (e) {
      // Fixed stages only. Never expose diagnostics, grants, paths or ports.
      return c.json({error:"home",stage:e instanceof EntryError ? e.message : "binding"},503);
    }
  });
  return app;
}
