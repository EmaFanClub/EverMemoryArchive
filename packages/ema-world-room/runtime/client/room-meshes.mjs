import * as T from "three";

// Geometry and fixture layout must match in headless IK checks and WebGL.
// Tests need no canvas, texture downloads or separate copy of the model.
export function roomMeshes(data, loader) {
  const n = new DataView(data).getUint32(0, true),
    head = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, n)));
  const offset = 4 + Math.ceil(n / 4) * 4,
    maps = new Map();
  const all = new T.Group();
  all.name = "HD0";
  let groups = 0;
  for (const ob of head.objects) {
    const { start, count, name, tex, base, emit } = ob;
    if (/^(T_Traffic|M_MeshWindow|M_Invisible|M_GlassRain|M_P_|M_Water)/.test(name)) continue;
    const array = new T.InterleavedBuffer(new Float32Array(data, offset + start * 4, count), 8);
    const geometry = new T.BufferGeometry();
    for (const [id, length, pos] of [
      ["position", 3, 0],
      ["normal", 3, 3],
      ["uv", 2, 6],
    ])
      geometry.setAttribute(id, new T.InterleavedBufferAttribute(array, length, pos));
    geometry.computeBoundingSphere();
    const city = name.startsWith("C_") || name.startsWith("T_");
    const tint = new T.Color(...(base || [0.6, 0.6, 0.6])).convertSRGBToLinear();
    const lit = new T.Color(...(emit || [0, 0, 0])).multiplyScalar(0.63);
    const bulb = /LampShade|BulbGlow|_LED|Screen/.test(name);
    const glass = /^M_(Glass|GlassFrost|GlassAmber|Lace)$/.test(name);
    if (glass && name === "M_Glass") continue;
    if (bulb)
      lit.add(new T.Color(name.includes("Screen") ? 0x3d86ce : 0xffc37c).multiplyScalar(0.52));
    if (city)
      tint.set(
        {
          C_Skyline: 0x182849,
          C_Mixed: 0x15315d,
          C_Res: 0x1d2549,
          C_Office: 0x213463,
          C_SignA: 0xb6e7ff,
          C_Lamp: 0xffbe77,
          C_LampSodium: 0xdba56f,
          C_Ground: 0x162540,
        }[name] || 0x25355a,
      );
    const mat = city
      ? new T.MeshBasicMaterial({ color: tint, side: T.DoubleSide })
      : new T.MeshLambertMaterial({ color: tint, emissive: lit, side: T.DoubleSide });
    mat.name = name;
    if (name === "M_ScreenDesk") {
      mat.color.set(0x102344);
      mat.emissive.set(0x375694);
    }
    if (glass) {
      mat.opacity = name === "M_Lace" ? 0.28 : 0.12;
      mat.transparent = true;
      mat.depthWrite = false;
    }
    if (tex && loader) {
      if (city) {
        mat.color.setRGB(1.66, 1.69, 2.18);
        if (name === "C_Skyline") mat.alphaTest = 0.46;
      }
      if (!maps.has(tex)) {
        const map = loader.load("tex/" + tex);
        map.wrapS = map.wrapT = T.RepeatWrapping;
        map.colorSpace = T.SRGBColorSpace;
        map.anisotropy = 2;
        maps.set(tex, map);
      }
      mat.map = maps.get(tex);
      if (/Pothos|Monstera|Leaves/.test(name)) mat.alphaTest = 0.33;
    }
    const mesh = new T.Mesh(geometry, mat);
    mesh.userData.fixture = ob.fixture;
    all.add(mesh);
    groups++;
  }
  return { all, head, groups };
}
