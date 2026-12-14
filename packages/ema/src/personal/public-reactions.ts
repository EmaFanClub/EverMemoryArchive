import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { EmaActivityStore } from "../activities/store.js";

/** An optional read-only, licensed illustration catalogue. This is NOT the personal vault. */
export interface PublicReaction {
  name: string;
  filePath: string;
  sha256: string;
  key: string;
}

export function publicReactions(dataDir: string): PublicReaction[] {
  const dir = path.join(dataDir, "public-reactions");
  try {
    const doc = path.join(dir, "index.json");
    if (
      !fs.lstatSync(dir).isDirectory() ||
      !fs.lstatSync(doc).isFile() ||
      fs.statSync(doc).size > 512000 ||
      !fs.lstatSync(path.join(dir, "LICENSE")).isFile()
    )
      return [];
    const info = JSON.parse(fs.readFileSync(doc, "utf8"));
    if (info.repository !== "microsoft/fluentui-emoji" || !Array.isArray(info.items)) return [];
    const result: PublicReaction[] = [];
    for (const item of info.items.slice(0, 256)) {
      if (
        !item ||
        !/^([a-f0-9]{40})\.png$/.test(item.file) ||
        !/^[a-f0-9]{64}$/.test(item.sha256) ||
        typeof item.name !== "string"
      )
        continue;
      const filePath = path.join(dir, item.file);
      if (!fs.existsSync(filePath)) continue;
      const file = fs.lstatSync(filePath);
      if (!file.isFile() || file.size > 256 * 1024) continue;
      result.push({
        name: item.name.slice(0, 72),
        filePath,
        sha256: item.sha256,
        key: "fluent:" + item.sha256,
      });
    }
    return result;
  } catch {
    return [];
  }
}
function personalIndex(dir: string) {
  const dbPath = path.join(dir, "stickers.sqlite");
  let db: DatabaseSync | undefined;
  try {
    if (!fs.existsSync(dbPath) || !fs.lstatSync(dbPath).isFile()) return [];
    db = new DatabaseSync(dbPath, { readOnly: true });
    return db
      .prepare("SELECT sha256,tags_json FROM stickers ORDER BY created_at_ms DESC LIMIT 1024")
      .all() as Array<{ sha256: string; tags_json: string }>;
  } catch {
    return [];
  } finally {
    db?.close();
  }
}

export function stickerDrawerTags(dir: string) {
  const tags = new Set<string>();
  for (const row of personalIndex(dir)) {
    try {
      const entries = JSON.parse(row.tags_json);
      if (Array.isArray(entries))
        for (const tag of entries) {
          if (typeof tag === "string" && /^[\p{L}\p{N}_-]{1,12}$/u.test(tag)) tags.add(tag);
        }
    } catch {
      continue;
    }
    if (tags.size >= 20) break;
  }
  return [...tags].slice(0, 20);
}

/** A preview can be declined. An explicit existing sticker save is the only way to keep it. */
export function reactionSample(
  dataDir: string,
  dir: string,
  store: Pick<EmaActivityStore, "filterUnseenSocialUrls">,
  now: number,
) {
  // Bound passive suggestions without recording a preview as a personal preference.
  const slot = "reaction-slot:" + Math.floor(now / (4 * 3600000));
  if (!store.filterUnseenSocialUrls([slot], now).length) return;
  const have = new Set(personalIndex(dir).map((s) => s.sha256));
  const choices = publicReactions(dataDir).filter((r) => !have.has(r.sha256));
  const unseen = new Set<string>();
  for (let i = 0; i < choices.length; i += 100) {
    const keys = choices.slice(i, i + 100).map((r) => r.key);
    for (const key of store.filterUnseenSocialUrls(keys, now)) unseen.add(key);
  }
  const fresh = choices.filter((r) => unseen.has(r.key));
  if (!fresh.length) return;
  const item = fresh[Math.floor(now / 3600000) % fresh.length];
  try {
    const data = fs.readFileSync(item.filePath);
    if (
      data.length > 256 * 1024 ||
      data.readUInt32BE(0) !== 0x89504e47 ||
      createHash("sha256").update(data).digest("hex") !== item.sha256
    )
      return;
    return { ...item, slot, image: "data:image/png;base64," + data.toString("base64") };
  } catch {
    return;
  }
}
