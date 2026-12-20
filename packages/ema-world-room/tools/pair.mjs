// Run only on the owner's computer, from the source workspace. No login,
// server launch, browser open or resident call is part of installation.
import { createHash, randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { openPackage } from "../workbenches/room/ui/packages.mjs";

const { values:args }=parseArgs({options:Object.fromEntries(
  ["project","visit","actor","room","avatar","label","launcher","python"].map(k=>[k,{type:"string"}])
)});
const {project,visit,actor,room,avatar,label,launcher,python}=args;
const valid=id=>typeof id==="string" && /^[a-zA-Z0-9_-]{1,80}$/.test(id);
if (!valid(project)||!valid(visit)||!valid(actor)||!room||!avatar||!!launcher!==!!python||
    !process.env.LOCALAPPDATA || (label && !/^[\p{L}\p{N} ·_-]{1,40}$/u.test(label)))
  throw Error("pair.mjs --project ID --visit ID --actor ID --room FILE --avatar FILE [--label NAME] [--launcher FILE --python FILE]");
const root=join(process.env.LOCALAPPDATA,"EMA");
const host=join(root,"HD0-Visit",visit);
const endpoint=join(host,"room.json");
const installed=join(host,"installed");
const pair=endpoint+".workbench";
const directory=join(root,"Rooms"),device=join(directory,"device.json");
if (realpathSync(host)!==resolve(host) || !lstatSync(endpoint).isFile() ||
    existsSync(installed)||existsSync(device)||existsSync(pair))
  throw Error("An unpaired local room host is required");
const digest=b=>createHash("sha256").update(b).digest("hex");
const read=(name,max)=>{
  const f=lstatSync(name);
  if (!f.isFile()||f.size>max*2**20) throw Error("Invalid input");
  return readFileSync(name);
};
const scene=read(room,256), model=read(avatar,96);
const world=await openPackage(new Blob([scene]),"room");
const resident=await openPackage(new Blob([model]),"avatar");
if(world.adapter!=="hd0-v1" || resident.adapter!=="ema.partner.v1" || resident.id!==actor)
  throw Error("Appearance does not match this resident");
const grant={v:1,actor,project,label:label||actor,proof:randomBytes(32).toString("hex"),
  world:digest(scene),avatar:digest(model)};
if (launcher) {
  const path=realpathSync(launcher),interpreter=realpathSync(python);
  if (basename(path)!=="room.py"||basename(interpreter).toLowerCase()!=="python.exe")
    throw Error("Expected the owner's existing room launcher");
  grant.launcher={path,hash:digest(read(path,1)),python:interpreter};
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
