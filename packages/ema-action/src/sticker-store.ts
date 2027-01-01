/**
 * @prism-shadow/EverMemoryArchive - Per-Persona Sticker & Meme Vault (`EmaStickerStore`)
 *
 * Pure storage mechanism for companion-collected and user-dropped stickers/memes:
 * - Copies & SHA-256 deduplicates saved images into `<personaDir>/stickers/` (<= 5 MiB, O_NOFOLLOW).
 * - Auto-indexes any user-dropped image files inside `<personaDir>/stickers/` using filename stems as tags.
 * - Tag and keyword searches return a local path, not permission to send the image.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";

const MAX_STICKER_BYTES = 5 * 1024 * 1024;

const ALLOWED_EXT_MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
};

export interface StickerRecord {
  id: string;
  filePath: string;
  sha256: string;
  mimeType: string;
  tags: string[];
  note: string;
  source: string;
  useCount: number;
  createdAtMs: number;
  lastUsedAtMs: number | null;
}

export interface SaveStickerInput {
  filePath: string;
  tags?: string[];
  note?: string;
  source?: string;
}

export interface ListStickersQuery {
  query?: string;
  tag?: string;
  limit?: number;
}

function normalizeTags(raw: string[] | undefined): string[] {
  if (!raw || raw.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of raw) {
    for (const part of String(entry || "").split(/[,，、\s]+/)) {
      const cleaned = part.trim().slice(0, 32);
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(cleaned);
      if (out.length >= 16) return out;
    }
  }
  return out;
}

function detectImageMimeFromMagic(buf: Buffer): string | null {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return "image/png";
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    buf.length >= 6 &&
    buf[0] === 0x47 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x38 &&
    (buf[4] === 0x37 || buf[4] === 0x39) &&
    buf[5] === 0x61
  ) {
    return "image/gif";
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

function mimeToExt(mime: string, fallbackExt: string): string {
  switch (mime) {
    case "image/png":
      return ".png";
    case "image/jpeg":
      return ".jpg";
    case "image/gif":
      return ".gif";
    case "image/webp":
      return ".webp";
    default:
      return fallbackExt;
  }
}

function readSafeImageBytes(rawPath: string): { buf: Buffer; ext: string; mimeType: string } {
  const resolved = path.resolve(rawPath);
  const ext = path.extname(resolved).toLowerCase();
  const extMime = ALLOWED_EXT_MIME[ext];
  const openFlags =
    fs.constants.O_RDONLY |
    ((fs.constants as Record<string, number>).O_NOFOLLOW ?? 0) |
    ((fs.constants as Record<string, number>).O_NONBLOCK ?? 0);

  let fd: number | null = null;
  try {
    fd = fs.openSync(resolved, openFlags);
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) {
      throw new Error(`Sticker path is not a regular file: ${resolved}`);
    }
    if (stat.size <= 0) {
      throw new Error(`Sticker file is empty: ${resolved}`);
    }
    if (stat.size > MAX_STICKER_BYTES) {
      throw new Error(`Sticker file exceeds 5 MiB limit (> ${MAX_STICKER_BYTES} bytes).`);
    }
    const chunks: Buffer[] = [];
    let total = 0;
    const chunk = Buffer.alloc(64 * 1024);
    while (true) {
      const n = fs.readSync(fd, chunk, 0, chunk.length, null);
      if (n === 0) break;
      total += n;
      if (total > MAX_STICKER_BYTES) {
        throw new Error(`Sticker file exceeds 5 MiB limit (> ${MAX_STICKER_BYTES} bytes).`);
      }
      chunks.push(Buffer.from(chunk.subarray(0, n)));
    }
    const buf = Buffer.concat(chunks, total);
    const magicMime = detectImageMimeFromMagic(buf);
    if (!magicMime && !extMime) {
      throw new Error(`Unsupported sticker image format (expected PNG/JPEG/GIF/WEBP): ${resolved}`);
    }
    const mimeType = magicMime || extMime!;
    return { buf, ext: mimeToExt(mimeType, ext || ".png"), mimeType };
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close failure
      }
    }
  }
}

interface RawStickerRow {
  id: string;
  file_path: string;
  sha256: string;
  mime_type: string;
  tags_json: string;
  note: string;
  source: string;
  use_count: number;
  created_at_ms: number;
  last_used_at_ms: number | null;
}

function rowToSticker(row: RawStickerRow): StickerRecord {
  let tags: string[] = [];
  try {
    const parsed = JSON.parse(row.tags_json);
    if (Array.isArray(parsed)) tags = parsed.map((t) => String(t));
  } catch {
    tags = [];
  }
  return {
    id: row.id,
    filePath: row.file_path,
    sha256: row.sha256,
    mimeType: row.mime_type,
    tags,
    note: row.note,
    source: row.source,
    useCount: row.use_count,
    createdAtMs: row.created_at_ms,
    lastUsedAtMs: row.last_used_at_ms,
  };
}

export class EmaStickerStore {
  readonly personaDir: string;
  readonly stickersDir: string;
  readonly dbPath: string;
  private connection?: DatabaseSync;

  constructor(personaDir: string) {
    this.personaDir = path.resolve(personaDir);
    this.stickersDir = path.join(this.personaDir, "stickers");
    this.dbPath = path.join(this.personaDir, "stickers.sqlite");
  }

  private get db(): DatabaseSync {
    if (this.connection) return this.connection;
    fs.mkdirSync(this.stickersDir, { recursive: true });
    const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
    const db = new DatabaseSync(this.dbPath);
    try {
      db.exec(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS stickers (
          id TEXT PRIMARY KEY,
          file_path TEXT NOT NULL,
          sha256 TEXT NOT NULL UNIQUE,
          mime_type TEXT NOT NULL,
          tags_json TEXT NOT NULL DEFAULT '[]',
          note TEXT NOT NULL DEFAULT '',
          source TEXT NOT NULL DEFAULT '',
          use_count INTEGER NOT NULL DEFAULT 0,
          created_at_ms INTEGER NOT NULL,
          last_used_at_ms INTEGER
        );
        CREATE INDEX IF NOT EXISTS idx_stickers_recent ON stickers(last_used_at_ms DESC, created_at_ms DESC);
      `);
      this.connection = db;
      return db;
    } catch (error) {
      db.close();
      throw error;
    }
  }

  save(input: SaveStickerInput, nowMs: number = Date.now()): StickerRecord {
    const { buf, ext, mimeType } = readSafeImageBytes(input.filePath);
    const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
    const tags = normalizeTags(input.tags);
    const note = String(input.note || "").trim().slice(0, 240);
    const source = String(input.source || "").trim().slice(0, 120);

    const existing = this.db
      .prepare("SELECT * FROM stickers WHERE sha256 = ?")
      .get(sha256) as unknown as RawStickerRow | undefined;

    if (existing) {
      let targetPath = existing.file_path;
      if (!fs.existsSync(targetPath)) {
        targetPath = path.join(this.stickersDir, `${existing.id}${ext}`);
        fs.writeFileSync(targetPath, buf, { mode: 0o600 });
      }
      const prev = rowToSticker(existing);
      const mergedTags = normalizeTags([...prev.tags, ...tags]);
      const nextNote = note || prev.note;
      const nextSource = source || prev.source;
      const updated = this.db
        .prepare("UPDATE stickers SET file_path = ?, tags_json = ?, note = ?, source = ? WHERE id = ? RETURNING *")
        .get(targetPath, JSON.stringify(mergedTags), nextNote, nextSource, existing.id) as unknown as RawStickerRow;
      return rowToSticker(updated);
    }

    const id = `stk_${sha256.slice(0, 12)}`;
    const resolvedSrc = path.resolve(input.filePath);
    const insideStickersDir =
      resolvedSrc.startsWith(this.stickersDir + path.sep) && fs.existsSync(resolvedSrc);
    const targetPath = insideStickersDir
      ? resolvedSrc
      : path.join(this.stickersDir, `${id}${ext}`);
    if (!insideStickersDir) {
      fs.writeFileSync(targetPath, buf, { mode: 0o600 });
    }

    const inserted = this.db
      .prepare(
        `INSERT INTO stickers (id, file_path, sha256, mime_type, tags_json, note, source, use_count, created_at_ms, last_used_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, NULL) RETURNING *`,
      )
      .get(id, targetPath, sha256, mimeType, JSON.stringify(tags), note, source, nowMs) as unknown as RawStickerRow;
    return rowToSticker(inserted);
  }

  /**
   * Scans `<personaDir>/stickers/` and auto-indexes any user-dropped image files.
   */
  syncDropInFolder(nowMs: number = Date.now()): number {
    if (!fs.existsSync(this.stickersDir)) return 0;
    const paths = fs.existsSync(this.dbPath) ? this.db.prepare("SELECT file_path FROM stickers").all() : [];
    const knownPaths = new Set(paths.map(row => path.resolve(String(row.file_path))));
    let added = 0;
    for (const entry of fs.readdirSync(this.stickersDir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!ALLOWED_EXT_MIME[ext]) continue;
      const fullPath = path.resolve(this.stickersDir, entry.name);
      if (knownPaths.has(fullPath)) continue;
      const stem = path.basename(entry.name, ext);
      const inferredTags = normalizeTags(stem.split(/[_\-\s]+/));
      try {
        this.save(
          {
            filePath: fullPath,
            tags: inferredTags,
            note: stem,
            source: "local_folder",
          },
          nowMs,
        );
        added += 1;
      } catch {
        // Skip unreadable or oversized drop-in files cleanly
      }
    }
    return added;
  }

  list(query: ListStickersQuery = {}): StickerRecord[] {
    this.syncDropInFolder();
    if (!fs.existsSync(this.dbPath)) return [];
    const limit = Math.max(1, Math.min(100, Math.round(query.limit ?? 30)));
    const rows = this.db
      .prepare("SELECT * FROM stickers ORDER BY COALESCE(last_used_at_ms, created_at_ms) DESC, created_at_ms DESC")
      .all() as unknown as RawStickerRow[];

    const tagNeedle = query.tag?.trim().toLowerCase() || "";
    const textNeedle = query.query?.trim().toLowerCase() || "";
    const out: StickerRecord[] = [];
    for (const row of rows) {
      if (!fs.existsSync(row.file_path)) continue;
      const rec = rowToSticker(row);
      if (tagNeedle && !rec.tags.some((t) => t.toLowerCase() === tagNeedle)) {
        continue;
      }
      if (textNeedle) {
        const hay = `${rec.id} ${rec.tags.join(" ")} ${rec.note} ${rec.source} ${path.basename(rec.filePath)}`.toLowerCase();
        if (!hay.includes(textNeedle)) continue;
      }
      out.push(rec);
      if (out.length >= limit) break;
    }
    return out;
  }

  remove(id: string): boolean {
    const trimmed = id.trim();
    if (!trimmed || !fs.existsSync(this.dbPath)) return false;
    const row = this.db
      .prepare("DELETE FROM stickers WHERE id = ? RETURNING file_path")
      .get(trimmed) as { file_path: string } | undefined;
    if (!row) return false;
    const resolved = path.resolve(row.file_path);
    if (resolved.startsWith(this.stickersDir + path.sep) && fs.existsSync(resolved)) {
      try {
        fs.unlinkSync(resolved);
      } catch {
        // Best-effort file cleanup
      }
    }
    return true;
  }

  close(): void {
    this.connection?.close();
  }

  [Symbol.dispose]() {
    this.close();
  }
}
