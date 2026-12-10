/**
 * @prism-shadow/ema - Safe Bounded Regular-File Reader
 *
 * Defends against symlink traversal (`O_NOFOLLOW`), FIFO/device hangs (`O_NONBLOCK`),
 * non-regular files (`fstatSync().isFile()`), and OOM reads (`maxBytes`).
 */

import fs from "node:fs";
import path from "node:path";

export function isPathWithinAllowedRoots(
  candidatePath: string,
  allowedRoots: readonly string[],
): string | null {
  if (!candidatePath || !candidatePath.trim()) return null;
  let realCandidate: string;
  try {
    realCandidate = fs.realpathSync(path.resolve(candidatePath));
  } catch {
    return null;
  }
  for (const root of allowedRoots) {
    if (!root || !root.trim()) continue;
    let realRoot: string;
    try {
      realRoot = fs.realpathSync(path.resolve(root));
    } catch {
      continue;
    }
    const rel = path.relative(realRoot, realCandidate);
    if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))) {
      return realCandidate;
    }
  }
  return null;
}

export function readRegularFileBounded(
  filePath: string,
  maxBytes: number,
  label = "file",
): Buffer {
  const flags =
    fs.constants.O_RDONLY |
    (fs.constants.O_NOFOLLOW ?? 0) |
    (fs.constants.O_NONBLOCK ?? 0);
  let fd: number;
  try {
    fd = fs.openSync(filePath, flags);
  } catch (err: any) {
    if (err?.code === "ELOOP") {
      throw new Error(`Refusing to follow symlink for ${label}: ${filePath}`);
    }
    throw err;
  }
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) {
      throw new Error(`Refusing to read non-regular ${label}: ${filePath}`);
    }
    if (stat.size > maxBytes) {
      throw new Error(
        `${label} exceeds maximum allowed size (${stat.size} > ${maxBytes} bytes): ${filePath}`,
      );
    }
    const chunks: Buffer[] = [];
    let total = 0;
    const chunkSize = Math.min(64 * 1024, Math.max(1024, maxBytes + 1));
    const buf = Buffer.allocUnsafe(chunkSize);
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (n <= 0) break;
      total += n;
      if (total > maxBytes) {
        throw new Error(
          `${label} exceeded maximum allowed size (${maxBytes} bytes) while reading: ${filePath}`,
        );
      }
      chunks.push(Buffer.from(buf.subarray(0, n)));
    }
    return Buffer.concat(chunks, total);
  } finally {
    fs.closeSync(fd);
  }
}
