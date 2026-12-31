import * as T from "three";
import { unit } from "./math.mjs";

export async function loadSnow() {
  const response = await fetch("snow.bin");
  if (!response.ok) throw Error("Snow model unavailable");
  const mats = {};
  for (const key of ["Hair", "Face", "Costume", "Face_Transparent", "Body", "Item"]) {
    const png = await fetch("snow-texture/" + key);
    if (!png.ok) throw Error("缺少 Snow 贴图：" + key);
    const size = key === "Face" || key === "Hair" ? 1536 : key === "Body" ? 768 : 1024;
    const bits = await createImageBitmap(await png.blob(), {
      imageOrientation: "flipY",
      premultiplyAlpha: "none",
      resizeWidth: size,
      resizeHeight: size,
      resizeQuality: "high",
    });
    const map = new T.Texture(bits);
    map.colorSpace = T.SRGBColorSpace;
    map.wrapS = map.wrapT = T.RepeatWrapping;
    map.needsUpdate = true;
    const overlay = key === "Face_Transparent",
      hair = key === "Hair";
    const mat = new T.MeshLambertMaterial({
      name: key,
      map,
      emissiveMap: map,
      color: 0xacaac1,
      // One skin light response. The default blue rim on the costume
      // should not tint the neck, wrists and shins differently from the face.
      emissive: key === "Face" || key === "Body" ? 0xb4abb5 : 0x8894b4,
      side: key === "Face" || overlay ? T.FrontSide : T.DoubleSide,
      transparent: overlay,
      depthWrite: !overlay,
      alphaTest: overlay ? 0.024 : hair ? 0.39 : 0.35,
    });
    // Local, soft edge light from the blue window and the warm bedside lamps.
    mat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <opaque_fragment>",
        `
        float edge = pow(clamp(1.0-abs(dot(normal,normalize(vViewPosition))),0.,1.),3.25);
        vec3 edgeTint = mix(vec3(.26,.44,.95),vec3(1.,.68,.35),smoothstep(-.45,.45,normal.x));
        outgoingLight += edgeTint * edge * (.065 + .16 * smoothstep(-.3,.45,normal.y));
        #include <opaque_fragment>`,
      );
    };
    mats[key] = mat;
  }
  return decode(await response.arrayBuffer(), mats);
}
export function decode(data, materials = {}) {
  const size = new DataView(data).getUint32(0, true);
  const parts = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, size)));
  const offset = 4 + 4 * Math.ceil(size / 4);
  for (const part of parts)
    for (const item of part.skin) {
      const geo = new T.BufferGeometry();
      const attr = ([s, n], dim, int = false) =>
        new T.BufferAttribute(new (int ? Uint16Array : Float32Array)(data, s + offset, n), dim);
      const names = ["position", "normal", "uv", "skinIndex", "skinWeight"];
      for (const [i, key] of names.entries())
        geo.setAttribute(key, attr(item.blocks[i], [3, 3, 2, 4, 4][i], i === 3));
      geo.setIndex(attr(item.indices, 1, true));
      if (item.materials.length > 1)
        for (const group of item.groups)
          geo.addGroup(group.start, group.count, group.materialIndex);
      if (item.morph.length) {
        geo.morphTargetsRelative = true;
        geo.morphAttributes.position = item.morph.map((name, i) =>
          Object.assign(attr(item.blocks[i + 5], 3), { name }),
        );
      }
      item.geo = geo;
      const mat = item.materials.map((k) => materials[k] ?? new T.MeshBasicMaterial({ name: k }));
      item.mat = mat.length === 1 ? mat[0] : mat;
    }
  return parts;
}
// Only immutable geometry, textures and materials are shared. Each instance has
// its own palette, bind transforms, skeleton texture, and expression weights.
function instantiate({ bones, skin, file }) {
  const root = new T.Group(),
    byName = {},
    meshes = {};
  root.name = file;
  const palette = bones.map(({ name, bind }) => {
    const b = (byName[name] = new T.Bone());
    b.name = name;
    b.matrix.fromArray(bind).decompose(b.position, b.quaternion, b.scale);
    return b;
  });
  bones.forEach(({ parent }, i) => (parent < 0 ? root : palette[parent]).add(palette[i]));
  root.updateMatrixWorld(true);
  const skeleton = new T.Skeleton(palette);
  for (const { name, geo, mat } of skin) {
    const m = (meshes[name] = new T.SkinnedMesh(geo, mat));
    m.name = name;
    m.frustumCulled = false;
    m.bind(skeleton, new T.Matrix4());
    root.add(m);
  }
  return { root, byName, meshes, skeleton };
}
function snow(parts, owner) {
  const { root, byName: B, meshes, skeleton } = instantiate(parts[0]),
    base = new T.Group();
  base.name = owner ? "Snow / You" : "Snow / Astra";
  let hat;
  if (owner) {
    hat = instantiate(parts[1]).root;
    B.Head.add(hat);
    hat.position.set(0, 0.105, -0.045);
    hat.rotation.set(-0.235, 0.08, -0.045);
    meshes.Hair_Ahoge.visible = false;
  }
  const face = meshes.Body;
  root.scale.setScalar(unit);
  base.add(root);
  return { base, B, meshes, face, skeleton, hat };
}

export { snow };
