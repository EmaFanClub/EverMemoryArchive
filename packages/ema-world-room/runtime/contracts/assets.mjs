// The packer, installed host and browser read the same ema.assets.v1 bytes.
// Only this table selects validators; a manifest cannot supply a script or URL.
const format = "ema.assets.v1";
const adapters = new Map([
  ["hd0-v1", { kind: "room", main: "room.bin", validate: hd0 }],
  ["ema.partner.v1", { kind: "avatar", main: "model.bin", validate: avatar }],
]);
const maxBytes = { avatar: 96 * 2**20, room: 256 * 2**20 };
const slug = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const texture = /^tex\/[a-f0-9]{32}$/;
const invalid = (reason = "不支持的资源包") => { throw Error(reason); };
const bytes = data => new Uint8Array(data);
const little = data => new DataView(data.buffer, data.byteOffset, data.byteLength);
const text = new TextDecoder("utf-8", { fatal: true });
export function header(data) {
  if (data.length < 5) invalid();
  const n = little(data).getUint32(0, true);
  if (!n || n > 262144 || n > data.length - 4) invalid("资源头损坏");
  const obj = JSON.parse(text.decode(data.subarray(4, 4+n)));
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) invalid();
  return obj;
}
function avatar(data, files, id) {
  const h = header(data);
  if (files.size !== 1 || h.format !== "ema.partner.v1" || h.actor !== id ||
      !Array.isArray(h.meshes) || !h.meshes.length || !h.joints?.Hips ||
      !h.joints.Head || !h.joints.HandL || !h.joints.HandR) invalid("需要 EMA 人形外观包");
}
function hd0(data, files) {
  const { objects, models } = header(data);
  if (!Number.isSafeInteger(models) || models < 60 || !Array.isArray(objects) ||
      !objects.length || objects.length > 4096) invalid("场景与 HD0 适配器不匹配");
  const required = new Set(["room.bin"]);
  let total = 0, pixels = 0;
  for (const o of objects) {
    if (typeof o?.name !== "string" || typeof o.fixture !== "string" ||
        o.start !== total || !Number.isSafeInteger(o.count) ||
        o.count < 24 || o.count % 24) invalid("场景几何损坏");
    total += o.count;
    if (o.tex === undefined) continue;
    const name = "tex/" + o.tex;
    if (required.has(name)) continue;
    const png = files.get(name);
    if (!texture.test(name) || !png || png.length < 33 ||
        ![137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82].every((v,i)=>png[i]===v))
      invalid("缺少场景贴图或格式不符");
    const w = little(png).getUint32(16), h = little(png).getUint32(20);
    pixels += w*h;
    if (!w || !h || w > 8192 || h > 8192 || pixels > 160e6) invalid("贴图过大");
    required.add(name);
  }
  if (files.size !== required.size || data.length !== 4 + Math.ceil(little(data).getUint32(0,true)/4)*4 + 4*total)
    invalid("场景包含未引用的资源或数据不完整");
}
export async function hash(data) {
  if (!globalThis.crypto?.subtle) invalid("请在 HTTPS 或 localhost 的 Penguin 中打开，以校验文件");
  const digest = bytes(await crypto.subtle.digest("SHA-256",data));
  return Array.from(digest, x=>x.toString(16).padStart(2,"0")).join("");
}
function schema(meta, kind) {
  const def = adapters.get(meta.adapter);
  if (meta.format !== format || !def || def.kind !== kind || kind !== meta.kind ||
      typeof meta.id !== "string" || !slug.test(meta.id) ||
      Object.keys(meta).some(k=>!["format","kind","adapter","id","files"].includes(k)) ||
      !Array.isArray(meta.files) || !meta.files.length || meta.files.length > 256)
    invalid("包类型、版本或适配器不匹配");
  return def;
}
export async function openPackage(file, kind) {
  if (!maxBytes[kind] || !file || !Number.isSafeInteger(file.size) ||
      file.size < 5 || file.size > maxBytes[kind]) invalid("资源包缺失或过大");
  const data = bytes(await file.arrayBuffer());
  const meta = header(data), def = schema(meta, kind);
  const files = new Map();
  let offset = little(data).getUint32(0,true)+4;
  for (const item of meta.files) {
    const {name, size, sha256} = item;
    if (Object.keys(item).length !== 3 || files.has(name) || typeof name!=="string" ||
        !(name===def.main || (kind==="room" && texture.test(name))) ||
        !Number.isSafeInteger(size) || size < 1 || offset + size > data.length) invalid("非法资源条目");
    const block = data.subarray(offset,offset+size);
    if (await hash(block) !== sha256) invalid("文件校验失败，请重新选择资源包");
    files.set(name,block);
    offset += size;
  }
  if (offset !== file.size || !files.has(def.main)) invalid("文件清单不完整");
  return contents(meta,files);
}
export function contents({kind,id,adapter},files) {
  const def = adapters.get(adapter), raw = files.get(def.main);
  def.validate(raw,files,id);
  return { kind, id, adapter, files,
    data:raw.buffer.slice(raw.byteOffset,raw.byteOffset + raw.byteLength) };
}
export async function encode(kind,adapter,id,blocks) {
  const files=[];
  for (const [name,data] of blocks) files.push({name,size:data.length,sha256:await hash(data)});
  const meta = new TextEncoder().encode(JSON.stringify({format,kind,adapter,id,files}));
  const size = new Uint8Array(4);
  little(size).setUint32(0,meta.length,true);
  const result = new Blob([size,meta,...blocks.values()]);
  await openPackage(result,kind);
  return result;
}
