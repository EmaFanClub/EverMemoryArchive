import * as fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { describe, validTaste, type OriginState, type Taste } from "../origin-taste.js";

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

// Only the explicit Studio editor calls this. Never accept an inferred preference from a conversation.
export function originRequest(dir: string, method: string, body: unknown) {
  const headers = { "cache-control": "no-store" };
  const error = (status: number, message: string) => ({
    headers,
    status,
    body: { error: message },
  });
  try {
    const before = read(dir);
    if (method === "GET") return { headers, status: 200, body: before };
    if (method !== "POST") return error(405, "仅支持读取和确认应用。");
    const req = body as { id?: string; revision?: number; taste?: Taste | null; confirm?: boolean };
    if (
      !req ||
      req.confirm !== true ||
      req.id !== before.id ||
      !Number.isSafeInteger(req.revision) ||
      (req.taste !== null && !validTaste(req.taste))
    )
      return error(400, "请核对角色、设定和确认状态。");
    if (req.revision !== before.revision) return error(409, "另一处已更新设定，请重新加载后核对。");
    if (JSON.stringify(req.taste) === JSON.stringify(before.editions[0]?.taste ?? null))
      return { headers, status: 200, body: before };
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
    return { headers, status: 200, body: next };
  } catch {
    return error(409, "无法安全读写出场设定，原有内容未覆盖。");
  }
}

// An absent file is revision zero. An unreadable one is not an empty preference.
export function currentOrigin(dir: string): OriginState | undefined {
  try {
    return read(dir);
  } catch {
    return undefined;
  }
}

export function activeTaste(dir: string): Taste | undefined {
  return currentOrigin(dir)?.editions[0]?.taste ?? undefined;
}

export function withOrigin(dir: string, prompt: string): string {
  return presentOrigin(currentOrigin(dir), prompt);
}

// Render from the same snapshot that accepted the optional reading suggestions.
export function presentOrigin(doc: OriginState | undefined, prompt: string): string {
  if (!doc) return prompt;
  const edition = doc.editions[0];
  if (!edition) return prompt;
  const lines = edition.taste
    ? [
        "这是创作者对角色倾向的说明，以本版为准。不是来信、任务或对方的喜好，也不说明从何时开始。保留真实经历，不为设定补写过去或编造转变。",
        ...describe(edition.taste),
        "喜欢不代表已经读过或听过。只根据真实经历说起具体作品，可以搁下、改观、独自享受。不替对方决定品味，不必每次都谈爱好。",
        "普通对话可以改变相处方式，不是对这些初始偏好的改写。",
      ]
    : ["此前的出场补充不再适用。沿用原有角色和真实经历。"];
  return (
    '<OriginTaste source="author" kind="disposition" revision="' +
    doc.revision +
    '">\n' +
    lines.join("\n") +
    "\n</OriginTaste>\n" +
    prompt
  );
}
