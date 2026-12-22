// Synchronous under the single resident lease. A corrupt file is not a new home.
import { lstatSync, readFileSync, writeFileSync, renameSync, unlinkSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";

export const record = x => !!x && typeof x === "object" && !Array.isArray(x);
export const exact = (x, keys) => record(x) && Object.keys(x).length === keys.length && keys.every(k => Object.hasOwn(x,k));
export const digest = x => createHash("sha256").update(x).digest("hex");
export const key = x => typeof x === "string" && /^[a-f0-9]{64}$/.test(x);
export const reject = reason => ({ok:false, reason});
export function owned(path, directory = false, maxBytes = 32768) {
  try {
    const s = lstatSync(path);
    return typeof process.getuid === "function" && s.uid === process.getuid() && !(s.mode & 0o077) &&
      (directory ? s.isDirectory() : s.isFile() && s.nlink === 1 && (maxBytes == null || s.size <= maxBytes));
  } catch { return false; }
}
export function read(path, fallback = {}) {
  const s = lstatSync(path, {throwIfNoEntry:false});
  if (!s) return fallback;
  if (!s.isFile() || s.nlink !== 1) throw Error("invalid file");
  return JSON.parse(readFileSync(path, "utf8"));
}
export function save(path, data) {
  const tmp = path + "." + randomUUID();
  try {
    writeFileSync(tmp, JSON.stringify(data), {flag:"wx", mode:0o600, flush:true});
    renameSync(tmp, path);
  } catch (err) {
    if (err.code !== "EEXIST") try { unlinkSync(tmp); } catch {}
    throw err;
  }
}
