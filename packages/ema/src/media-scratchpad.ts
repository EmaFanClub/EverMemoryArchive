/**
 * @prism-shadow/ema - Bounded Content-Addressed Media Scratchpad & Preview Compressor
 *
 * Designed for high-volume multimodal IM worlds (e.g. QQ groups with 10,000+ images/month):
 *  1. Downloads inbound image/sticker attachments with strict byte & timeout caps.
 *  2. Deduplicates originals on disk by SHA-256 (repeated stickers/memes occupy 0 extra space).
 *  3. Compresses a lightweight preview (default <= 512px WebP/JPEG, ~15-40 KiB, first frame for
 *     animated GIF/WebP) to pass natively into Gemini multimodal `image_url` inputs.
 *  4. Enforces hard disk quota (`maxTotalBytes`, default 500 MiB) + TTL (`maxAgeMs`, default 7d)
 *     via SQLite-backed LRU eviction, plus a per-batch inline cap (`maxInlineImagesPerBatch`,
 *     default 4) so bursty image floods never blow up session context or disk.
 */

import crypto from "node:crypto";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import type { Disposable, EmaAttachment, EmaInput } from "./interfaces.js";
import { fetchHttpsPublicPinnedBytes } from "./activities/net-guard.js";
import { inspectOrDecodeInboundAudio, type EmaSttTranscriber } from "./senses/index.js";

const execFileAsync = promisify(execFile);

export interface CompressedImagePreview {
  data: Buffer;
  mimeType: string;
  origWidth?: number;
  origHeight?: number;
}

export type ImagePreviewCompressor = (
  origPath: string,
  origMimeType: string,
  outPath: string,
  maxDimension: number,
  quality: number,
) => Promise<CompressedImagePreview | null>;

export interface EmaMediaScratchpadOptions {
  /** Root directory for the media scratchpad (stores index.sqlite, orig/, preview/). */
  dir: string;
  /** Maximum total bytes across all stored originals + previews (default: 500 MiB). */
  maxTotalBytes?: number;
  /** Maximum retention age since last access in ms (default: 7 days). */
  maxAgeMs?: number;
  /** Maximum download size per single media object in bytes (default: 10 MiB). */
  maxDownloadBytes?: number;
  /** HTTP download timeout in ms (default: 8000). */
  downloadTimeoutMs?: number;
  /** Max width/height of compressed inline preview in pixels (default: 512). */
  previewMaxDimension?: number;
  /** Preview compression quality 1..100 (default: 72). */
  previewQuality?: number;
  /** Maximum inline image previews attached to a single LLM turn batch (default: 4). */
  maxInlineImagesPerBatch?: number;
  /** Maximum inbound audio attachments decoded/transcribed per turn batch (default: 2). */
  maxAudioAttachmentsPerBatch?: number;
  /** Optional custom fetch implementation (useful for tests or authenticated bridges). */
  fetchImpl?: typeof fetch;
  /** Optional custom preview compressor (useful for deterministic unit tests). */
  compressor?: ImagePreviewCompressor;
  /** Optional server-side STT transcriber for inbound audio / .silk voice attachments. */
  audioTranscriber?: EmaSttTranscriber | null;
  /** Optional dynamic getter for hot-reloaded STT transcriber instances. */
  getAudioTranscriber?: () => EmaSttTranscriber | null;
  /** Optional clock override for deterministic TTL/LRU testing. */
  now?: () => number;
}

export interface MaterializedMediaEntry {
  sha256: string;
  origPath: string;
  previewPath?: string;
  mimeType: string;
  previewMimeType?: string;
  origBytes: number;
  previewBytes: number;
  width?: number;
  height?: number;
  deduplicated: boolean;
}

export interface InlineBatchImage {
  /** Data URL (`data:image/webp;base64,...`) ready for Penguin `image_url` input part. */
  imageUrl: string;
  mimeType: string;
  sha256: string;
  localPath: string;
  messageId: string;
  bytes: number;
}

export interface PreparedBatchMedia {
  /** Cloned batch with materialized `localPath`, `sha256`, `width`, `height`, and `platformRef` status. */
  batch: EmaInput[];
  /** Compressed preview images (capped at `maxInlineImagesPerBatch`) to pass natively to the model. */
  inlineImages: InlineBatchImage[];
}

export interface MediaScratchpadStats {
  count: number;
  totalBytes: number;
  maxTotalBytes: number;
  maxAgeMs: number;
}

const MIME_TO_EXT: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/bmp": ".bmp",
  "image/avif": ".avif",
  "image/heic": ".heic",
  "audio/wav": ".wav",
  "audio/x-wav": ".wav",
  "audio/mpeg": ".mp3",
  "audio/mp3": ".mp3",
  "audio/ogg": ".ogg",
  "audio/mp4": ".m4a",
  "audio/webm": ".webm",
  "audio/amr": ".amr",
  "audio/silk": ".silk",
};

const EXT_TO_MIME: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".bmp": "image/bmp",
  ".avif": "image/avif",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
  ".webm": "audio/webm",
  ".amr": "audio/amr",
  ".silk": "audio/silk",
  ".slk": "audio/silk",
};

const PYTHON_PIL_COMPRESS_SCRIPT = `
import json, sys
from PIL import Image, ImageOps
src, dst, max_dim, quality = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
with Image.open(src) as im:
    try:
        im.seek(0)
    except Exception:
        pass
    im = ImageOps.exif_transpose(im)
    ow, oh = im.size
    if im.mode not in ("RGB", "RGBA"):
        im = im.convert("RGBA" if "A" in im.getbands() else "RGB")
    im.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)
    try:
        im.save(dst, format="WEBP", quality=quality, method=4)
        mime = "image/webp"
    except Exception:
        rgb = im.convert("RGB")
        rgb.save(dst, format="JPEG", quality=quality, optimize=True)
        mime = "image/jpeg"
print(json.dumps({"width": ow, "height": oh, "mime": mime}))
`.trim();

function inferExt(mimeType?: string, fileName?: string, url?: string): string {
  const normalizedMime = mimeType?.split(";")[0].trim().toLowerCase();
  if (normalizedMime && MIME_TO_EXT[normalizedMime]) {
    return MIME_TO_EXT[normalizedMime];
  }
  const candidate = fileName || url?.split("?")[0] || "";
  const ext = path.extname(candidate).toLowerCase();
  if (ext && EXT_TO_MIME[ext]) return ext;
  return ".bin";
}

function inferMime(mimeType?: string, fileName?: string, url?: string): string {
  const normalizedMime = mimeType?.split(";")[0].trim().toLowerCase();
  if (normalizedMime && normalizedMime.includes("/")) return normalizedMime;
  const candidate = fileName || url?.split("?")[0] || "";
  const ext = path.extname(candidate).toLowerCase();
  return EXT_TO_MIME[ext] || "application/octet-stream";
}

function isImageAttachment(att: EmaAttachment): boolean {
  if (att.kind === "image" || att.kind === "sticker") return true;
  if (att.mimeType?.toLowerCase().startsWith("image/")) return true;
  return false;
}

function isAudioAttachment(att: EmaAttachment): boolean {
  if (att.kind === "audio") return true;
  if (att.mimeType?.toLowerCase().startsWith("audio/")) return true;
  const candidate = (att.fileName || att.url?.split("?")[0] || att.localPath || "").toLowerCase();
  return /\.(?:silk|slk|wav|mp3|ogg|m4a|amr|webm)$/.test(candidate);
}

function parseDataUrl(url: string): { buffer: Buffer; mimeType: string } | null {
  const match = /^data:([^;,]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(url.trim());
  if (!match) return null;
  return {
    mimeType: match[1].trim().toLowerCase(),
    buffer: Buffer.from(match[2].replace(/\s+/g, ""), "base64"),
  };
}

/**
 * Default preview compressor: tries Python Pillow first (fast, EXIF-aware, GIF first-frame),
 * then falls back to ImageMagick `convert`, and finally falls back to raw original only when
 * the original is already tiny (<= 128 KiB).
 */
export async function defaultCompressImagePreview(
  origPath: string,
  origMimeType: string,
  outPath: string,
  maxDimension: number,
  quality: number,
): Promise<CompressedImagePreview | null> {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });

  // 1. Try Python Pillow
  try {
    const { stdout } = await execFileAsync(
      "python3",
      ["-c", PYTHON_PIL_COMPRESS_SCRIPT, origPath, outPath, String(maxDimension), String(quality)],
      { timeout: 10_000, maxBuffer: 256 * 1024 },
    );
    const meta = JSON.parse(stdout.trim()) as {
      width?: number;
      height?: number;
      mime?: string;
    };
    if (fs.existsSync(outPath)) {
      const data = fs.readFileSync(outPath);
      if (data.length > 0) {
        return {
          data,
          mimeType: meta.mime || "image/webp",
          origWidth: typeof meta.width === "number" ? meta.width : undefined,
          origHeight: typeof meta.height === "number" ? meta.height : undefined,
        };
      }
    }
  } catch {
    // Fall through to ImageMagick
  }

  // 2. Try ImageMagick `convert`
  try {
    await execFileAsync(
      "convert",
      [
        `${origPath}[0]`,
        "-auto-orient",
        "-thumbnail",
        `${maxDimension}x${maxDimension}>`,
        "-quality",
        String(quality),
        `webp:${outPath}`,
      ],
      { timeout: 10_000, maxBuffer: 256 * 1024 },
    );
    if (fs.existsSync(outPath)) {
      const data = fs.readFileSync(outPath);
      if (data.length > 0) {
        return { data, mimeType: "image/webp" };
      }
    }
  } catch {
    // Fall through to small-original fallback
  }

  // 3. Safe small-original fallback (never inline huge uncompressed images)
  try {
    const raw = fs.readFileSync(origPath);
    const cleanMime = origMimeType.split(";")[0].trim().toLowerCase();
    if (
      raw.length > 0 &&
      raw.length <= 128 * 1024 &&
      ["image/png", "image/jpeg", "image/webp", "image/gif"].includes(cleanMime)
    ) {
      fs.writeFileSync(outPath, raw);
      return { data: raw, mimeType: cleanMime };
    }
  } catch {
    // Ignore
  }

  return null;
}

export class EmaMediaScratchpad implements Disposable {
  readonly dir: string;
  private readonly maxTotalBytes: number;
  private readonly maxAgeMs: number;
  private readonly maxDownloadBytes: number;
  private readonly downloadTimeoutMs: number;
  private readonly previewMaxDimension: number;
  private readonly previewQuality: number;
  private readonly maxInlineImagesPerBatch: number;
  private readonly maxAudioAttachmentsPerBatch: number;
  private readonly customFetchImpl?: typeof fetch;
  private readonly compressor: ImagePreviewCompressor;
  private readonly audioTranscriber: EmaSttTranscriber | null;
  private readonly getAudioTranscriber?: () => EmaSttTranscriber | null;
  private readonly now: () => number;
  private readonly db: DatabaseSync;

  constructor(options: EmaMediaScratchpadOptions) {
    this.dir = path.resolve(options.dir);
    this.maxTotalBytes = options.maxTotalBytes ?? 500 * 1024 * 1024;
    this.maxAgeMs = options.maxAgeMs ?? 7 * 24 * 60 * 60 * 1000;
    this.maxDownloadBytes = options.maxDownloadBytes ?? 10 * 1024 * 1024;
    this.downloadTimeoutMs = options.downloadTimeoutMs ?? 8_000;
    this.previewMaxDimension = options.previewMaxDimension ?? 512;
    this.previewQuality = options.previewQuality ?? 72;
    this.maxInlineImagesPerBatch = options.maxInlineImagesPerBatch ?? 4;
    this.maxAudioAttachmentsPerBatch = Math.max(0, options.maxAudioAttachmentsPerBatch ?? 2);
    this.customFetchImpl = options.fetchImpl;
    this.compressor = options.compressor ?? defaultCompressImagePreview;
    this.audioTranscriber = options.audioTranscriber ?? null;
    this.getAudioTranscriber = options.getAudioTranscriber;
    this.now = options.now ?? (() => Date.now());

    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    fs.mkdirSync(path.join(this.dir, "orig"), { recursive: true, mode: 0o700 });
    fs.mkdirSync(path.join(this.dir, "preview"), { recursive: true, mode: 0o700 });

    this.db = new DatabaseSync(path.join(this.dir, "index.sqlite"));
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS media_objects (
        sha256 TEXT PRIMARY KEY,
        rel_path TEXT NOT NULL,
        preview_rel_path TEXT,
        mime_type TEXT NOT NULL,
        preview_mime_type TEXT,
        orig_bytes INTEGER NOT NULL,
        preview_bytes INTEGER NOT NULL DEFAULT 0,
        width INTEGER,
        height INTEGER,
        created_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL,
        hit_count INTEGER NOT NULL DEFAULT 1
      );
      CREATE INDEX IF NOT EXISTS idx_media_last_seen ON media_objects (last_seen_at ASC);
      CREATE TABLE IF NOT EXISTS media_url_cache (
        source_url TEXT PRIMARY KEY,
        sha256 TEXT NOT NULL,
        seen_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_media_url_seen ON media_url_cache (seen_at ASC);
    `);
  }

  private resolveRel(relPath: string): string {
    return path.join(this.dir, relPath);
  }

  private getRowBySha(sha256: string): {
    sha256: string;
    rel_path: string;
    preview_rel_path: string | null;
    mime_type: string;
    preview_mime_type: string | null;
    orig_bytes: number;
    preview_bytes: number;
    width: number | null;
    height: number | null;
  } | null {
    const row = this.db
      .prepare(
        `SELECT sha256, rel_path, preview_rel_path, mime_type, preview_mime_type,
                orig_bytes, preview_bytes, width, height
         FROM media_objects WHERE sha256 = ?`,
      )
      .get(sha256) as
      | {
          sha256: string;
          rel_path: string;
          preview_rel_path: string | null;
          mime_type: string;
          preview_mime_type: string | null;
          orig_bytes: number;
          preview_bytes: number;
          width: number | null;
          height: number | null;
        }
      | undefined;
    return row ?? null;
  }

  private touchSha(sha256: string, nowMs: number): void {
    this.db
      .prepare(
        `UPDATE media_objects SET last_seen_at = ?, hit_count = hit_count + 1 WHERE sha256 = ?`,
      )
      .run(nowMs, sha256);
  }

  private async downloadBytes(url: string): Promise<{ buffer: Buffer; mimeType?: string }> {
    const dataUrl = parseDataUrl(url);
    if (dataUrl) {
      if (dataUrl.buffer.length > this.maxDownloadBytes) {
        throw new Error(`Media exceeds maxDownloadBytes (${this.maxDownloadBytes})`);
      }
      return dataUrl;
    }

    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new Error("Invalid media URL");
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error(`Unsupported media protocol: ${parsed.protocol}`);
    }

    if (!this.customFetchImpl) {
      // Production default: enforce clean HTTPS port-443 + connection-time public-IP DNS pinning,
      // dedicated non-pooled socket, redirect rejection, and strict byte/timeout caps.
      const res = await fetchHttpsPublicPinnedBytes(url, {
        timeoutMs: this.downloadTimeoutMs,
        maxBytes: this.maxDownloadBytes,
      });
      return { buffer: res.buffer, mimeType: res.contentType };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.downloadTimeoutMs);
    try {
      const res = await this.customFetchImpl(url, {
        signal: controller.signal,
        redirect: "error",
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} fetching media`);
      }
      const contentLengthHeader = res.headers.get("content-length");
      if (contentLengthHeader) {
        const expected = Number(contentLengthHeader);
        if (Number.isFinite(expected) && expected > this.maxDownloadBytes) {
          throw new Error(`Media content-length ${expected} exceeds cap ${this.maxDownloadBytes}`);
        }
      }
      const headerMime = res.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
      if (!res.body) {
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > this.maxDownloadBytes) {
          throw new Error(`Media size ${buf.length} exceeds cap ${this.maxDownloadBytes}`);
        }
        return { buffer: buf, mimeType: headerMime };
      }

      const reader = res.body.getReader();
      const chunks: Buffer[] = [];
      let total = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          total += value.byteLength;
          if (total > this.maxDownloadBytes) {
            await reader.cancel().catch(() => {});
            throw new Error(`Media stream exceeded cap ${this.maxDownloadBytes}`);
          }
          chunks.push(Buffer.from(value));
        }
      } finally {
        reader.releaseLock();
      }
      return { buffer: Buffer.concat(chunks, total), mimeType: headerMime };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Stores raw bytes (content-addressed by SHA-256), generates/reuses a compressed preview
   * when `generatePreview` is true, and enforces LRU + TTL disk quotas.
   */
  async ingestBuffer(
    buffer: Buffer,
    meta: {
      mimeType?: string;
      fileName?: string;
      sourceUrl?: string;
      width?: number;
      height?: number;
      generatePreview?: boolean;
    } = {},
  ): Promise<MaterializedMediaEntry> {
    if (buffer.length > this.maxDownloadBytes) {
      throw new Error(`Media buffer (${buffer.length} bytes) exceeds cap ${this.maxDownloadBytes}`);
    }
    const nowMs = this.now();
    const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
    const prefix = sha256.slice(0, 2);
    const mimeType = inferMime(meta.mimeType, meta.fileName, meta.sourceUrl);
    const ext = inferExt(mimeType, meta.fileName, meta.sourceUrl);

    const existing = this.getRowBySha(sha256);
    if (existing && fs.existsSync(this.resolveRel(existing.rel_path))) {
      this.touchSha(sha256, nowMs);
      if (meta.sourceUrl) {
        this.db
          .prepare(
            `INSERT OR REPLACE INTO media_url_cache (source_url, sha256, seen_at) VALUES (?, ?, ?)`,
          )
          .run(meta.sourceUrl, sha256, nowMs);
      }

      let previewPath = existing.preview_rel_path
        ? this.resolveRel(existing.preview_rel_path)
        : undefined;
      let previewMimeType = existing.preview_mime_type ?? undefined;
      let previewBytes = existing.preview_bytes;
      let width = existing.width ?? meta.width;
      let height = existing.height ?? meta.height;

      // Lazily materialize preview if requested and missing on disk
      if (meta.generatePreview && (!previewPath || !fs.existsSync(previewPath))) {
        const previewRel = path.join("preview", prefix, `${sha256}.webp`);
        const previewAbs = this.resolveRel(previewRel);
        const compressed = await this.compressor(
          this.resolveRel(existing.rel_path),
          existing.mime_type,
          previewAbs,
          this.previewMaxDimension,
          this.previewQuality,
        );
        if (compressed) {
          previewPath = previewAbs;
          previewMimeType = compressed.mimeType;
          previewBytes = compressed.data.length;
          width = compressed.origWidth ?? width;
          height = compressed.origHeight ?? height;
          this.db
            .prepare(
              `UPDATE media_objects
               SET preview_rel_path = ?, preview_mime_type = ?, preview_bytes = ?, width = ?, height = ?
               WHERE sha256 = ?`,
            )
            .run(previewRel, previewMimeType, previewBytes, width ?? null, height ?? null, sha256);
        }
      }

      this.prune(sha256);
      return {
        sha256,
        origPath: this.resolveRel(existing.rel_path),
        previewPath: previewPath && fs.existsSync(previewPath) ? previewPath : undefined,
        mimeType: existing.mime_type,
        previewMimeType,
        origBytes: existing.orig_bytes,
        previewBytes,
        width: width ?? undefined,
        height: height ?? undefined,
        deduplicated: true,
      };
    }

    const origRel = path.join("orig", prefix, `${sha256}${ext}`);
    const origAbs = this.resolveRel(origRel);
    fs.mkdirSync(path.dirname(origAbs), { recursive: true, mode: 0o700 });
    fs.writeFileSync(origAbs, buffer, { mode: 0o600 });

    let previewRel: string | null = null;
    let previewAbs: string | undefined;
    let previewMimeType: string | undefined;
    let previewBytes = 0;
    let width = meta.width;
    let height = meta.height;

    if (meta.generatePreview) {
      const candidateRel = path.join("preview", prefix, `${sha256}.webp`);
      const candidateAbs = this.resolveRel(candidateRel);
      const compressed = await this.compressor(
        origAbs,
        mimeType,
        candidateAbs,
        this.previewMaxDimension,
        this.previewQuality,
      );
      if (compressed) {
        previewRel = candidateRel;
        previewAbs = candidateAbs;
        previewMimeType = compressed.mimeType;
        previewBytes = compressed.data.length;
        width = compressed.origWidth ?? width;
        height = compressed.origHeight ?? height;
      }
    }

    this.db
      .prepare(
        `INSERT OR REPLACE INTO media_objects (
          sha256, rel_path, preview_rel_path, mime_type, preview_mime_type,
          orig_bytes, preview_bytes, width, height, created_at, last_seen_at, hit_count
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      )
      .run(
        sha256,
        origRel,
        previewRel,
        mimeType,
        previewMimeType ?? null,
        buffer.length,
        previewBytes,
        width ?? null,
        height ?? null,
        nowMs,
        nowMs,
      );

    if (meta.sourceUrl) {
      this.db
        .prepare(
          `INSERT OR REPLACE INTO media_url_cache (source_url, sha256, seen_at) VALUES (?, ?, ?)`,
        )
        .run(meta.sourceUrl, sha256, nowMs);
    }

    this.prune(sha256);

    return {
      sha256,
      origPath: origAbs,
      previewPath: previewAbs,
      mimeType,
      previewMimeType,
      origBytes: buffer.length,
      previewBytes,
      width,
      height,
      deduplicated: false,
    };
  }

  /**
   * Downloads (or reuses URL-cached) attachment media into the scratchpad.
   */
  async ingestAttachment(
    att: EmaAttachment,
    options: { generatePreview?: boolean } = {},
  ): Promise<MaterializedMediaEntry | null> {
    const nowMs = this.now();
    // 1. Reuse already-materialized local file if valid
    if (att.localPath && fs.existsSync(att.localPath)) {
      const buf = fs.readFileSync(att.localPath);
      return await this.ingestBuffer(buf, {
        mimeType: att.mimeType,
        fileName: att.fileName,
        sourceUrl: att.url,
        width: att.width,
        height: att.height,
        generatePreview: options.generatePreview,
      });
    }

    if (!att.url) return null;

    // 2. Fast-path URL cache hit (avoids re-downloading repeated CDN URLs)
    const cachedUrl = this.db
      .prepare(`SELECT sha256, seen_at FROM media_url_cache WHERE source_url = ?`)
      .get(att.url) as { sha256: string; seen_at: number } | undefined;
    if (cachedUrl && nowMs - cachedUrl.seen_at <= this.maxAgeMs) {
      const existing = this.getRowBySha(cachedUrl.sha256);
      if (existing && fs.existsSync(this.resolveRel(existing.rel_path))) {
        const origBuf = fs.readFileSync(this.resolveRel(existing.rel_path));
        return await this.ingestBuffer(origBuf, {
          mimeType: existing.mime_type,
          fileName: att.fileName,
          sourceUrl: att.url,
          width: existing.width ?? att.width,
          height: existing.height ?? att.height,
          generatePreview: options.generatePreview,
        });
      }
    }

    // 3. Download remote media under strict size + timeout caps
    const { buffer, mimeType } = await this.downloadBytes(att.url);
    return await this.ingestBuffer(buffer, {
      mimeType: mimeType || att.mimeType,
      fileName: att.fileName,
      sourceUrl: att.url,
      width: att.width,
      height: att.height,
      generatePreview: options.generatePreview,
    });
  }

  /**
   * Prepares all image/sticker attachments in an `EmaInput` batch for an Agent turn:
   *  - Saves deduplicated originals into the LRU-bounded scratchpad;
   *  - Compresses up to `maxInlineImagesPerBatch` previews into `data:` URLs for Gemini;
   *  - Annotates every `<Attachment>` with its scratchpad `localPath`, dimensions, and status.
   */
  async prepareBatch(batch: ReadonlyArray<EmaInput>): Promise<PreparedBatchMedia> {
    const inlineImages: InlineBatchImage[] = [];
    const enrichedBatch: EmaInput[] = [];
    let audioProcessedCount = 0;

    for (const item of batch) {
      if (!item.attachments || item.attachments.length === 0) {
        enrichedBatch.push(item);
        continue;
      }

      const nextAttachments: EmaAttachment[] = [];
      for (const att of item.attachments) {
        if (isAudioAttachment(att)) {
          if (audioProcessedCount >= this.maxAudioAttachmentsPerBatch) {
            nextAttachments.push({ ...att, kind: "audio", platformRef: "audio_batch_limit_exceeded" });
            continue;
          }
          audioProcessedCount += 1;
          try {
            const entry = await this.ingestAttachment(att, { generatePreview: false });
            if (!entry) {
              nextAttachments.push({ ...att, platformRef: "unavailable" });
              continue;
            }
            const rawBytes = fs.readFileSync(entry.origPath);
            let playablePath = entry.origPath;
            let playableMime = entry.mimeType;
            let playableSha256 = entry.sha256;
            let playableSize = entry.origBytes;
            let durationMs = att.durationMs;
            let decodedFromSilk = false;
            let decodedBytes: Uint8Array = rawBytes;
            let decodedFileName = att.fileName;

            try {
              const inspected = await inspectOrDecodeInboundAudio(rawBytes, {
                mimeType: entry.mimeType,
                fileName: att.fileName,
              });
              decodedFromSilk = inspected.decodedFromSilk;
              decodedBytes = inspected.bytes;
              decodedFileName = inspected.fileName;
              if (typeof inspected.durationMs === "number") {
                durationMs = inspected.durationMs;
              }
              if (inspected.decodedFromSilk) {
                const wavEntry = await this.ingestBuffer(
                  Buffer.from(
                    inspected.bytes.buffer,
                    inspected.bytes.byteOffset,
                    inspected.bytes.byteLength,
                  ),
                  {
                    mimeType: "audio/wav",
                    fileName: `${entry.sha256.slice(0, 12)}.wav`,
                    generatePreview: false,
                  },
                );
                playablePath = wavEntry.origPath;
                playableMime = "audio/wav";
                playableSha256 = wavEntry.sha256;
                playableSize = wavEntry.origBytes;
              }
            } catch {
              // Keep raw audio materialized on disk if SILK decode fails
            }

            let transcript = att.transcript;
            let status = decodedFromSilk ? "audio_decoded_no_stt" : "audio_no_stt";
            // Authoritative dynamic getter: returning `null` revokes STT without falling back to a static instance.
            const transcriber = this.getAudioTranscriber
              ? this.getAudioTranscriber()
              : this.audioTranscriber;
            if (!transcript && transcriber?.isConfigured) {
              try {
                const sttRes = await transcriber.transcribe({
                  bytes: decodedBytes,
                  mimeType: playableMime,
                  fileName: decodedFileName,
                  ...(typeof durationMs === "number" ? { durationMs } : {}),
                });
                if (sttRes.transcript) {
                  transcript = sttRes.transcript;
                  status = "audio_transcribed";
                } else {
                  status = decodedFromSilk
                    ? "audio_decoded_empty_transcript"
                    : "audio_empty_transcript";
                }
                if (typeof sttRes.durationMs === "number" && !durationMs) {
                  durationMs = sttRes.durationMs;
                }
              } catch {
                status = decodedFromSilk ? "audio_decoded_stt_failed" : "audio_stt_failed";
              }
            } else if (transcript) {
              status = "audio_transcribed";
            }

            nextAttachments.push({
              ...att,
              kind: "audio",
              mimeType: playableMime,
              size: playableSize,
              localPath: playablePath,
              sha256: playableSha256,
              ...(typeof durationMs === "number" ? { durationMs } : {}),
              ...(transcript ? { transcript } : {}),
              platformRef: status,
            });
          } catch {
            nextAttachments.push({ ...att, platformRef: "download_failed" });
          }
          continue;
        }

        if (!isImageAttachment(att)) {
          nextAttachments.push(att);
          continue;
        }

        const wantsInline = inlineImages.length < this.maxInlineImagesPerBatch;
        try {
          const entry = await this.ingestAttachment(att, { generatePreview: wantsInline });
          if (!entry) {
            nextAttachments.push({ ...att, platformRef: "unavailable" });
            continue;
          }

          let status = "scratchpad_only";
          if (wantsInline && entry.previewPath && fs.existsSync(entry.previewPath)) {
            const previewBuf = fs.readFileSync(entry.previewPath);
            if (previewBuf.length > 0) {
              const previewMime = entry.previewMimeType || "image/webp";
              inlineImages.push({
                imageUrl: `data:${previewMime};base64,${previewBuf.toString("base64")}`,
                mimeType: previewMime,
                sha256: entry.sha256,
                localPath: entry.origPath,
                messageId: item.id,
                bytes: previewBuf.length,
              });
              status = "inline_preview";
            }
          }

          nextAttachments.push({
            ...att,
            mimeType: entry.mimeType,
            size: entry.origBytes,
            width: entry.width ?? att.width,
            height: entry.height ?? att.height,
            localPath: entry.origPath,
            sha256: entry.sha256,
            platformRef: status,
          });
        } catch {
          nextAttachments.push({ ...att, platformRef: "download_failed" });
        }
      }

      enrichedBatch.push({
        ...item,
        attachments: nextAttachments,
      });
    }

    return { batch: enrichedBatch, inlineImages };
  }

  /**
   * Enforces TTL (`maxAgeMs`) and total disk quota (`maxTotalBytes`) via LRU eviction.
   * Returns number of evicted objects.
   */
  prune(protectedSha256?: string): number {
    const nowMs = this.now();
    const cutoff = nowMs - this.maxAgeMs;
    let evicted = 0;

    const removeRow = (row: {
      sha256: string;
      rel_path: string;
      preview_rel_path: string | null;
    }) => {
      try {
        fs.rmSync(this.resolveRel(row.rel_path), { force: true });
      } catch {
        // Ignore
      }
      if (row.preview_rel_path) {
        try {
          fs.rmSync(this.resolveRel(row.preview_rel_path), { force: true });
        } catch {
          // Ignore
        }
      }
      this.db.prepare(`DELETE FROM media_objects WHERE sha256 = ?`).run(row.sha256);
      this.db.prepare(`DELETE FROM media_url_cache WHERE sha256 = ?`).run(row.sha256);
      evicted += 1;
    };

    // 1. Evict TTL-expired entries
    const expired = this.db
      .prepare(
        `SELECT sha256, rel_path, preview_rel_path
         FROM media_objects WHERE last_seen_at < ?`,
      )
      .all(cutoff) as Array<{
      sha256: string;
      rel_path: string;
      preview_rel_path: string | null;
    }>;
    for (const row of expired) {
      if (row.sha256 === protectedSha256) continue;
      removeRow(row);
    }

    // 2. Evict oldest LRU entries until total bytes <= maxTotalBytes
    const sumRow = this.db
      .prepare(`SELECT COALESCE(SUM(orig_bytes + preview_bytes), 0) AS total FROM media_objects`)
      .get() as { total: number };
    let totalBytes = Number(sumRow?.total ?? 0);

    if (totalBytes > this.maxTotalBytes) {
      const oldest = this.db
        .prepare(
          `SELECT sha256, rel_path, preview_rel_path, orig_bytes, preview_bytes
           FROM media_objects ORDER BY last_seen_at ASC`,
        )
        .all() as Array<{
        sha256: string;
        rel_path: string;
        preview_rel_path: string | null;
        orig_bytes: number;
        preview_bytes: number;
      }>;

      for (const row of oldest) {
        if (totalBytes <= this.maxTotalBytes) break;
        if (row.sha256 === protectedSha256) continue;
        removeRow(row);
        totalBytes -= Number(row.orig_bytes) + Number(row.preview_bytes);
      }
    }

    // 3. Prune expired URL cache rows
    this.db.prepare(`DELETE FROM media_url_cache WHERE seen_at < ?`).run(cutoff);

    return evicted;
  }

  getStats(): MediaScratchpadStats {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt, COALESCE(SUM(orig_bytes + preview_bytes), 0) AS total
         FROM media_objects`,
      )
      .get() as { cnt: number; total: number };
    return {
      count: Number(row?.cnt ?? 0),
      totalBytes: Number(row?.total ?? 0),
      maxTotalBytes: this.maxTotalBytes,
      maxAgeMs: this.maxAgeMs,
    };
  }

  dispose(): void {
    try {
      this.db.close();
    } catch {
      // Ignore double-close
    }
  }
}
