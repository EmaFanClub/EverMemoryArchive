import * as fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { presentOrigin, validTaste, type OriginState, type Taste } from "./origin.js";

const filename = "origin-taste.json";
function read(dir: string): OriginState {
  const id = path.basename(dir);
  if (!fs.lstatSync(dir).isDirectory()) throw Error("directory");
  let fd;
  try {
    fd = fs.openSync(
      path.join(dir, filename),
      fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
    );
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return { id, revision: 0, editions: [] };
    throw e;
  }
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > 32768) throw Error("file");
    const data: OriginState = JSON.parse(fs.readFileSync(fd, "utf8"));
    if (
      data.id !== id ||
      !Number.isSafeInteger(data.revision) ||
      data.revision < 1 ||
      !Array.isArray(data.editions) ||
      !data.editions.length ||
      data.editions.length > 8 ||
      data.editions.some(
        (e, i) =>
          e.revision !== data.revision - i ||
          !Number.isSafeInteger(e.updated) ||
          (e.taste !== null && !validTaste(e.taste)),
      )
    )
      throw Error("edition");
    return data;
  } finally {
    fs.closeSync(fd);
  }
}

// Only an explicit author confirmation can replace an edition. A conversation never can.
export function setOrigin(dir: string, input: unknown) {
  const before = read(dir);
  const req = input as { id?: string; revision?: number; taste?: Taste | null; confirm?: boolean } | null;
  if (req?.confirm !== true || req.id !== before.id || !Number.isSafeInteger(req.revision) ||
      (req.taste !== null && !validTaste(req.taste))) return "invalid";
  if (req.revision !== before.revision) return "stale";
  if (JSON.stringify(req.taste) === JSON.stringify(before.editions[0]?.taste ?? null))
    return { state: before, changed: false };
  const revision = before.revision + 1;
  const next: OriginState = {
    id: before.id,
    revision,
    editions: [
      { revision, updated: Date.now(), taste: req.taste },
      ...before.editions.slice(0, 7),
    ],
  };
  const tmp = path.join(dir, filename + "." + randomUUID() + ".tmp");
  fs.writeFileSync(tmp, JSON.stringify(next), { flag: "wx", mode: 0o600 });
  try {
    fs.renameSync(tmp, path.join(dir, filename));
  } finally {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
  }
  return { state: next, changed: true };
}

// An absent file is revision zero. An unreadable one is not an empty preference.
export function currentOrigin(dir: string): OriginState | undefined {
  try {
    return read(dir);
  } catch {
    return undefined;
  }
}

export function withOrigin(dir: string, prompt: string): string {
  return presentOrigin(currentOrigin(dir), prompt);
}
