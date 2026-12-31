import { Bone, Group, Quaternion, Skeleton, Vector3 } from "three";

// An invisible *kinematic* frame, constructed only from the selected pack.
// Positions are in metres. Bind corrections rotate rest offsets into the
// solver's space; the visible bind transforms stay in the skin adapter.
export function neutral(pack) {
  if (!pack?.header?.joints) throw Error("Missing humanoid appearance");
  const { joints } = pack.header;
  const base = new Group(), B = Object.create(null);
  function chain(parent, ...names) {
    for (const name of names) {
      const j = joints[name];
      if (!j || j.p.length !== 3 || j.r.length !== 4 ||
          ![...j.p,...j.r].every(Number.isFinite) || Math.hypot(...j.r) < 1e-5)
        throw Error("Invalid humanoid joint: " + name);
      const bone = new Bone();
      bone.name = name;
      if (parent) {
        const ref = joints[parent];
        bone.position.fromArray(j.p).sub(new Vector3().fromArray(ref.p))
          .applyQuaternion(new Quaternion().fromArray(ref.r).normalize());
        const length = bone.position.length();
        if (length > 2 || (/^(Lower|Foot|Hand)/.test(name) && length < .008))
          throw Error("Invalid humanoid segment: " + name);
      }
      (parent ? B[parent] : base).add(bone);
      B[name] = bone;
      parent = name;
    }
  }
  chain(null, "Hips", "Spine", "Chest", "Neck", "Head");
  for (const side of ["L", "R"]) {
    chain("Chest", ...["Shoulder","UpperArm","LowerArm","Hand"].map(k => k + side));
    chain("Hips", ...["UpperLeg","LowerLeg","Foot"].map(k => k + side));
  }
  base.updateMatrixWorld(true);
  return { base, B, meshes: {}, motionOnly: true, skeleton: new Skeleton(Object.values(B)) };
}
