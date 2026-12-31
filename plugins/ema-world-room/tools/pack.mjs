// Run from the source tree. No glob over the workspace or the user's home.
import { basename, extname } from "node:path";
import { lstatSync, readFileSync, writeFileSync } from "node:fs";
import { encode, header } from "../runtime/contracts/assets.mjs";

const [kind, source, dest, ...rest] = process.argv.slice(2);
if (rest.length || kind!=="avatar" || !source || !dest || extname(dest)!==".ema-avatar")
  throw Error("pack.mjs avatar <model.bin> <out.ema-avatar>");

const stat=/snow/i.test(basename(source)) ? null : lstatSync(source);
if (!stat || stat.isSymbolicLink()) throw Error("Private assets and links cannot be packaged");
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
const pack=await encode(kind,h.format,h.actor,new Map([["model.bin",data]]));
writeFileSync(dest,new Uint8Array(await pack.arrayBuffer()),{flag:"wx",mode:0o600});
console.log(kind,pack.size,"bytes verified, local only");
