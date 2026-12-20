import * as T from "three";
import { V, ease, clamp, half, curve, mix, PI, lapLevel, pulse, Q, blend } from "./math.mjs";

export function createWardrobe({ actors, seatedKneeHalf, restingLegs }) {
  // Snow's live wardrobe. Each avatar gets its own morph weights; the imported
  // mesh, textures, the offline timeline and the other actor remain immutable.
  // The flat part of the seated fabric and the resting palms share a height.

  function fitSnow(actor, owner) {
    if (actor.motionOnly) return Object.assign(() => {}, { afterDraw() {} });
    const { meshes } = actor;
    const body = meshes.Body_base,
      skirt = meshes.Dress;
    const at = (m, i) => m.getVertexPosition(i, V()).applyMatrix4(m.matrixWorld);
    const shell = (src) => {
      const g = new T.BufferGeometry();
      for (const [key, attr] of Object.entries(src.attributes)) g.setAttribute(key, attr);
      g.setIndex(src.index);
      return g;
    };
    // Keep the original opaque garment, all three draw ranges and their
    // coverage. The two leg ranges sample the same Snow UVs and light response.
    // A material split (not a second coplanar shell) follows the same skin weights.
    const g = shell(body.geometry),
      high = [],
      knit = [], shins = [],
      ix = g.index.array;
    const lower = Array.from(
      { length: g.attributes.position.count },
      (_, i) => at(body, i).y < 0.063,
    );
    const shinBone = body.skeleton.bones.map(b => /^(LowerLeg|Foot|Toes)[LR]$/.test(b.name));
    const shin = new Uint8Array(g.attributes.position.count);
    const weights = g.attributes.skinWeight.array, bones = g.attributes.skinIndex.array;
    for (let i=0; i<shin.length; i++){
      let w=0;
      for(let j=i*4;j<i*4+4;j++) if(shinBone[bones[j]]) w+=weights[j];
      shin[i]=Number(w>.5);
    }
    for (let n = 0; n < ix.length; n += 3) {
      const a = ix[n],
        b = ix[n + 1],
        c = ix[n + 2];
      if (shin[a] && shin[b] && shin[c]) shins.push(a,b,c);
      else (lower[a] || lower[b] || lower[c] ? knit : high).push(a, b, c);
    }
    // Do not substitute a constant blue lamp for Body.png above the knee.
    // Clone the material, not the atlas. Three does not copy shader hooks.
    const opaque = (name) => {
      const mat = body.material.clone();
      mat.name = name;
      mat.onBeforeCompile = body.material.onBeforeCompile;
      mat.side = T.DoubleSide;
      mat.alphaTest = 0;
      mat.transparent = false;
      mat.opacity = 1;
      mat.depthWrite = true;
      return mat;
    };
    const tights = opaque("Snow.opaqueTights");
    const legTone = opaque("Snow.opaqueShins");
    g.setIndex(high.concat(knit,shins));
    g.addGroup(0, high.length, 0);
    g.addGroup(high.length, knit.length, 1);
    if(shins.length) g.addGroup(high.length+knit.length,shins.length,2);
    body.geometry = g;
    body.material = [body.material, tights,legTone];
    meshes.Drawers.visible = false;
    meshes.Underwear_Pants.visible = false;

    // Pose-space corrective in bind space. The top edge stays sewn to the bodice.
    // The central gores pass over the thighs, then drop IN FRONT of both knees.
    // Lateral gores rest on the seat. A second, shorter projection fits kneeling.
    const fabric = shell(skirt.geometry),
      { position, skinIndex, skinWeight } = fabric.attributes;
    const lap = new Float32Array(position.count * 3),
      kneel = new Float32Array(lap.length),
      bed = new Float32Array(lap.length);
    // MeshBasicMaterial has no cast shadows. Precompute a soft contact tint
    // for the compressed fabric and the lower hand; fade only as the hands land.
    function tint(geometry, base) {
      const color = new T.BufferAttribute(
        new Float32Array(geometry.attributes.position.count * 3).fill(1),
        3,
      );
      geometry.setAttribute("color", color);
      const mat = base.clone();
      if(base.name==="Body")mat.onBeforeCompile=base.onBeforeCompile;
      mat.vertexColors = true;
      const entries = [];
      let prev = 0;
      function weight(k) {
        if (k === prev) return;
        for (const [i, p] of entries)
          color.setXYZ(i, 1 - p * k, 1 - p * k * 0.92, 1 - p * k * 0.78);
        color.needsUpdate = true;
        prev = k;
      }
      return {
        mat,
        weight,
        add(i, p) {
          if (p > 0.001) entries.push([i, p]);
        },
      };
    }
    const fabricTint = tint(fabric, skirt.material),
      palmTint = tint(g, body.material[0]);
    skirt.material = fabricTint.mat;
    body.material[0] = palmTint.mat;
    for (let i = 0; i < g.attributes.position.count; i++) {
      const p = at(body, i),
        d = (owner ? -1 : 1) * p.x;
      if (d > 0.272) palmTint.add(i, 0.36 * ease(0.272, 0.302, d) * ease(0.35, 0.326, d));
    }
    const scale = skirt.getWorldScale(V()).x;
    for (let i = 0; i < position.count; i++) {
      let panel = 0;
      for (let n = 0; n < 4; n++) {
        if (/^Dress_[A-G]_/.test(skirt.skeleton.bones[skinIndex.array[4 * i + n]].name))
          panel += skinWeight.array[4 * i + n];
      }
      if (panel < 0.001) continue;
      const p = at(skirt, i);
      const top = ease(0.016, 0.093, 0.12 - p.y) * ease(0.06, 0.86, panel);
      if (top < 0.00001) continue;
      const axis = Math.atan2(p.x, p.z - 0.013 + 0.033 * ease(0.11, -0.09, p.y));
      const x = Math.sin(axis),
        z = Math.cos(axis),
        face = ease(0.06, 0.77, z);
      const u = clamp((0.11 - p.y) / (0.202 + 0.028 * z), 0, 1.05);
      // Preserve folds, scallops and the inner/outer displacement of the trim.
      const flute = 0.004 * Math.cos(12 * axis + 0.32) * u * u;
      const frill =
        clamp(Math.hypot(p.x, p.z) - (0.049 + 0.116 * u - 0.021 * z * u), -0.012, 0.012) * 0.68 +
        flute;
      const round = Math.sin(half * clamp(z * 1.17));
      const edge = curve(
        [
          [0, 0.107, 0.05],
          [0.26, 0.083, 0.116],
          [0.47, 0.064, 0.198],
          [0.58, 0.041, 0.243],
          [0.69, -0.012, 0.263],
          [0.83, -0.083, 0.264],
          [1.05, -0.159, 0.254],
        ],
        u,
      );
      const sideZ = mix(0.014, 0.066, ease(0.1, 0.88, u)),
        circle = z * (0.053 + 0.083 * u);
      const width = 0.052 + 0.111 * u + 0.02 * Math.sin(u * PI) + frill;
      // A steep fall at the waist, a shallow shelf over the thighs, then
      // a second bend over the knees. Do not inflate the lap into a hemisphere.
      const [height, depth] = curve(
        [
          [0, 0.102, 0.05],
          [0.14, 0.048, 0.066],
          [0.26, lapLevel + 0.002, 0.098],
          [0.38, lapLevel, 0.14],
          [0.48, lapLevel - 0.004, 0.177],
          [0.56, 0.007, 0.206],
          [0.67, -0.024, 0.227],
          [0.82, -0.081, 0.23],
          [1.05, -0.159, 0.229],
        ],
        u,
      );
      const hem = ease(0.43, 0.86, u);
      const sideY = mix(0.083, -0.049, ease(0.01, 0.68, u));
      const pleat = Math.cos(12 * axis + 0.32);
      const back = ease(0.68, -0.12, z);
      const lapWidth =
        0.051 +
        0.014 * back * pulse(0.09, 0.36, 0.46, 0.79, u) +
        (0.022 + seatedKneeHalf) * ease(0.06, 0.61, u) -
        0.005 * hem +
        0.56 * frill;
      const y = mix(sideY, height, ease(0.1, 0.71, z)) - 0.003 * Math.sin(9 * axis) * u * u;
      const fill =
        mix(sideZ + circle - 0.024 * back * ease(0.06, 0.34, u), depth, round) +
        frill * z * 0.62 +
        0.0025 * pleat * hem;
      const seated = V(x * lapWidth, y, fill);
      const under = Math.exp(-((seated.x / 0.061) ** 2 + ((seated.z - 0.14) / 0.04) ** 2));
      fabricTint.add(i, 0.58 * under * ease(-0.004, 0.019, y));
      const tucked = V(
        x * (width + 0.012 * u),
        mix(Math.max(-0.163, p.y - 0.042 * u), 0.106 - 0.295 * u, face),
        mix(circle, edge[1] * 0.71, round) + frill * z,
      );
      const seatedWeight = ease(0.016, 0.064, 0.12 - p.y) * ease(0.06, 0.86, panel);
      // The mattress continues *under* both shins. A chair's vertical
      // hem would cut through the straight legs, then into the mattress.
      // Lay the front gores over the knee line and spread the sides instead.
      const [rise,forward]=curve([
        [0,.108,.052],[.19,.080,.091],[.4,.085,.154],[.56,.091,.198],
        [.72,.079,.239],[.89,.063,.272],[1.05,.049,.299]
      ],u);
      const apron=ease(.01,.61,z);
      const skirtWidth=.054+.105*ease(.08,.91,u)+.49*frill;
      const hemY=mix(.089,-.041,ease(.024,.77,u));
      V(x*skirtWidth,
        mix(hemY,rise,apron)+.003*pleat*u,
        mix(.015+z*(.054+.078*u),forward,round)+.48*frill*z)
        .sub(p).multiplyScalar(seatedWeight/scale).toArray(bed,i*3);
      seated
        .sub(p)
        .multiplyScalar(seatedWeight / scale)
        .toArray(lap, i * 3);
      tucked
        .sub(p)
        .multiplyScalar(top / scale)
        .toArray(kneel, i * 3);
    }
    fabric.morphTargetsRelative = true;
    fabric.morphAttributes.position = [lap, kneel, bed].map((a, i) =>
      Object.assign(new T.BufferAttribute(a, 3), { name: ["SnowLap","SnowKneel","SnowBed"][i] }),
    );
    skirt.geometry = fabric;
    skirt.updateMorphTargets();
    // The flared cuffs are pulled back along the forearms when both hands rest.
    // Retain the source mesh; the weights belong to this Snow instance.
    function corrective(mesh, name, project) {
      const g = shell(mesh.geometry),
        count = g.attributes.position.count;
      const d = new Float32Array(3 * count),
        scale = mesh.getWorldScale(V()).x;
      for (let i = 0; i < count; i++) {
        const p = at(mesh, i);
        const target = project(
          p.clone(),
          mesh.skeleton.bones[g.attributes.skinIndex.array[i * 4]].name,
        );
        if (target)
          target
            .sub(p)
            .multiplyScalar(1 / scale)
            .toArray(d, i * 3);
      }
      g.morphTargetsRelative = true;
      g.morphAttributes.position = [Object.assign(new T.BufferAttribute(d, 3), { name })];
      mesh.geometry = g;
      mesh.updateMorphTargets();
      return (k) => {
        mesh.morphTargetInfluences[0] = k;
      };
    }
    const cuffs = corrective(meshes.Sleeve, "SnowSleeveRest", (p) => {
      const u = ease(0.157, 0.283, Math.abs(p.x));
      if (!u) return;
      const dy = p.y - 0.191,
        dz = p.z + 0.004;
      p.x -= Math.sign(p.x) * u * 0.027;
      p.y -= dy * 0.39 * u;
      p.z -= dz * 0.39 * u;
      return p;
    });
    // The two hanging ribbon tips follow the lap down to the cushion rather
    // than continuing through it. Bend around the sides; preserve each charm.
    const tails = corrective(meshes["ShoulderFrill＆Ribbon"], "SnowRibbonRest", (p, n) => {
      if (!/^Front_Ribbon_C[LR]/.test(n) || p.y >= 0.093) return;
      const k = ease(0.094, -0.023, p.y),
        bend = ease(0.057, -0.036, p.y);
      const z = p.z - 0.125;
      return V(
        p.x + Math.sign(p.x) * k * (0.01 + 0.014 * pulse(0.08, 0.03, -0.012, -0.081, p.y)),
        mix(p.y, -0.019 - z, bend),
        mix(p.z + 0.005 * k, 0.122 + p.y, bend),
      );
    });
    // Pin only the ribbon tails relative to the hips. The bow and upper
    // ribbons still follow the chest while she turns to listen.
    const hips = actor.B.Hips;
    const anchors = ["L", "R"].map((side) => {
      const b = actor.B["Front_Ribbon_C" + side + "004"];
      const offset = hips.matrixWorld.clone().invert().multiply(b.matrixWorld);
      return { b, offset, p: b.position.clone(), mat: new T.Matrix4(), t: V(), q: Q(), s: V() };
    });
    let support = 0;
    const apply = (pose, seat, kneeling, rest, contact, bedWeight) => {
      for (const a of anchors) a.b.position.copy(a.p);
      support = seat;
      const k = clamp(seat + kneeling);
      // Never rotate the whole skirt upward with the thighs.
      if (k > 0) pose.dress = pose.q.clone();
      // The lap fan is a sitting correction; release it as the sleeper
      // rolls to one side. Other poses and the source mesh stay unchanged.
      const cover=seat*(1-.57*(pose.sideRest||0));
      skirt.morphTargetInfluences[0] = cover*(1-bedWeight);
      skirt.morphTargetInfluences[2] = cover*bedWeight;
      skirt.morphTargetInfluences[1] = kneeling;
      const listen = pose.lapRest || 0;
      cuffs(Math.max(rest, ease(0.05, 0.48, listen), pose.patCuff || 0));
      tails(seat);
      const pressed = Math.max(contact, ease(0.78, 0.98, listen));
      fabricTint.weight(pressed);
      palmTint.weight(pressed);
    };
    apply.afterDraw = () => {
      if (!support) return;
      for (const a of anchors) {
        const b = a.b;
        a.mat.copy(b.parent.matrixWorld).invert().multiply(hips.matrixWorld).multiply(a.offset);
        a.mat.decompose(a.t, a.q, a.s);
        b.position.lerp(a.t, support);
        b.quaternion.slerp(a.q, support);
        b.updateMatrixWorld(true);
      }
    };
    return apply;
  }
  let wardrobe;
  function dressLive(me, self, s) {
    const dt = s.now - s.since;
    if (!wardrobe) wardrobe = actors.map(fitSnow);
    const oldChair = ["game", "notice", "wait"].includes(s.mode)
      ? 1
      : ["rise", "sit"].includes(s.mode)
        ? 1 - ease(2.35, 3.38, s.mode === "rise" ? dt : 3.72 - dt)
        : 0;
    for (let j = 0; j < 2; j++) {
      const down = s.places?.roles[j].down || 0;
      const read = s.reading?.down[j] || 0;
      if (j && oldChair) {
        // Solve from the seated hip: moving the root after IK pinches the knees.
        self.hip.y -= 0.012 * oldChair;
        self.feet = blend(self.feet, restingLegs(self.hip, self.q, 1, true, s.now), oldChair);
      }
      const sofa = s.places?.roles[j].site === "sofa" ? down : 0;
      wardrobe[j](
        j ? self : me,
        Math.max(j ? oldChair : 0, ease(0.247, 0.558, down)),
        ease(0.1, 0.84, read),
        ease(0.41, 0.72, sofa),
        ease(0.746, 0.87, sofa),
        s.places?.roles[j].site==="bed"&&!s.night?.slots?.[j]?1:0,
      );
    }
  }

  function finishWardrobe() {
    for (const piece of wardrobe) piece.afterDraw();
  }
  return { dressLive, finishWardrobe };
}
