/**
 * One bounded raster operation, isolated from the host's event loop. The parent
 * supplies a compiled, shareable WASM module; pixel caches die with this thread.
 */
import { parentPort, workerData } from "node:worker_threads";
import {
  ImageMagick,
  initializeImageMagick,
  MagickColors,
  MagickError,
  MagickErrorSeverity,
  MagickFormat,
  MagickGeometry,
  MagickImageInfo,
  MagickReadSettings,
  ResourceLimits,
} from "@imagemagick/magick-wasm";

export interface PreviewJob {
  codec: WebAssembly.Module;
  bytes: Uint8Array;
  format: MagickFormat;
  maxDimension: number;
  quality: number;
}

export type PreviewReply =
  { data: Uint8Array; mimeType: string; origWidth: number; origHeight: number } | "refused" | null;

const MAX_EDGE = 16_384;
const MAX_PIXELS = 24_000_000;
const fits = ({ width, height }: { width: number; height: number }) =>
  width > 0 &&
  height > 0 &&
  width <= MAX_EDGE &&
  height <= MAX_EDGE &&
  width * height <= MAX_PIXELS;

// The WebP decoder enumerates the full animation even with frameCount=1.
// Compact only the worker's own copy, retaining the canvas and trailing EXIF.
function firstWebPFrame(bytes: Uint8Array): Uint8Array {
  const riff = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (riff.toString("latin1", 12, 16) !== "VP8X" || !(riff[20] & 2)) return bytes;
  const end = riff.readUInt32LE(4) + 8;
  if (end > riff.length) throw Error("Truncated WebP");
  let dest = 12,
    seen = false;
  for (let pos = 12; pos < end;) {
    const size = riff.readUInt32LE(pos + 4);
    const next = pos + 8 + size + (size & 1);
    if (next > end) throw Error("Truncated WebP chunk");
    const frame = riff.toString("latin1", pos, pos + 4) === "ANMF";
    if (!frame || !seen) {
      if (dest !== pos) riff.copyWithin(dest, pos, next);
      dest += next - pos;
    }
    seen ||= frame;
    pos = next;
  }
  riff.writeUInt32LE(dest - 8, 4);
  return riff.subarray(0, dest);
}

async function encode({
  codec,
  bytes,
  format,
  maxDimension,
  quality,
}: PreviewJob): Promise<PreviewReply> {
  await initializeImageMagick(codec);
  ResourceLimits.width = ResourceLimits.height = BigInt(MAX_EDGE);
  ResourceLimits.area = BigInt(MAX_PIXELS);
  ResourceLimits.memory = 192n * 1024n * 1024n;
  ResourceLimits.disk = 0n;
  ResourceLimits.maxMemoryRequest = 128n * 1024n * 1024n;
  ResourceLimits.maxProfileSize = 4n * 1024n * 1024n;
  ResourceLimits.listLength = 2n; // exclusive upper bound; read a single frame
  ResourceLimits.time = 10n;

  // No filenames, automatic coder selection, external delegates or frame lists.
  const settings = new MagickReadSettings({ format, frameIndex: 0, frameCount: 1 });
  try {
    if (format === MagickFormat.WebP) bytes = firstWebPFrame(bytes);
    if (!fits(MagickImageInfo.create(bytes, settings))) return "refused";
    return ImageMagick.read(bytes, settings, (image) => {
      if (!fits(image)) return "refused";
      // A frame may cover only part of the logical screen.
      if (format === MagickFormat.Gif || format === MagickFormat.WebP) {
        const { width, height, x, y } = image.page;
        if (!fits({ width, height })) return "refused";
        if (x || y || width !== image.width || height !== image.height) {
          image.extent(
            new MagickGeometry(-x, -y, width, height),
            image.hasAlpha ? MagickColors.Transparent : image.backgroundColor,
          );
          image.resetPage();
        }
      }
      image.autoOrient();
      const { width: origWidth, height: origHeight } = image;
      if (Math.max(origWidth, origHeight) > maxDimension) {
        image.thumbnail(new MagickGeometry(maxDimension, maxDimension));
      }
      image.strip();
      image.quality = quality;
      // Copy the output before the codec releases its temporary native view.
      const output = (data: Uint8Array) => Uint8Array.from(data);
      try {
        const data = image.write(MagickFormat.WebP, output);
        return { data, mimeType: "image/webp", origWidth, origHeight };
      } catch {
        const data = image.write(MagickFormat.Jpeg, output);
        return { data, mimeType: "image/jpeg", origWidth, origHeight };
      }
    });
  } catch (error) {
    if (
      error instanceof MagickError &&
      (error.severity === MagickErrorSeverity.ResourceLimitError ||
        error.severity === MagickErrorSeverity.CacheError ||
        error.severity === MagickErrorSeverity.PolicyError)
    )
      return "refused";
    return null;
  }
}

if (parentPort) parentPort.postMessage(await encode(workerData));
