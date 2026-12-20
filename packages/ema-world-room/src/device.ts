import { createHash,createHmac,randomBytes,timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { isAbsolute,join,basename } from "node:path";
import { execFile } from "node:child_process";
import { Hono } from "hono";

type Program = { path: string; hash: string; python: string };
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
  if (pair.v!==1 || !slug.test(pair.actor) || pair.actor!==descriptor.actor ||
      pair.project!==project || !/^[0-9a-f]{64}$/.test(pair.proof)) throw Error("pair");
  return {pair, endpoint};
}

// Optional, owner-installed local launcher. Never run a program on a status
// check, an identity mismatch, a timeout or any response from a different host.
let starting:Promise<void>|undefined;
async function start(program:Program) {
  const {path,python,hash}=program;
  if (process.platform!=="win32" || !isAbsolute(python) || !isAbsolute(path) ||
      basename(path)!=="room.py" || basename(python).toLowerCase()!=="python.exe" ||
      createHash("sha256").update(await readFile(path)).digest("hex")!==hash)
    throw Error("launcher");
  if (!starting) starting=new Promise<void>((resolve,reject)=>{
    execFile(python,["-I","-B","-X","utf8",path,"--serve"],{
      windowsHide:true,timeout:37000, maxBuffer:8192, shell:false,
    },error=>error?reject(Error("start")):resolve());
  }).finally(()=>{starting=undefined;});
  await starting;
}

async function ticket(endpoint:string,pair:Pair,origin:string) {
  const {port}=await read(endpoint);
  if (!Number.isInteger(port)||port<1024||port>65535) throw Error("room");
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
      if(action==="status") return c.json({paired:true,label:pair.label});
      let url;
      try { url=await ticket(endpoint,pair,u.origin); }
      catch(e) {
        if (!pair.launcher || (e as {cause?:NodeJS.ErrnoException}).cause?.code!=="ECONNREFUSED") throw e;
        await start(pair.launcher);
        url=await ticket(endpoint,pair,u.origin);
      }
      return c.json({paired:true,url});
    } catch { return c.json({error:"home"},503); }
  });
  return app;
}
