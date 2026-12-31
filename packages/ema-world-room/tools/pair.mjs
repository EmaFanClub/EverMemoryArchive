// Run only on the owner's computer, from the source workspace. No login,
// server launch, browser open or resident call is part of installation.
import { createHash, randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { openPackage } from "../runtime/contracts/assets.mjs";
import { launchPlan } from "../src/launcher.ts";

const valid=id=>typeof id==="string" && /^[a-zA-Z0-9_-]{1,80}$/.test(id);
const digest=b=>createHash("sha256").update(b).digest("hex");
const read=(name,max)=>{
  const f=lstatSync(name);
  if (!f.isFile()||f.size>max*2**20) throw Error("Invalid input");
  return readFileSync(name);
};
const root=join(process.env.LOCALAPPDATA??".","EMA");
const directory=join(root,"Rooms"),device=join(directory,"device.json");

function currentPair(project,actor,visit) {
  if(!process.env.LOCALAPPDATA || !valid(project) || !valid(actor) || realpathSync(directory)!==resolve(directory))
    throw Error("Unexpected pairing path");
  const binding=JSON.parse(read(device,1));
  if(binding.v!==1 || binding.project!==project || binding.actor!==actor || !valid(binding.visit) ||
     (visit!==undefined && binding.visit!==visit)) throw Error("Not the installed device");
  const host=join(root,"HD0-Visit",binding.visit),endpoint=join(host,"room.json");
  if(realpathSync(host)!==resolve(host) || !lstatSync(endpoint).isFile()) throw Error("Unexpected pairing path");
  const original=read(endpoint+".workbench",1),grant=JSON.parse(original);
  if(grant.v!==1 || grant.actor!==actor || grant.project!==project || !/^[a-f0-9]{64}$/.test(grant.proof))
    throw Error("Not the installed pairing");
  return {endpoint,original,grant};
}

// Hash only the paired program's two public modules, without running either.
if(process.argv.slice(2).some(arg=>arg==="--inspect" || arg.startsWith("--inspect="))){
  try {
    const {values:{project,actor}}=parseArgs({options:{
      inspect:{type:"boolean"},project:{type:"string"},actor:{type:"string"},
    }});
    const {endpoint,grant}=currentPair(project,actor);
    const {cwd}=await launchPlan(grant.launcher,endpoint,actor,"installed");
    const hash=name=>{
      const file=join(cwd,"server",name);
      if(realpathSync(file)!==file || lstatSync(file).nlink!==1) throw Error("Unexpected module");
      return digest(read(file,1));
    };
    console.log(JSON.stringify({identity:hash("identity.mjs"),resident:hash("resident.mjs")}));
  } catch {
    console.error("Cannot inspect the paired Room program.");
    process.exit(1);
  }
  process.exit(0);
}

const { values:args }=parseArgs({options:{
  ...Object.fromEntries(["project","visit","actor","room","avatar","label","launcher","host","assets","features"]
    .map(k=>[k,{type:"string"}])),
  "update-launcher":{type:"boolean"},
}});
const {project,visit,actor,room,avatar,label,launcher,assets,features}=args;
const update=args["update-launcher"];
if (!valid(project)||!valid(actor)||!launcher||
    (update?(room||avatar||label):(!valid(visit)||!args.host||!room||!avatar))||
    !process.env.LOCALAPPDATA || (label && !/^[\p{L}\p{N} ·_-]{1,40}$/u.test(label)))
  throw Error("pair.mjs --project ID --actor ID --launcher ENTRY (--update-launcher | --visit ID --host HOST --room FILE --avatar FILE [--label NAME] [--assets DIR] [--features LIST])");
const current=update ? currentPair(project,actor,visit) : undefined;
const endpoint=current?.endpoint ?? join(root,"HD0-Visit",visit,"room.json");
const host=dirname(endpoint);
const installed=join(host,"installed");
const pair=endpoint+".workbench";
if (!current && (realpathSync(host)!==resolve(host) || !lstatSync(endpoint).isFile() ||
    existsSync(installed)||existsSync(device)||existsSync(pair)))
  throw Error("Check the local visit and pairing");
if(current){
  // The installed binding is authoritative. Old CLI arguments may confirm it, never change it.
  const active=current.grant.launcher;
  await launchPlan(active,endpoint,actor,"installed");
  if(realpathSync(installed)!==resolve(installed) ||
     (args.host!==undefined && args.host!==active.host) ||
     (assets!==undefined && realpathSync(assets)!==active.assets) ||
     (features!==undefined && features!==(active.features??[]).join(",")))
    throw Error("Not the installed launcher settings");
}
const scene=read(update ? join(installed,"world.ema-room") : room,256);
const model=read(update ? join(installed,"resident.ema-avatar") : avatar,96);
const world=await openPackage(new Blob([scene]),"room");
const resident=await openPackage(new Blob([model]),"avatar");
if(world.adapter!=="hd0-v1" || resident.adapter!=="ema.partner.v1" || resident.id!==actor)
  throw Error("Appearance does not match this resident");
const path=realpathSync(launcher);
const grant=current?.grant ?? {
  v:1,actor,project,label:label||actor,proof:randomBytes(32).toString("hex"),
  world:digest(scene),avatar:digest(model),
  launcher:{runtime:"penguin-v1",host:args.host,
    ...(assets && {assets:realpathSync(assets)}), ...(features && {features:features.split(",")})},
};
if(current && (grant.world!==digest(scene) || grant.avatar!==digest(model))) throw Error("Not the installed pairing");
grant.launcher={...grant.launcher,path,hash:digest(read(path,1))};
await launchPlan(grant.launcher,endpoint,actor);
if(current){
  const pending=pair+"."+randomBytes(12).toString("hex");
  writeFileSync(pending,JSON.stringify(grant),{flag:"wx",mode:0o600});
  try {
    const latest=currentPair(project,actor,visit);
    if(latest.endpoint!==endpoint || !latest.original.equals(current.original))throw Error("Pairing changed");
    renameSync(pending,pair);
  } catch(error){unlinkSync(pending);throw error;}
  console.log("Updated the host entry only. Pairing and installed assets preserved.");
  process.exit(0);
}
const written=[];
function save(path,data) {
  writeFileSync(path,data,{flag:"wx",mode:0o600});
  written.push(path);
  if(digest(readFileSync(path))!==digest(data))throw Error("Copy failed");
}
mkdirSync(directory,{recursive:true});
if (realpathSync(directory)!==resolve(directory)) throw Error("Unexpected device directory");
mkdirSync(installed);
try {
  save(join(installed,"world.ema-room"),scene);
  save(join(installed,"resident.ema-avatar"),model);
  save(pair,JSON.stringify(grant));
  save(device,JSON.stringify({v:1,visit,project,actor}));
} catch (error) {
  for (const p of written.reverse()) unlinkSync(p);
  rmdirSync(installed);
  throw error;
}
console.log("Installed one room and one resident appearance. Local player unchanged.");
