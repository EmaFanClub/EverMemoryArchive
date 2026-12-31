// Local files in a paired residence. A corrupt file is never a new home.
import { lstatSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";

export const pipe = (home: string) => join(home, "books.sock");

export const record = (x: unknown): x is Record<string, unknown> =>
  x !== null && typeof x === "object" && !Array.isArray(x);
export const exact = (x: unknown, keys: readonly string[]): x is Record<string, unknown> =>
  record(x) && Object.keys(x).length === keys.length && keys.every(k => Object.hasOwn(x, k));
export const digest = (x: string | Uint8Array) => createHash("sha256").update(x).digest("hex");
export const key = (x: unknown): x is string => typeof x === "string" && /^[a-f0-9]{64}$/.test(x);
export const reject = (reason: string) => ({ok: false as const, reason});

export function owned(path: string, directory = false, maxBytes: number | null = 32768) {
  try {
    const s = lstatSync(path);
    return typeof process.getuid === "function" && s.uid === process.getuid() && !(s.mode & 0o077) &&
      (directory ? s.isDirectory() : s.isFile() && s.nlink === 1 && (maxBytes == null || s.size <= maxBytes));
  } catch { return false; }
}

export function read(path: string, fallback: unknown = {}): unknown {
  const s = lstatSync(path, { throwIfNoEntry: false });
  if (!s) return fallback;
  if (!s.isFile() || s.nlink !== 1) throw Error("invalid file");
  return JSON.parse(readFileSync(path, "utf8"));
}
