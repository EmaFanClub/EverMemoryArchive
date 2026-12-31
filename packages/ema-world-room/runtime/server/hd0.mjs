import { readFileSync as read, readdirSync as ls } from "node:fs";
import { join, basename } from "node:path";
import * as T from "three";
import { loadMesh } from "./fbx.mjs";

// Read the owner's HD0 prefab directly; no Unity project files are modified.
export function openRoom(root) {
  const files = (dir) => ls(join(root, dir), { recursive: true }).map((n) => join(root, dir, n));
  const txt = (f) => read(f, "utf8");
  const meta = (f) => txt(f + ".meta").match(/^guid: (\w+)/m)[1];
  const materials = files("Materials").filter((n) => n.endsWith(".mat"));
  const textures = Object.fromEntries(
    files("Textures")
      .filter((n) => n.endsWith(".png"))
      .map((f) => [meta(f), f]),
  );
  const V = (...x) => new T.Vector3(...x);
  const quat = (...x) => new T.Quaternion(...x);
  const props = (s, prop, def = [0, 0, 0]) => {
    const hit = s.match(new RegExp(" " + prop + ": \\{([^}]+)\\}"));
    return hit ? [...hit[1].matchAll(/\w+: ([^,]+)/g)].map((x) => Number(x[1])) : def;
  };
  const color = (m, c) => props(m, c, c === "_Color" ? [1, 1, 1] : [0, 0, 0]).slice(0, 3);
  function palette() {
    const defs = {};
    for (const f of materials) {
      const m = txt(f),
        key = basename(f, ".mat");
      const file = m.match(/- _MainTex:\s+m_Texture: \{[^}\n]+guid: (\w+)/)?.[1];
      defs[key] = {
        base: color(m, "_Color"),
        emit: color(m, "_EmissionColor"),
        tex: textures[file] ? file : undefined,
        metal: Number(m.match(/- _Metallic: ([\d.]+)/)?.[1] || 0),
      };
    }
    return defs;
  }
  function transforms() {
    const blocks = txt(join(root, "Prefabs/HD0_Room.prefab"))
      .split(/^--- !u!/m)
      .slice(1);
    const t = {},
      meshes = {};
    for (const b of blocks) {
      if (b.startsWith("4 &") && b.includes("  m_LocalRotation:")) {
        const id = b.match(/^4 &(\d+)/)[1],
          p = props(b, "m_LocalPosition"),
          r = props(b, "m_LocalRotation"),
          s = props(b, "m_LocalScale");
        const m = new T.Matrix4().compose(
          V(p[0], p[1], -p[2]),
          quat(-r[0], -r[1], r[2], r[3]).normalize(),
          V(...s),
        );
        t[id] = { parent: b.match(/m_Father: \{fileID: (-?\d+)/)[1], m };
      }
      if (b.startsWith("1001 &")) {
        const guid = b.match(/m_SourcePrefab: \{.*?guid: (\w+)/)?.[1];
        if (!guid) continue;
        const id = b.match(/m_TransformParent: \{fileID: (\d+)/)[1];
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
  function uv(v) {
    return Math.max(-1e4, Math.min(1e4, Number.isFinite(v) ? v : 0));
  }
  function readRoom() {
    const world = transforms(),
      defs = palette(),
      chunks = {},
      bounds = {},
      info = {};
    for (const path of files("Models").filter((n) => n.endsWith(".fbx"))) {
      const key = basename(path, ".fbx"),
        ent = world[meta(path)];
      if (!ent || /^(?:Rain_Curtains|Balcony_Guard|Glass_Rain)$/.test(key)) continue;
      const node = loadMesh(path);
      node.applyMatrix4(ent.m);
      node.updateMatrixWorld(true);
      const box = new T.Box3().setFromObject(node);
      bounds[key] = [...box.min.toArray(), ...box.max.toArray()].map((x) => +x.toFixed(3));
      node.traverse((obj) => {
        if (!obj.isMesh) return;
        const geom = obj.geometry;
        geom.applyMatrix4(obj.matrixWorld);
        const a = geom.attributes,
          mat = Array.isArray(obj.material) ? obj.material : [obj.material];
        const groups = geom.groups.length
          ? geom.groups
          : [{ start: 0, count: a.position.count, materialIndex: 0 }];
        for (const g of groups) {
          const id = mat[g.materialIndex]?.name || "M_PaintWhite";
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
          const part = (chunks[fixture + "|" + id] ??= []);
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
          part.push(Buffer.from(block.buffer));
        }
      });
    }

    const objects = [],
      buffers = [];
    let count = 0;
    for (const [name, blocks] of Object.entries(chunks)) {
      const [fixture, mat] = name.split("|"),
        bin = Buffer.concat(blocks);
      objects.push({ fixture, ...defs[mat], name: mat, start: count, count: bin.length / 4 });
      count += bin.length / 4;
      buffers.push(bin);
    }
    const models = Object.keys(bounds).length;
    if (!Number.isInteger(count / 24) || models < 60) throw new Error("HD0 content unavailable");
    const head = Buffer.from(JSON.stringify({ objects, models })),
      header = Buffer.alloc(4 + Math.ceil(head.length / 4) * 4);
    header.writeUInt32LE(head.length);
    head.copy(header, 4);
    return {
      bin: Buffer.concat([header, ...buffers]),
      bounds,
      info,
      models,
      triangles: count / 24,
    };
  }

  return { textures, readRoom };
}
