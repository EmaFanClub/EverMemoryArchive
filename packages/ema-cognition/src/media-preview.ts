/**
 * On-demand still previews for the scratchpad. No host image tools are needed.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { Worker } from "node:worker_threads";
import type { PreviewJob, PreviewReply } from "./media-preview-worker.js";
import { readRegularFileBounded } from "./safe-file-read.js";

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

const MAX_INPUT = 32 * 1024 * 1024;
const MAX_RAW = 128 * 1024;
const RAW_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

// Select only raster decoders by file signature, not by attachment name or MIME.
function rasterFormat(b: Buffer): PreviewJob["format"] | undefined {
  const header = b.toString("latin1", 0, 12);
  if (header.startsWith("\x89PNG\r\n\x1a\n")) return "PNG";
  if (header.startsWith("\xff\xd8\xff")) return "JPEG";
  if (header.startsWith("GIF87a") || header.startsWith("GIF89a")) return "GIF";
  if (header.startsWith("RIFF") && header.slice(8) === "WEBP") return "WEBP";
  if (header.startsWith("BM")) return "BMP";
  if (/^ftyp(avi[fs])$/.test(header.slice(4))) return "AVIF";
  if (/^ftyp(heic|heix|mif1)$/.test(header.slice(4))) return "HEIC";
  return undefined;
}

// Studio ships the WASM next to the worker; the standalone SDK resolves
// its own dependency. Do not fall back to user-installed code in Studio.
declare const __EMA_EMBEDDED_MEDIA__: boolean;
function sdkCodec(): string {
  return createRequire(import.meta.url).resolve("@imagemagick/magick-wasm/magick.wasm");
}
let moduleCache: Promise<WebAssembly.Module> | undefined;
function loadCodec(): Promise<WebAssembly.Module> {
  if (!moduleCache) {
    const source = typeof __EMA_EMBEDDED_MEDIA__ !== "undefined" && __EMA_EMBEDDED_MEDIA__
      ? new URL("./magick.wasm", import.meta.url)
      : sdkCodec();
    moduleCache = fs.promises.readFile(source).then((bytes) => WebAssembly.compile(bytes));
  }
  return moduleCache;
}

async function runWorker(job: PreviewJob, remaining: number): Promise<PreviewReply> {
  if (remaining <= 0) return "refused";
  const ext = new URL(import.meta.url).pathname.endsWith(".ts") ? ".ts" : ".js";
  const worker = new Worker(new URL(`./media-preview-worker${ext}`, import.meta.url), {
    workerData: job,
    execArgv: [],
    resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 16 },
  });
  let timer: NodeJS.Timeout | undefined;
  try {
    return await new Promise<PreviewReply>((resolve) => {
      timer = setTimeout(() => resolve("refused"), remaining);
      worker.once("message", resolve);
      worker.once("error", () => resolve(null));
      worker.once("exit", () => resolve(null));
    });
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
}

async function render(
  bytes: Buffer,
  mime: string,
  maxDimension: number,
  quality: number,
  deadline: number,
): Promise<CompressedImagePreview | null> {
  if (!bytes.length) return null;
  const format = rasterFormat(bytes);
  if (format) {
    try {
      const codec = await loadCodec();
      const result = await runWorker(
        { codec, bytes, format, maxDimension, quality },
        deadline - performance.now(),
      );
      if (result === "refused") return null;
      if (result?.data.length) return { ...result, data: Buffer.from(result.data) };
    } catch {
      // A missing codec may still use the same small-original fallback as a decode failure.
    }
  }
  const mimeType = mime.split(";")[0].trim().toLowerCase();
  return bytes.length <= MAX_RAW && RAW_TYPES.has(mimeType) ? { data: bytes, mimeType } : null;
}

function publish(outPath: string, data: Buffer): void {
  fs.mkdirSync(path.dirname(outPath), { recursive: true, mode: 0o700 });
  const tmp = `${outPath}.tmp-${crypto.randomUUID()}`;
  const fd = fs.openSync(tmp, "wx", 0o600);
  try {
    try {
      fs.writeFileSync(fd, data);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, outPath);
  } catch (error) {
    fs.rmSync(tmp, { force: true });
    throw error;
  }
}

// One WASM heap at a time. Queue paths, never entire attachments, and count
// waiting against the same deadline so a burst cannot stall the host.
let queue = Promise.resolve();
let pending = 0;
export async function defaultCompressImagePreview(
  origPath: string,
  origMimeType: string,
  outPath: string,
  maxDimension: number,
  quality: number,
): Promise<CompressedImagePreview | null> {
  if (
    pending >= 8 ||
    path.resolve(origPath) === path.resolve(outPath) ||
    !Number.isSafeInteger(maxDimension) ||
    maxDimension < 1 ||
    !Number.isInteger(quality) ||
    quality < 1 ||
    quality > 100
  )
    return null;
  pending++;
  const deadline = performance.now() + 10_000;
  const job = queue.then(async () => {
    if (performance.now() >= deadline) return null;
    const bytes = readRegularFileBounded(origPath, MAX_INPUT, "preview source");
    const preview = await render(bytes, origMimeType, maxDimension, quality, deadline);
    if (preview) publish(outPath, preview.data);
    return preview;
  });
  queue = job.then(
    () => undefined,
    () => undefined,
  );
  try {
    return await job;
  } catch {
    return null;
  } finally {
    pending--;
  }
}
