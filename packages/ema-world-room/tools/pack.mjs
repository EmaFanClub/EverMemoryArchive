// Run from the source tree. No glob over the workspace or the user's home.
import { basename, extname, relative, resolve, isAbsolute } from "node:path";
import { lstatSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { encode, header } from "../runtime/contracts/assets.mjs";

const [kind, source, dest, ...rest] = process.argv.slice(2);
if (rest.length || !["avatar","hd0"].includes(kind) || !source || !dest ||
    extname(dest)!==(kind==="avatar"?".ema-avatar":".ema-room"))
  throw Error("pack.mjs avatar <model.bin> <out.ema-avatar> | hd0 <HD0> <out.ema-room>");
function allowed(file) {
  if (/snow/i.test(basename(file)) || lstatSync(file).isSymbolicLink())
    throw Error("Private assets and links cannot be packaged");
}
allowed(source);
let pack;
if (kind==="avatar") {
  const stat=lstatSync(source);
  if (!stat.isFile() || stat.size > 96*2**20 || extname(source)!==".bin") throw Error("Expected one appearance");
  const data=readFileSync(source);
  const h=header(data);
  if (h.format!=="ema.partner.v1" || /snow/i.test(JSON.stringify(h)))
    throw Error("Expected a non-private EMA appearance");
  // Verify the full skin and motion contract before writing anything.
  const { decodePartner, attachPartner }=await import("../runtime/rig/partner.ts");
  const { neutral }=await import("../runtime/rig/neutral.mjs");
  const { Group }=await import("three");
  const model=decodePartner(data.buffer.slice(data.byteOffset,data.byteOffset+data.length),h.actor);
  attachPartner(new Group(),neutral(model),model);
  pack=await encode("avatar",h.format,h.actor,new Map([["model.bin",data]]));
} else {
  console.error("HD0: Use locally only as permitted by the license; do not redistribute the original assets or the converted .ema-room file. https://booth.pm/ja/items/8963569");
  const root=realpathSync(source);
  function within(file) {
    allowed(file);
    const rel=relative(root,realpathSync(file));
    if (rel.startsWith("..") || isAbsolute(rel)) throw Error("Outside the room package");
    return file;
  }
  function checkTree(file) {
    if (!lstatSync(within(file)).isDirectory()) return;
    for (const name of readdirSync(file)) checkTree(resolve(file,name));
  }
  for (const name of ["Models","Textures","Materials","Prefabs"]) checkTree(resolve(root,name));
  const { openRoom }=await import("../runtime/server/hd0.mjs");
  const scene=openRoom(root), { bin }=scene.readRoom();
  const files=new Map([["room.bin",bin]]);
  const keys=new Set(header(bin).objects.map(o=>o.tex).filter(Boolean));
  for (const id of [...keys].sort()) files.set("tex/"+id,readFileSync(within(scene.textures[id])));
  pack=await encode("room","hd0-v1","hd0",files);
}
writeFileSync(dest,new Uint8Array(await pack.arrayBuffer()),{flag:"wx",mode:0o600});
console.log(kind,pack.size,"bytes verified, local only");
