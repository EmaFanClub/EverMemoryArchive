/**
 * @prism-shadow/ema - Default Image Preview Compressor for EmaMediaScratchpad
 */

import crypto from "node:crypto";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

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
    im.thumbnail((max_dim, max_dim), getattr(Image, "Resampling", Image).LANCZOS)
    try:
        im.save(dst, format="WEBP", quality=quality, method=4)
        mime = "image/webp"
    except Exception:
        rgb = im.convert("RGB")
        rgb.save(dst, format="JPEG", quality=quality, optimize=True)
        mime = "image/jpeg"
print(json.dumps({"width": ow, "height": oh, "mime": mime}))
`.trim();

function makeTempPreviewPath(outPath: string): string {
  return `${outPath}.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
}

function finalizeTempPreview(tmpPath: string, outPath: string): Buffer | null {
  try {
    if (!fs.existsSync(tmpPath)) return null;
    const data = fs.readFileSync(tmpPath);
    if (data.length === 0) {
      fs.rmSync(tmpPath, { force: true });
      return null;
    }
    fs.renameSync(tmpPath, outPath);
    return data;
  } catch {
    try {
      fs.rmSync(tmpPath, { force: true });
    } catch {}
    return null;
  }
}

/**
 * Default preview compressor: tries Python Pillow first (fast, EXIF-aware, GIF first-frame),
 * then falls back to ImageMagick `convert`, and finally falls back to raw original only when
 * the original is already tiny (<= 128 KiB). Writes via unique temp file + atomic rename.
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
  const pilTmp = makeTempPreviewPath(outPath);
  try {
    const { stdout } = await execFileAsync(
      "python3",
      ["-c", PYTHON_PIL_COMPRESS_SCRIPT, origPath, pilTmp, String(maxDimension), String(quality)],
      { timeout: 10_000, maxBuffer: 256 * 1024 },
    );
    const meta = JSON.parse(stdout.trim()) as {
      width?: number;
      height?: number;
      mime?: string;
    };
    const data = finalizeTempPreview(pilTmp, outPath);
    if (data) {
      return {
        data,
        mimeType: meta.mime || "image/webp",
        origWidth: typeof meta.width === "number" ? meta.width : undefined,
        origHeight: typeof meta.height === "number" ? meta.height : undefined,
      };
    }
  } catch {
    try {
      fs.rmSync(pilTmp, { force: true });
    } catch {}
  }

  // 2. Try ImageMagick `convert`
  const imTmp = makeTempPreviewPath(outPath);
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
        `webp:${imTmp}`,
      ],
      { timeout: 10_000, maxBuffer: 256 * 1024 },
    );
    const data = finalizeTempPreview(imTmp, outPath);
    if (data) {
      return { data, mimeType: "image/webp" };
    }
  } catch {
    try {
      fs.rmSync(imTmp, { force: true });
    } catch {}
  }

  // 3. Safe small-original fallback (never inline huge uncompressed images)
  const fallbackTmp = makeTempPreviewPath(outPath);
  try {
    const raw = fs.readFileSync(origPath);
    const cleanMime = origMimeType.split(";")[0].trim().toLowerCase();
    if (
      raw.length > 0 &&
      raw.length <= 128 * 1024 &&
      ["image/png", "image/jpeg", "image/webp", "image/gif"].includes(cleanMime)
    ) {
      fs.writeFileSync(fallbackTmp, raw);
      const data = finalizeTempPreview(fallbackTmp, outPath);
      if (data) return { data, mimeType: cleanMime };
    }
  } catch {
    try {
      fs.rmSync(fallbackTmp, { force: true });
    } catch {}
  }

  return null;
}
