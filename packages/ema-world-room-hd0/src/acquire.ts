import { unpackTar } from "modern-tar";
import { unzipSync } from "three/addons/libs/fflate.module.js";
import { readHD0 } from "./hd0-assets.ts";
import { HD0_MAX_BYTES } from "./source.ts";
export { HD0_SOURCE, HD0_MAX_BYTES } from "./source.ts";

const root = "Assets/HashidaWorks/HD0/";
const prefab = "Prefabs/HD0_Room.prefab";
const asset = (path: string) => path === prefab || /^(?:Models\/.+\.fbx|Materials\/.+\.mat|Textures\/.+\.png)$/.test(path);
const utf8 = new TextDecoder("utf-8", { fatal: true });
const invalid = (): never => { throw Error("无法识别 HD0 原始资源，请选择作者提供的 ZIP 或 .unitypackage。"); };

function budget() {
  let retained = 0;
  return (path: string, size: number) => {
    const limit = path.endsWith("/pathname") ? 4096 : path.endsWith(".meta") ? 4 * 2 ** 20 : 128 * 2 ** 20;
    if (!Number.isSafeInteger(size) || size < 1 || size > limit || (retained += size) > HD0_MAX_BYTES) invalid();
  };
}

// These are archive keys only. Never join them to a filesystem path or URL.
function key(name: string) {
  const path = name.replace(/^\.\//, "").replace(/\/$/, "");
  if (path.length > 1024 || /[\\:\x00-\x1f\x7f]/.test(path) ||
      path.split("/").some(part => !part || part === "." || part === "..")) invalid();
  return path;
}

async function unityPackage(file: Blob): Promise<Blob> {
  if (!file || file.size < 22 || file.size > HD0_MAX_BYTES) invalid();
  const [a, b, c, d] = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (a === 31 && b === 139 && c === 8) return file;
  if (a !== 80 || b !== 75 || c !== 3 || d !== 4) invalid();
  const zip = new Uint8Array(await file.arrayBuffer());
  // A single member, without fflate's optional browser Worker in the local host.
  let count = 0, member = "", bytes = 0;
  const files = unzipSync(zip, {
    filter({ name, size, originalSize }) {
      if (++count > 4096) invalid();
      if (name === "./") return false;
      const path = key(name);
      if (name.endsWith("/") || !/(^|\/)HD0[^/]*\.unitypackage$/i.test(path)) return false;
      if (member || !size || size > zip.length || !originalSize || originalSize > HD0_MAX_BYTES) invalid();
      member = name;
      bytes = originalSize;
      return true;
    },
  });
  const data = files[member];
  if (!data || data.length !== bytes || data.length > HD0_MAX_BYTES) invalid();
  return new Blob([data]);
}

// Unity can put an asset before its pathname. Read the index first, then buffer
// only the selected files. No script, preview or unrelated asset is retained.
function entries(file: Blob, wanted: (name: string) => boolean) {
  const seen = new Set<string>(), reserve = budget();
  let total = 0, count = 0;
  const tar = file.stream().pipeThrough(new DecompressionStream("gzip")).pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, stream) {
        if ((total += chunk.length) > 2 * HD0_MAX_BYTES) invalid();
        stream.enqueue(chunk);
      },
    }),
  );
  return unpackTar(tar, {
    strict: true,
    filter({ name, type, size, linkname }) {
      if (++count > 16384 || linkname || (type !== "file" && type !== "directory")) invalid();
      if (type === "directory" && (name === "." || name === "./")) return false;
      const path = key(name);
      if (type === "directory") return false;
      if (seen.has(path)) invalid();
      seen.add(path);
      if (!wanted(path)) return false;
      reserve(path, size);
      return true;
    },
  });
}

export async function acquireHD0(file: Blob): Promise<Map<string, Uint8Array>> {
  const archive = await unityPackage(file);
  const paths = new Map<string, string>(), names = new Set<string>();
  const index = await entries(archive, path => /^[a-f0-9]{32}\/pathname$/.test(path));
  for (const { header, data } of index) {
    const path = key(utf8.decode(data).replace(/\r?\n$/, ""));
    if (!path.startsWith(root)) continue;
    const relative = path.slice(root.length);
    if (!asset(relative)) continue;
    if (names.has(relative.toLowerCase())) invalid();
    names.add(relative.toLowerCase());
    const member = key(header.name).slice(0, 32) + "/asset";
    paths.set(member, relative);
    paths.set(member + ".meta", relative + ".meta");
  }
  if (!names.has(prefab.toLowerCase())) invalid();
  const files = new Map<string, Uint8Array>();
  for (const { header, data } of await entries(archive, path => paths.has(path))) {
    const name = key(header.name);
    if (!data) return invalid();
    if (name.endsWith(".meta")) {
      const ids = utf8.decode(data).match(/^guid: .*$/gm);
      if (ids?.length !== 1 || ids[0] !== "guid: " + name.slice(0, 32)) invalid();
    }
    files.set(paths.get(name)!, data);
  }
  if (!files.has(prefab)) invalid();
  return readHD0(files);
}

// Select the HD0 folder itself. Never read a sibling avatar or Unity scripts.
export async function acquireHD0Folder(files: readonly File[]): Promise<Map<string, Uint8Array>> {
  if (files.length > 16384) invalid();
  const selected = new Map<string, Uint8Array>(), names = new Set<string>(), reserve = budget();
  for (const file of files) {
    if (!file.webkitRelativePath?.startsWith("HD0/")) continue;
    const relative = key(file.webkitRelativePath).slice(4);
    if (!asset(relative.replace(/\.meta$/, ""))) continue;
    if (names.has(relative.toLowerCase())) invalid();
    names.add(relative.toLowerCase());
    reserve(relative, file.size);
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length !== file.size) invalid();
    selected.set(relative, bytes);
  }
  if (!selected.has(prefab)) invalid();
  return readHD0(selected);
}
