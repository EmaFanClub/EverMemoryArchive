import {readFileSync, statSync} from "node:fs";
import {createHash} from "node:crypto";

// A single bounded pack chosen at startup, never a path supplied over HTTP.
export function readPartner(path,actor) {
  const file=statSync(path);
  if (!file.isFile() || file.size < 12 || file.size > 64*1024*1024) throw Error("Invalid appearance");
  const data=readFileSync(path), len=data.readUInt32LE(0);
  if(len>262144 || 4+len>=data.byteLength) throw Error("Appearance header");
  const info=JSON.parse(data.subarray(4,4+len).toString("utf8"));
  if(info.format!=="ema.partner.v1" || info.actor!==actor) throw Error("Appearance belongs to another resident");
  return {data,hash:createHash("sha256").update(data).digest("hex")};
}
