import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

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

// Passive suggestions need hashes only. Tags belong to the explicit drawer view.
function personalIndex(dir: string, column: "sha256" | "tags_json") {
  const file = path.join(dir, "stickers.sqlite");
  let db: DatabaseSync | undefined;
  try {
    if (!fs.lstatSync(file).isFile()) return [];
    const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
    db = new DatabaseSync(file, { readOnly: true });
    return db.prepare(`SELECT ${column} AS value FROM stickers ORDER BY created_at_ms DESC LIMIT 1024`)
      .all().map(row => row.value).filter(value => typeof value === "string");
  } catch {
    return [];
  } finally {
    db?.close();
  }
}

export function stickerDrawerTags(dir: string) {
  const tags = new Set<string>();
  for (const row of personalIndex(dir, "tags_json")) {
    try {
      const entries = JSON.parse(row);
      if (!Array.isArray(entries)) continue;
      for (const tag of entries) {
        if (typeof tag === "string" && /^[\p{L}\p{N}_-]{1,12}$/u.test(tag)) tags.add(tag);
        if (tags.size === 20) return [...tags];
      }
    } catch { /* Skip malformed legacy tags. */ }
  }
  return [...tags];
}

/** Preview is not a save. Only an explicit choice can add a sticker to the vault. */
export function reactionSample(
  dataDir: string,
  dir: string,
  store: { filterUnseenSocialUrls(urls: readonly string[], nowMs: number): readonly string[] },
  now: number,
) {
  const hour = Math.floor(now / 3_600_000);
  const slot = "reaction-slot:" + Math.floor(hour / 4);
  if (!store.filterUnseenSocialUrls([slot], now).length) return;
  const catalog = publicReactions(dataDir);
  if (!catalog.length) return;
  const have = new Set(personalIndex(dir, "sha256"));
  const choices = catalog.filter(r => !have.has(r.sha256));
  const fresh: PublicReaction[] = [];
  for (let i = 0; i < choices.length; i += 100) {
    const page = choices.slice(i, i + 100);
    const unseen = new Set(store.filterUnseenSocialUrls(page.map(r => r.key), now));
    fresh.push(...page.filter(r => unseen.has(r.key)));
  }
  if (!fresh.length) return;
  const item = fresh[hour % fresh.length];
  try {
    const data = fs.readFileSync(item.filePath);
    if (data.length > 256 * 1024 || data.readUInt32BE(0) !== 0x89504e47 ||
        createHash("sha256").update(data).digest("hex") !== item.sha256) return;
    return { ...item, slot, image: "data:image/png;base64," + data.toString("base64") };
  } catch {
    return;
  }
}
