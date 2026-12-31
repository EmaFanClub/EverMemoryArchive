import { createHmac,randomBytes,timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { launchPlan, type Program, type RoomLaunch } from "./launcher.js";
import type { ProjectAccess, ProjectMachines } from "./index.js";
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

// UseEma shares the child's readiness. Each frame still gets its own ticket.
class EntryError extends Error {}
async function open(endpoint:string,pair:Pair,origin:string, requireLaunch:()=>RoomLaunch) {
  const {port}=await read(endpoint);
  if (!Number.isInteger(port)||port<1024||port>65535) throw Error("room");
  if (pair.launcher?.runtime !== "penguin-v1") throw new EntryError("upgrade");
  const plan = await launchPlan(pair.launcher,endpoint,pair.actor,"installed")
    .catch(() => { throw new EntryError("installation"); });
  const start=requireLaunch();
  try { await start(plan, port); }
  catch { throw new EntryError("startup"); }
  try { return await ticket(port,pair,origin); }
  catch { throw new EntryError("confirmation"); }
}

const notices = {
  access: "请使用当前项目的管理员账户在本机打开。",
  pairing: "这台电脑尚未配对这位伙伴的家，请检查当前项目和房间配对。",
  machine: "请在 Penguin 的机器列表中连接这位伙伴所在的主机，再重试。",
  service: "本机房间服务尚未就绪，请在 Penguin 启用 EMA 工坊后重试。",
  upgrade: "请更新这台电脑的房间入口，已安装的资源包可以保留。",
  binding: "请检查这台电脑的房间配对设置。",
};

export function homeRoutes(launcher:()=>RoomLaunch|undefined, access: ProjectAccess, machines: ProjectMachines) {
  const app=new Hono();
  app.post("/:action",async c=>{
    c.header("Cache-Control","no-store");
    const u=new URL(c.req.url), h=c.req.raw.headers;
    const action=c.req.param("action");
    const project=h.get("x-ema-project");
    // Version 2 only narrows the owner's existing pairing. Older plugins
    // reject it rather than ignoring the requested destination.
    const targeted=h.get("x-ema-room")==="2";
    const actor=h.get("x-ema-actor"), machine=h.get("x-ema-machine");
    const source=targeted && action==="status" && actor===null && machine===null;
    const refuse=(stage:keyof typeof notices,status:403|409|503)=>
      c.json({error:"home",stage,message:notices[stage]},status);
    // The binding can disappear on unload. A status check resolves it only;
    // an open resolves it just before handing the verified plan to UseEma.
    const requireLaunch=()=>{
      const start=launcher();
      if (!start) throw new EntryError(targeted?"service":"startup");
      return start;
    };
    if (!["status","open"].includes(action) || !project || !slug.test(project) ||
        !["127.0.0.1","localhost"].includes(u.hostname) ||
        !["http:","https:"].includes(u.protocol) || u.search ||
        h.get("origin")!==u.origin || h.get("sec-fetch-site")!=="same-origin" ||
        (targeted ? !source && (!actor || !slug.test(actor) || (machine!==null && !slug.test(machine)))
          : h.get("x-ema-room")!=="1" || actor!==null || machine!==null) ||
        h.has("forwarded") || h.has("x-forwarded-host") ||
        h.has("x-forwarded-for") || h.has("transfer-encoding") || Number(h.get("content-length"))!==0)
      return c.json({error:"local"},403);
    if (targeted) {
      const {user,sessionVia}=c.var as {user?:{userId?:string;isAdmin?:boolean};sessionVia?:string};
      if (!user?.userId || user.isAdmin!==true || (sessionVia!=="desktop" && sessionVia!=="password"))
        return refuse("access",403);
      if (!access.find(user.userId,project)) return refuse("access",403);
    }
    try {
      const home=await resident(project);
      if (source) {
        // Read the project's local directory only. projectApis dials peers.
        const launcher=home?.pair.launcher;
        const peer=launcher?.runtime==="penguin-v1" && launcher.host!=="@actor"
          ? machines.list(project).find(m=>!m.local && m.installed && m.alias===launcher.host)
          : undefined;
        return c.json({machineId:peer?.machineId ?? null});
      }
      if (!home) return targeted ? refuse("pairing",409) : c.json({paired:false});
      const {pair,endpoint}=home;
      if (targeted) {
        if (pair.actor!==actor) return refuse("pairing",409);
        if (pair.launcher?.runtime!=="penguin-v1") return refuse("upgrade",503);
        const host=pair.launcher.host;
        if ((host==="@actor")!==(machine===null)) return refuse("pairing",409);
        if (machine!==null) {
          const peers=await machines.projectApis(project).catch(()=>[]);
          const peer=peers.find(p=>p.machineId===machine);
          if (!peer?.api) return refuse("machine",503);
          if (peer.alias!==host) return refuse("pairing",409);
        }
      }
      if(action==="status") {
        if (targeted) requireLaunch();
        return c.json({paired:true,label:pair.label,
          host: pair.launcher?.runtime==="penguin-v1" ? "embedded" : "legacy"});
      }
      const url=await open(endpoint,pair,u.origin,requireLaunch);
      return c.json({paired:true,url});
    } catch (e) {
      // Fixed stages only. Never expose diagnostics, grants, paths or ports.
      if (targeted && !(e instanceof EntryError)) return refuse("binding",503);
      if (e instanceof EntryError && e.message==="service") return refuse("service",503);
      return c.json({error:"home",stage:e instanceof EntryError ? e.message : "binding"},503);
    }
  });
  return app;
}
