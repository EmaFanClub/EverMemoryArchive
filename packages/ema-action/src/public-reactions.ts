import fs from "node:fs";
import path from "node:path";

/** An optional read-only, licensed illustration catalogue. This is NOT the personal vault. */
export interface PublicReaction {
  name: string;
  filePath: string;
  sha256: string;
  key: string;
}

export function publicReactions(dataDir: string): PublicReaction[] {
  const dir = path.join(dataDir, "public-reactions");
  const doc = path.join(dir, "index.json");
  try {
    if (!fs.lstatSync(dir).isDirectory() || !fs.lstatSync(path.join(dir, "LICENSE")).isFile()) return [];
    const index = fs.lstatSync(doc);
    if (!index.isFile() || index.size > 512000) return [];
    const info = JSON.parse(fs.readFileSync(doc, "utf8"));
    if (info.repository !== "microsoft/fluentui-emoji" || !Array.isArray(info.items)) return [];
    const result: PublicReaction[] = [];
    for (const item of info.items.slice(0, 256)) {
      if (!item || typeof item.name !== "string" ||
          typeof item.file !== "string" || !/^[a-f0-9]{40}\.png$/.test(item.file) ||
          typeof item.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(item.sha256)) continue;
      const filePath = path.join(dir, item.file);
      const file = fs.lstatSync(filePath, { throwIfNoEntry: false });
      if (file?.isFile() && file.size <= 256 * 1024) {
        result.push({ name: item.name.slice(0, 72), filePath, sha256: item.sha256, key: "fluent:" + item.sha256 });
      }
    }
    return result;
  } catch {
    return [];
  }
}
