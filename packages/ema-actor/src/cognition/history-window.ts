import { constants, openSync, closeSync, fstatSync } from "node:fs";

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
