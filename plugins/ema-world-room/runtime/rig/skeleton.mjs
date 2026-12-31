import * as T from "three";
import { gripProfile, gripRotation, palmOffset } from "./grip.ts";
import { neutral } from "./neutral.mjs";
import { snow } from "./avatar.mjs";
import { Q, V, clamp, Y, slerp, pitch, rot } from "./math.mjs";

function createPair(stage, assets) {
  const actors = assets.length
    ? [snow(assets, true), snow(assets, false)]
    : [neutral(assets.player ?? assets.partner), neutral(assets.partner)];
  const rigs = actors.map((actor, j) => {
    const { B, base, meshes, hat, face } = actor;
    stage.add(base);
    if (!actor.motionOnly) base.scale.setScalar(0.78 / 1.5);
    B.Hips.position.set(0, 0, 0);
    stage.updateMatrixWorld(true);
    const rest = {},
      w = {};
    for (let [k, b] of Object.entries(B)) {
      rest[k] = b.quaternion.clone();
      w[k] = b.getWorldQuaternion(Q());
    }
    const pos = (k) => B[k].getWorldPosition(V()),
      wp = (k) => B[k].getWorldQuaternion(Q());
    const setQ = (k, delta) => {
      let b = B[k];
      b.quaternion.copy(b.parent.getWorldQuaternion(Q()).invert().multiply(delta).multiply(w[k]));
    };
    const point = (k, child, goal) => {
      let a = pos(k),
        src = pos(child).sub(a).normalize();
      let q = Q().setFromUnitVectors(src, goal.clone().sub(a).normalize()).multiply(wp(k));
      B[k].quaternion.copy(B[k].parent.getWorldQuaternion(Q()).invert().multiply(q));
    };
    const grips = actor.motionOnly ? [] : ["L","R"].map(side =>
      gripProfile(side, Object.values(meshes), key => B[key] && pos(key), Q()));
    const limbs = {};
    for (const side of ["L", "R"])
      for (let [one, two, end] of [
        ["UpperArm", "LowerArm", "Hand"],
        ["UpperLeg", "LowerLeg", "Foot"],
      ]) {
        let a = one + side,
          b = two + side,
          c = end + side;
        limbs[c] = { a, b, c, L: pos(a).distanceTo(pos(b)), R: pos(b).distanceTo(pos(c)) };
      }
    function ik(k, target, pole, reference, plane = -1) {
      const { a, b, c, L, R } = limbs[k];
      setQ(a, reference);
      setQ(b, reference);
      let start = pos(a),
        axis = target.clone().sub(start),
        d = clamp(axis.length(), Math.abs(L - R) + 0.006, L + R - 0.00018);
      axis.normalize();
      let alt = pole.clone().addScaledVector(axis, -pole.dot(axis)).normalize();
      const h = (d * d + L * L - R * R) / (2 * d);
      const radius = Math.sqrt(Math.max(0, L * L - h * h)),
        centre = start.clone().addScaledVector(axis, h);
      if (plane > 0 && radius > 0.0001 && centre.y + alt.y * radius < plane) {
        const up = Y.clone().addScaledVector(axis, -axis.y),
          mag = up.length();
        if (mag > 0.01) {
          up.normalize();
          const c = clamp((plane - centre.y) / (radius * mag), -1, 1),
            across = alt.clone().addScaledVector(up, -up.dot(alt));
          if (across.lengthSq() > 0.000001)
            alt = across
              .normalize()
              .multiplyScalar(Math.sqrt(1 - c * c))
              .addScaledVector(up, c);
        }
      }
      let joint = centre.addScaledVector(alt, radius);
      point(a, b, joint);
      point(b, c, start.clone().addScaledVector(axis, d));
      return pos(c);
    }
    function shape(k, x) {
      let i = face?.morphTargetDictionary?.[k];
      if (i !== undefined) face.morphTargetInfluences[i] = clamp(x);
    }
    const hatStart = hat?.position.clone(),
      hatQ = hat?.quaternion.clone();
    function draw(f, t) {
      const { hip, q, spine, head, arms, feet, motion = 0 } = f;
      let phase = t + j * 1.773;
      base.position.copy(hip);
      for (let [k, b] of Object.entries(B)) b.quaternion.copy(rest[k]);
      setQ("Hips", q);
      setQ("Spine", slerp(q, spine, 0.54));
      setQ("Chest", spine);
      setQ("Neck", slerp(spine, head, 0.33));
      setQ("Head", head);
      if (f.dress && B.Dress_Root) setQ("Dress_Root", f.dress);
      if (f.tail && B.Back_Ribbon_Root) setQ("Back_Ribbon_Root", f.tail);
      for (let i = 0; i < 2; i++) {
        let s = i ? -1 : 1,
          k = i ? "R" : "L",
          ft = feet[i],
          arm = arms[i];

        ik("Foot" + k, ft.p, ft.pole, ft.basis);
        setQ("Foot" + k, ft.r);
        const dir = arm.dir.clone().normalize(),
          goal = arm.p.clone().addScaledVector(dir, -palmOffset);
        ik("Hand" + k, goal, arm.pole, arm.basis);
        let x = dir.clone().multiplyScalar(s),
          z = x.clone().cross(arm.n).normalize(),
          y = z.clone().cross(x).normalize();
        const palm = Q().setFromRotationMatrix(new T.Matrix4().makeBasis(x, y, z));
        if (arm.grip) {
          // Distribute axial roll into the forearm without moving its endpoints.
          const lower = "LowerArm" + k;
          const axis = pos("Hand"+k).sub(pos(lower)).normalize();
          const forearm = wp(lower).multiply(w[lower].clone().invert());
          const delta = palm.clone().multiply(forearm.clone().invert());
          const roll = 2 * delta.w * (axis.x*delta.x + axis.y*delta.y + axis.z*delta.z);
          setQ(lower, Q().setFromAxisAngle(axis, roll * .82 * arm.grip).multiply(forearm));
        }
        setQ("Hand"+k, palm);
        if (arm.grip) for (const digit of ["Index","Thumb"]) {
          const name = digit+"Proximal"+k;
          if (B[name]) setQ(name,palm.clone().multiply(gripRotation(arm,k,digit)));
        }
        for (let digit of ["Index", "Middle", "Ring", "Little"])
          for (let seg of ["Proximal", "Intermediate", "Distal"]) {
            let name = digit + seg + k;
            if (B[name])
              B[name].quaternion.multiply(
                pitch((seg === "Distal" ? 0.22 : 0.42) * (arm.curl ?? 0.67) * (1 - (arm.grip ?? 0))),
              );
          }
      }
      for (let [name, s] of [
        ["Rabbit_EarL", 1],
        ["Rabbit_EarR", -1],
        ["Hair_Ahoge_A", 1],
        ["Hair_Root", -1],
        ["Back_Ribbon_Root", 1],
      ]) {
        if (B[name])
          B[name].quaternion.multiply(
            rot(
              0.016 * Math.sin(phase * 2.3 + s) + motion * 0.047,
              0.023 * Math.sin(phase * 1.72),
              s * 0.024 * Math.sin(phase * 2.5) + 0.018 * motion,
            ),
          );
      }
      const blink = Math.pow(Math.max(0, Math.sin(phase * 1.78 + 0.21 * Math.sin(phase * 2))), 164),
        closed = Math.max(f.sleep || 0, blink);
      shape("Eye_Blink", closed);
      shape("Eye_Smile1", (f.smile || 0) * (0.97 - closed));
      shape("Eyelid_Lower_Up", 0.1 + 0.07 * (f.smile || 0));
      shape("Eye_Brow_Parallel", 0.33);
      shape("Eye_Look_Left", f.eye || 0);
      shape("Eye_Look_Right", -(f.eye || 0));
      shape("Eye_Look_Down", f.low || 0);
      shape(
        "Mouth_a_1",
        0.025 + 0.08 * (f.smile || 0) + (f.voice || 0) * (0.16 + 0.108 * Math.sin(t * 20)),
      );
      shape("Mouth_i_1", (f.voice || 0) * (0.11 + 0.09 * Math.sin(t * 12.4)));
      if (meshes.Shoes) meshes.Shoes.visible = false;
      if (hat) {
        hat.position.copy(hatStart);
        hat.quaternion.copy(hatQ);
        hat.visible = true;
        meshes.Hair_Ahoge.visible = false;
      }
      base.updateMatrixWorld(true);
    }
    return { draw, pos, grips };
  });
  return { actors, rigs };
}

export { createPair };
