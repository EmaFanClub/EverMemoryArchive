import * as T from "three";
import { loadMesh } from "./fbx.ts";

const decoder = new TextDecoder();
const stem = (path: string) => path.slice(path.lastIndexOf("/") + 1, -4);
type Material = { base: number[]; emit: number[]; tex?: string; metal: number };

// Both the selected in-memory source and the local --assets debugger use this
// reader. Paths are relative to HD0; Unity references match by GUID, not by URL.
export function openHD0(list: (dir: string) => string[], read: (path: string) => Uint8Array) {
  const txt = (path: string) => decoder.decode(read(path));
  const meta = (path: string) => {
    const guid = txt(path + ".meta").match(/^guid: (\w+)/m)?.[1];
    if (!guid) throw Error("Invalid HD0 metadata");
    return guid;
  };
  const materials = list("Materials").filter((n) => n.endsWith(".mat"));
  const textures = new Map(
    list("Textures").filter((n) => n.endsWith(".png")).map((f) => [meta(f), f]),
  );
  const V = (x: number, y: number, z: number) => new T.Vector3(x, y, z);
  const quat = (x: number, y: number, z: number, w: number) => new T.Quaternion(x, y, z, w);
  const props = (s: string, prop: string, def = [0, 0, 0]) => {
    const hit = s.match(new RegExp(" " + prop + ": \\{([^}]+)\\}"));
    return hit ? [...hit[1].matchAll(/\w+: ([^,]+)/g)].map((x) => Number(x[1])) : def;
  };
  const color = (m: string, c: string) => props(m, c, c === "_Color" ? [1, 1, 1] : [0, 0, 0]).slice(0, 3);
  function palette() {
    const defs: Record<string, Material> = Object.create(null);
    for (const f of materials) {
      const m = txt(f),
        key = stem(f);
      const file = m.match(/- _MainTex:\s+m_Texture: \{[^}\n]+guid: (\w+)/)?.[1];
      defs[key] = {
        base: color(m, "_Color"),
        emit: color(m, "_EmissionColor"),
        tex: file && textures.has(file) ? file : undefined,
        metal: Number(m.match(/- _Metallic: ([\d.]+)/)?.[1] || 0),
      };
    }
    return defs;
  }
  function transforms() {
    const blocks = txt("Prefabs/HD0_Room.prefab")
      .split(/^--- !u!/m)
      .slice(1);
    const t: Record<string, { parent: string; m: T.Matrix4 }> = Object.create(null);
    const meshes: Record<string, { id: string; m: T.Matrix4 }> = Object.create(null);
    for (const b of blocks) {
      if (b.startsWith("4 &") && b.includes("  m_LocalRotation:")) {
        const id = b.match(/^4 &(\d+)/)![1],
          p = props(b, "m_LocalPosition"),
          r = props(b, "m_LocalRotation"),
          s = props(b, "m_LocalScale");
        const m = new T.Matrix4().compose(
          V(p[0], p[1], -p[2]),
          quat(-r[0], -r[1], r[2], r[3]).normalize(),
          V(s[0], s[1], s[2]),
        );
        t[id] = { parent: b.match(/m_Father: \{fileID: (-?\d+)/)![1], m };
      }
      if (b.startsWith("1001 &")) {
        const guid = b.match(/m_SourcePrefab: \{.*?guid: (\w+)/)?.[1];
        if (!guid) continue;
        const id = b.match(/m_TransformParent: \{fileID: (\d+)/)![1];
        const opts = Object.fromEntries(
          [
            ...b.matchAll(/propertyPath: m_Local(Position|Rotation)\.(\w)\s+value: ([^ \r\n]+)/g),
          ].map(([_, p, k, v]) => [p + k, Number(v)]),
        );
        const pos = V(opts.Positionx, opts.Positiony, -opts.Positionz),
          q = quat(-opts.Rotationx, -opts.Rotationy, opts.Rotationz, opts.Rotationw);
        const m = new T.Matrix4().compose(
          pos,
          q.normalize().multiply(quat(0, 1, 0, 0)),
          V(1, 1, 1),
        );
        meshes[guid] = { id, m };
      }
    }
    for (const item of Object.values(meshes)) {
      let id = item.id;
      for (let i = 0; id !== "0" && i < 20; i++) {
        if (!t[id]) throw new Error("unresolved transform");
        item.m.premultiply(t[id].m);
        id = t[id].parent;
      }
    }
    return meshes;
  }
  function uv(v = 0) {
    return Math.max(-1e4, Math.min(1e4, Number.isFinite(v) ? v : 0));
  }
  function readRoom() {
    const world = transforms(), defs = palette();
    const chunks = new Map<string, Float32Array[]>();
    const bounds: Record<string, number[]> = Object.create(null);
    const info: Record<string, boolean> = Object.create(null);
    for (const path of list("Models").filter((n) => n.endsWith(".fbx"))) {
      const key = stem(path),
        ent = world[meta(path)];
      if (!ent || /^(?:Rain_Curtains|Balcony_Guard|Glass_Rain)$/.test(key)) continue;
      const node = loadMesh(read(path));
      node.applyMatrix4(ent.m);
      node.updateMatrixWorld(true);
      const box = new T.Box3().setFromObject(node);
      bounds[key] = [...box.min.toArray(), ...box.max.toArray()].map((x) => +x.toFixed(3));
      node.traverse((obj) => {
        if (!(obj instanceof T.Mesh)) return;
        const geom = obj.geometry;
        geom.applyMatrix4(obj.matrixWorld);
        const a = geom.attributes,
          mat = Array.isArray(obj.material) ? obj.material : [obj.material];
        const groups = geom.groups.length
          ? geom.groups
          : [{ start: 0, count: a.position.count, materialIndex: 0 }];
        for (const g of groups) {
          const id = mat[g.materialIndex ?? 0]?.name || "M_PaintWhite";
          if (id === "M_Invisible") continue;
          const fixture =
            key === "Front_Door" && id !== "M_FrameBlack"
              ? "Door"
              : key === "Desk_Chair"
                ? "Chair"
                : key === "Props_Desk" && /Key|Mouse/.test(id)
                  ? "Keys"
                  : key === "Bed" && id === "M_LinenNavy"
                    ? "Cushion"
                    : "";
          const group = fixture + "|" + id;
          const part = chunks.get(group) ?? [];
          chunks.set(group, part);
          if (!defs[id]) info[id] = true;
          const block = new Float32Array(8 * g.count);
          for (let j = 0; j < g.count; j++) {
            const i = geom.index ? geom.index.getX(g.start + j) : g.start + j;
            block[8 * j] = a.position.getX(i);
            block[8 * j + 1] = a.position.getY(i);
            block[8 * j + 2] = a.position.getZ(i);
            block[8 * j + 3] = a.normal.getX(i);
            block[8 * j + 4] = a.normal.getY(i);
            block[8 * j + 5] = a.normal.getZ(i);
            block[8 * j + 6] = uv(a.uv?.getX(i));
            block[8 * j + 7] = uv(a.uv?.getY(i));
          }
          part.push(block);
        }
      });
    }

    const objects = [];
    let count = 0;
    for (const [name, blocks] of chunks) {
      const [fixture, mat] = name.split("|");
      const length = blocks.reduce((n, block) => n + block.length, 0);
      objects.push({ fixture, ...defs[mat], name: mat, start: count, count: length });
      count += length;
    }
    const models = Object.keys(bounds).length;
    if (!count || !Number.isInteger(count / 24) || models < 60) throw Error("HD0 content unavailable");

    // room.bin: length-prefixed JSON, four-byte padding, then interleaved floats.
    const head = new TextEncoder().encode(JSON.stringify({ objects, models }));
    const offset = 4 + Math.ceil(head.length / 4) * 4;
    const bin = new Uint8Array(offset + count * 4);
    new DataView(bin.buffer).setUint32(0, head.length, true);
    bin.set(head, 4);
    const geo = new Float32Array(bin.buffer, offset);
    let start = 0;
    for (const blocks of chunks.values()) {
      for (const block of blocks) {
        geo.set(block, start);
        start += block.length;
      }
    }
    return { bin, objects, bounds, info, models, triangles: count / 24 };
  }

  return { textures, readRoom };
}

export function readHD0(files: Map<string, Uint8Array>): Map<string, Uint8Array> {
  const read = (path: string) => {
    const data = files.get(path);
    if (!data?.byteLength) throw Error("HD0 content unavailable");
    return data;
  };
  const source = openHD0(dir => [...files.keys()].filter(path => path.startsWith(dir + "/")), read);
  const { bin, objects } = source.readRoom();
  const result = new Map<string, Uint8Array>([["room.bin", bin]]);
  for (const { tex } of objects) {
    if (tex && !result.has("tex/" + tex)) result.set("tex/" + tex, read(source.textures.get(tex)!));
  }
  return result;
}
