import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import {
  ImageMagick,
  initializeImageMagick,
  MagickColors,
  MagickFormat,
} from "@imagemagick/magick-wasm";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { defaultCompressImagePreview, EmaMediaScratchpad } from "../src/media-scratchpad.js";

const tmpDirs: string[] = [];
function mkTmpDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

describe("packaged, offline image previews", () => {
  beforeAll(async () => {
    const wasm = createRequire(import.meta.url).resolve("@imagemagick/magick-wasm/magick.wasm");
    await initializeImageMagick(fs.readFileSync(wasm));
  });

  it("makes a real 512px WebP and records the original dimensions in the scratchpad", async () => {
    const dir = mkTmpDir("ema-media-real-");
    const buf = ImageMagick.read(MagickColors.Blue, 1200, 800, (im) =>
      im.write(MagickFormat.Png, (data) => Buffer.from(data)),
    );
    const scratchpad = new EmaMediaScratchpad({ dir, previewMaxDimension: 512 });
    try {
      const entry = await scratchpad.ingestBuffer(buf, {
        mimeType: "image/png",
        generatePreview: true,
      });
      expect([entry.width, entry.height, entry.previewMimeType]).toEqual([1200, 800, "image/webp"]);
      expect(fs.readFileSync(entry.origPath)).toEqual(buf);
      const result = fs.readFileSync(entry.previewPath!);
      expect(result.length).toBe(entry.previewBytes);
      ImageMagick.read(result, (im) => {
        expect([im.format, im.width, im.height]).toEqual(["WEBP", 512, 341]);
      });
    } finally {
      scratchpad.dispose();
    }
  });

  // A two-frame GIF89a: a red frame followed by a blue one, each 2x1.
  const gif = Buffer.from(
    "47494638396102000100800000ff00000000ff" +
      "21f904000a0000002c0000000002000100000202040a00" +
      "21f904000a0000002c00000000020001000002024c0a003b",
    "hex",
  );

  it("selects only the first GIF frame and never enlarges small sources", async () => {
    const dir = mkTmpDir("ema-media-gif-");
    const src = path.join(dir, "sticker.bin");
    const dest = path.join(dir, "nested", "preview");
    fs.writeFileSync(src, gif);
    ImageMagick.readCollection(gif, (frames) => {
      expect(frames).toHaveLength(2);
      expect(frames[1].getPixels((p) => p.getPixel(0, 0)[2])).toBe(255);
    });
    const result = await defaultCompressImagePreview(src, "image/gif", dest, 512, 80);
    expect(result?.mimeType).toBe("image/webp");
    expect(fs.readFileSync(dest)).toEqual(result?.data);
    ImageMagick.readCollection(result!.data, (frames) => {
      expect(frames).toHaveLength(1);
      const first = frames[0];
      expect([first.width, first.height]).toEqual([2, 1]);
      expect(first.getPixels((p) => p.getPixel(0, 0)[0])).toBeGreaterThan(240);
    });
  });

  it("keeps a partial GIF frame on its original canvas and decodes only the first animated WebP frame", async () => {
    const dir = mkTmpDir("ema-media-frames-");
    const src = path.join(dir, "input");
    const dest = path.join(dir, "output");
    const offset = Buffer.from(gif);
    offset.writeUInt16LE(8, 6);
    offset.writeUInt16LE(4, 8);
    offset.writeUInt16LE(3, 28);
    offset.writeUInt16LE(2, 30);
    fs.writeFileSync(src, offset);
    const frame = await defaultCompressImagePreview(src, "image/gif", dest, 512, 72);
    expect([frame?.origWidth, frame?.origHeight]).toEqual([8, 4]);
    const webp = ImageMagick.readCollection(gif, (frames) =>
      frames.write(MagickFormat.WebP, (bytes) => Buffer.from(bytes)),
    );
    expect(webp.toString("latin1").split("ANMF")).toHaveLength(3);
    fs.writeFileSync(src, webp);
    const still = await defaultCompressImagePreview(src, "image/webp", dest, 512, 72);
    expect(still?.origWidth).toBe(2);
    expect(fs.readFileSync(src)).toEqual(webp);
    ImageMagick.readCollection(still!.data, (frames) => {
      expect(frames).toHaveLength(1);
      expect(frames[0].getPixels((p) => p.getPixel(0, 0)[0])).toBeGreaterThan(240);
    });
  });

  it("uses JPEG when the requested thumbnail exceeds the WebP width limit", async () => {
    const dir = mkTmpDir("ema-media-jpeg-");
    const src = path.join(dir, "panorama");
    const dest = path.join(dir, "preview");
    const png = ImageMagick.read(MagickColors.Green, 16384, 1, (im) =>
      im.write(MagickFormat.Png, (bytes) => Buffer.from(bytes)),
    );
    fs.writeFileSync(src, png);
    const result = await defaultCompressImagePreview(src, "image/png", dest, 16384, 72);
    expect(result?.mimeType).toBe("image/jpeg");
    ImageMagick.read(fs.readFileSync(dest), (im) => {
      expect([im.format, im.width, im.height]).toEqual(["JPEG", 16384, 1]);
    });
  });

  it("applies EXIF rotation before sizing and strips metadata from the output", async () => {
    const dir = mkTmpDir("ema-media-exif-");
    const src = path.join(dir, "portrait.jpg");
    const jpeg = ImageMagick.read(MagickColors.Red, 40, 20, (im) =>
      im.write(MagickFormat.Jpeg, (data) => Buffer.from(data)),
    );
    // APP1 Exif, little-endian TIFF, one Orientation entry (6 = 90° clockwise).
    const exif = Buffer.from(
      "ffe1002245786966000049492a0008000000010012010300010000000600000000000000",
      "hex",
    );
    fs.writeFileSync(src, Buffer.concat([jpeg.subarray(0, 2), exif, jpeg.subarray(2)]));
    const dest = path.join(dir, "thumb");
    const result = await defaultCompressImagePreview(src, "image/jpeg", dest, 16, 72);
    expect([result?.origWidth, result?.origHeight]).toEqual([20, 40]);
    ImageMagick.read(fs.readFileSync(dest), (im) => {
      expect([im.width, im.height]).toEqual([8, 16]);
    });
    expect(result?.data.includes("Exif")).toBe(false);
  });

  it("rejects oversized headers and files without publishing them through the tiny fallback", async () => {
    const dir = mkTmpDir("ema-media-limits-");
    const src = path.join(dir, "input");
    const dest = path.join(dir, "out");
    const run = () => defaultCompressImagePreview(src, "image/gif", dest, 512, 72);
    fs.writeFileSync(dest, "previous");
    const oversized = Buffer.from(gif);
    oversized.writeUInt16LE(60000, 32); // image descriptor width
    fs.writeFileSync(src, oversized);
    expect(await run()).toBeNull();
    fs.truncateSync(src, 32 * 1024 * 1024 + 1);
    expect(await run()).toBeNull();
    expect(fs.readFileSync(dest, "utf8")).toBe("previous");
    expect(fs.readdirSync(dir).sort()).toEqual(["input", "out"]);
  });

  it("keeps the 128 KiB fallback MIME allowlist and cleans up a failed atomic rename", async () => {
    const dir = mkTmpDir("ema-media-fallback-");
    const src = path.join(dir, "input");
    const dest = path.join(dir, "out");
    const run = (mime = " IMAGE/PNG ; ignored") =>
      defaultCompressImagePreview(src, mime, dest, 512, 72);
    const raw = Buffer.alloc(128 * 1024, 0xab);
    fs.writeFileSync(src, raw);
    expect(await run("image/svg+xml")).toBeNull();
    expect(fs.existsSync(dest)).toBe(false);
    const result = await run();
    expect(result?.mimeType).toBe("image/png");
    expect(fs.readFileSync(dest).equals(raw)).toBe(true);
    fs.appendFileSync(src, "x");
    expect(await run()).toBeNull();
    fs.writeFileSync(src, "");
    expect(await run()).toBeNull();
    expect(fs.readFileSync(dest).equals(raw)).toBe(true);
    fs.writeFileSync(src, "tiny");
    const blocked = path.join(dir, "blocked");
    fs.mkdirSync(blocked);
    expect(await defaultCompressImagePreview(src, "image/jpeg", blocked, 512, 72)).toBeNull();
    expect(fs.readdirSync(dir).sort()).toEqual(["blocked", "input", "out"]);
  });

  it("bounds concurrent requests and admits new jobs after a failed batch", async () => {
    const dir = mkTmpDir("ema-media-burst-");
    const src = path.join(dir, "input");
    const dest = path.join(dir, "out");
    const run = () => defaultCompressImagePreview(src, "image/gif", dest, 512, 72);
    fs.writeFileSync(src, gif);
    const jobs = Array.from({ length: 8 }, (_, i) =>
      defaultCompressImagePreview(path.join(dir, "missing" + i), "image/png", dest, 512, 72),
    );
    expect(await run()).toBeNull();
    expect(await Promise.all(jobs)).toEqual(Array(8).fill(null));
    const [one, two] = await Promise.all([run(), run()]);
    expect(one?.mimeType).toBe("image/webp");
    expect(two?.data).toEqual(one?.data);
    expect(fs.readFileSync(dest)).toEqual(two?.data);
    expect(fs.readdirSync(dir).sort()).toEqual(["input", "out"]);
  });
});

describe("EmaMediaScratchpad", () => {
  it("deduplicates identical images by SHA-256 and enforces LRU disk quota + TTL eviction", async () => {
    const dir = mkTmpDir("ema-media-lru-");
    let nowMs = 1_700_000_000_000;
    const scratchpad = new EmaMediaScratchpad({
      dir,
      maxTotalBytes: 2_500, // Tight quota to exercise LRU eviction deterministically
      maxAgeMs: 60_000,
      now: () => nowMs,
      compressor: async (_origPath, _mime, outPath) => {
        const fakePreview = Buffer.alloc(100, 0xab);
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, fakePreview);
        return { data: fakePreview, mimeType: "image/webp", origWidth: 1200, origHeight: 800 };
      },
    });

    try {
      const imgA = Buffer.alloc(1_000, 1);
      const imgB = Buffer.alloc(1_000, 2);
      const imgC = Buffer.alloc(1_000, 3);

      const e1 = await scratchpad.ingestBuffer(imgA, {
        mimeType: "image/png",
        sourceUrl: "https://cdn.example.com/a1.png",
        generatePreview: true,
      });
      expect(e1.deduplicated).toBe(false);
      expect(e1.width).toBe(1200);
      expect(e1.height).toBe(800);
      expect(fs.existsSync(e1.origPath)).toBe(true);

      // Re-ingesting identical bytes from a different URL deduplicates with 0 extra disk usage
      nowMs += 1_000;
      const e1Dup = await scratchpad.ingestBuffer(imgA, {
        mimeType: "image/png",
        sourceUrl: "https://cdn.example.com/a2.png",
        generatePreview: true,
      });
      expect(e1Dup.deduplicated).toBe(true);
      expect(e1Dup.sha256).toBe(e1.sha256);
      expect(scratchpad.getStats().count).toBe(1);

      // Add imgB (total ~2200 <= 2500)
      nowMs += 1_000;
      const e2 = await scratchpad.ingestBuffer(imgB, {
        mimeType: "image/jpeg",
        generatePreview: true,
      });
      expect(scratchpad.getStats().count).toBe(2);

      // Touch imgA so imgB becomes LRU-oldest
      nowMs += 1_000;
      await scratchpad.ingestBuffer(imgA, { mimeType: "image/png", generatePreview: true });

      // Add imgC -> total would be 3300 > 2500 -> imgB must be LRU-evicted, imgA & imgC retained
      nowMs += 1_000;
      const e3 = await scratchpad.ingestBuffer(imgC, {
        mimeType: "image/webp",
        generatePreview: true,
      });
      expect(scratchpad.getStats().count).toBe(2);
      expect(scratchpad.getStats().totalBytes).toBeLessThanOrEqual(2_500);
      expect(fs.existsSync(e2.origPath)).toBe(false);
      expect(fs.existsSync(e1.origPath)).toBe(true);
      expect(fs.existsSync(e3.origPath)).toBe(true);

      // Advance past TTL (60_000ms) -> prune() evicts all expired objects
      nowMs += 120_000;
      const evicted = scratchpad.prune();
      expect(evicted).toBe(2);
      expect(scratchpad.getStats().count).toBe(0);
      expect(fs.existsSync(e1.origPath)).toBe(false);
      expect(fs.existsSync(e3.origPath)).toBe(false);
    } finally {
      scratchpad.dispose();
    }
  });
});
