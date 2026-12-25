import { constants, openSync, closeSync, fstatSync, readSync } from "node:fs";

export function withSnapshot<T>(file: string, privateFile: boolean, load: (fd: number, size: number) => T): T | undefined {
  let fd: number | undefined;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = fstatSync(fd);
    if (!info.isFile() || info.nlink !== 1) return;
    if (privateFile && process.getuid && (info.uid !== process.getuid() || (info.mode & 0o077))) return;
    return load(fd, info.size);
  } catch { return; }
  finally { if (fd !== undefined) closeSync(fd); }
}

/**
 * Bounded projection of legacy JSON snapshots. Split just the requested
 * top-level array, never on newlines or a substring of a message. JSON.parse
 * still validates each row and the entire envelope. A partial result is not
 * usable: callers must only return the projection after this function returns.
 */
export function historyWindow(
  fd: number, field: "messages" | "memoryIndex", take: (row: unknown) => void,
): Record<string, unknown> {
  const before = fstatSync(fd, { bigint: true });
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const chunk = Buffer.allocUnsafe(64 * 1024);
  let keyStart = -1, target = false;
  let depth = 0, quoted = false, escape = false;
  let inside = false, seen = false, first = true;
  let envelope = "", part = "";
  let bytes = 0;
  // The bound is per record, not per lifetime. A pathological single record
  // cannot make the foreground process allocate the whole archive.
  const bound = 32 * 1024 * 1024;
  while (true) {
    const n = readSync(fd, chunk, 0, chunk.length, null);
    const s = decoder.decode(chunk.subarray(0, n), { stream: n !== 0 });
    bytes += n;
    let from = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (escape) { escape = false; continue; }
      if (quoted && c === "\\") { escape = true; continue; }
      if (c === '"') {
        if (!quoted && depth === 1) keyStart = part.length + i - from;
        quoted = !quoted;
        continue;
      }
      if (quoted) continue;
      if (c === ":" && depth === 1) {
        part += s.slice(from, i);
        from = i;
        target = JSON.parse(part.slice(keyStart)) === field;
        if (target && seen) throw Error("Repeated history field");
        if (target) seen = true;
      } else if (c === "[" && depth === 1 && target) {
        inside = true;
        target = false;
        envelope = part + s.slice(from, i + 1);
        part = "";
        from = i + 1;
      } else if (inside && depth === 2 && (c === "," || c === "]")) {
        part += s.slice(from, i);
        if (part.length > bound) throw Error("History row too large");
        if (c === "," || !first || !/^[\x20\r\n\t]*$/.test(part)) take(JSON.parse(part));
        first = false;
        part = "";
        from = i + 1;
        if (c === "]") {
          inside = false;
          part = envelope + "]";
          envelope = "";
        }
      }
      if (c === "[" || c === "{") depth++;
      if (c === "]" || c === "}") depth--;
    }
    part += s.slice(from);
    if (part.length > bound || BigInt(bytes) > before.size) throw Error("Invalid history size");
    if (!n) break;
  }
  const after = fstatSync(fd, { bigint: true });
  if (!seen || inside || BigInt(bytes) !== before.size || before.size !== after.size ||
      before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs) throw Error("Invalid history");
  const header = JSON.parse(part);
  if (!Array.isArray(header?.[field]) || header[field].length) throw Error("Invalid history field");
  return header;
}
