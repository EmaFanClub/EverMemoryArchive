import * as T from "three";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadMesh } from "../../../ema-world-room-hd0/src/fbx.ts";

// Only keep channels used by the face driver. Never cache an FBX export on disk.
const channels = new Set(
  "Eye_Blink Eye_Smile1 Eye_Smile2 Eyelid_Lower_Up Eye_Brow_Parallel Mouth_a_1 Mouth_i_1 Mouth_Smile Eye_Look_Left Eye_Look_Right Eye_Look_Up Eye_Look_Down Cheek_Red Body_Shrink".split(
    " ",
  ),
);
export function openSnow(source) {
  const colors = ["Hair", "Body", "Face", "Face_Transparent", "Costume", "Item"];
  const maps = Object.fromEntries(colors.map((n) => [n, join(source, "Texture/PNG", n + ".png")]));
  function prepare() {
    const parts = [],
      data = [];
    let offset = 0;
    function push(a) {
      const len = a.byteLength,
        buf = Buffer.from(a.buffer, a.byteOffset, len);
      const at = offset;
      data.push(buf);
      offset += len;
      if (offset % 4) {
        data.push(Buffer.alloc(4 - (offset % 4)));
        offset += 4 - (offset % 4);
      }
      return [at, a.length];
    }
    for (const file of ["Snow", "Snow_Hat"]) {
      const g = loadMesh(readFileSync(join(source, "FBX", file + ".fbx")));
      g.updateMatrixWorld(true);
      const bones = [],
        skin = [],
        dict = new Map();
      g.traverse((o) => {
        if (!o.isBone || dict.has(o.name) || o.name.endsWith("_end")) return;
        const parent = o.parent.isBone ? dict.get(o.parent.name) : -1;
        const local = o.parent.isBone
          ? o.parent.matrixWorld.clone().invert().multiply(o.matrixWorld)
          : o.matrixWorld;
        if (parent === undefined) throw Error("Snow bone order");
        dict.set(o.name, bones.length);
        bones.push({ name: o.name, parent, bind: local.toArray() });
      });
      g.traverse((o) => {
        if (!o.isSkinnedMesh) return;
        const geo = o.geometry,
          attrs = geo.attributes;
        if (!o.bindMatrix.equals(new T.Matrix4())) {
          geo.applyMatrix4(o.bindMatrix);
          for (const m of geo.morphAttributes.position || [])
            m.applyMatrix3(new T.Matrix3().setFromMatrix4(o.bindMatrix));
        }
        const materials = [].concat(o.material).map((m) => m.name);
        if (!materials.every((k) => colors.includes(k))) throw Error("Snow material mismatch");
        const palette = o.skeleton.bones.map((b) => dict.get(b.name));
        const fields = ["position", "normal", "uv", "skinIndex", "skinWeight"].map((k) => attrs[k]);
        const morph = Object.keys(o.morphTargetDictionary || {}).filter((name) =>
          channels.has(name.split(".").at(-1)),
        );
        fields.push(
          ...morph.map((name) => geo.morphAttributes.position[o.morphTargetDictionary[name]]),
        );
        const stride = fields.reduce((a, b) => a + b.itemSize, 0);
        const v = new Float32Array(stride),
          pool = new Float32Array(stride * attrs.position.count);
        const keys = new Map(),
          ind = [];
        const temp = Buffer.from(v.buffer);
        for (let k = 0; k < attrs.position.count; k++) {
          let j = 0;
          for (const field of fields) {
            for (let c = 0; c < field.itemSize; c++) {
              const u = field.array[k * field.itemSize + c];
              if (
                field === attrs.skinIndex &&
                palette[u] === undefined &&
                attrs.skinWeight.array[k * 4 + c] > 0.001
              )
                throw Error("Missing palette: " + o.skeleton.bones[u].name);
              v[j++] = field === attrs.skinIndex ? (palette[u] ?? 0) : u;
            }
          }
          const id = temp.toString("base64");
          let ix = keys.get(id);
          if (ix === undefined) {
            ix = keys.size;
            keys.set(id, ix);
            pool.set(v, ix * stride);
          }
          ind.push(ix);
        }
        const blocks = [];
        for (let i = 0; i < stride;) {
          const dim = i === 6 ? 2 : i === 8 || i === 12 ? 4 : 3;
          const arr =
            i === 8 ? new Uint16Array(keys.size * dim) : new Float32Array(keys.size * dim);
          for (let j = 0; j < keys.size; j++)
            for (let k = 0; k < dim; k++) arr[j * dim + k] = pool[j * stride + i + k];
          blocks.push(push(arr));
          i += dim;
        }
        if (keys.size >= 65536) throw Error("Snow index overflow");
        skin.push({
          name: o.name,
          materials,
          morph,
          groups: geo.groups,
          blocks,
          indices: push(Uint16Array.from(ind)),
        });
      });
      parts.push({ file, bones, skin });
    }
    const str = Buffer.from(JSON.stringify(parts)),
      head = Buffer.alloc(4 + Math.ceil(str.length / 4) * 4);
    head.writeUInt32LE(str.length);
    str.copy(head, 4);
    return Buffer.concat([head, ...data]);
  }

  return { maps, prepare };
}
