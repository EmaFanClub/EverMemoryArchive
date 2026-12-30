import { CapsuleGeometry, CircleGeometry, ConeGeometry, SphereGeometry, TorusGeometry,
  type BufferGeometry, type Vector3Tuple } from "three";
import type { PartnerPack } from "../../../scripts/expression/room/rig/partner.ts";
import { binary } from "./starter-bin.ts";

/** Star, a little stargazing cat. The suit and paws follow the ordinary Room skeleton. */
export function starterAvatar(): Uint8Array<ArrayBuffer> {
  const joints: PartnerPack["header"]["joints"] = {};
  const bones: string[] = [];
  const position: number[] = [], normal: number[] = [], color: number[] = [];
  const joint: number[] = [], weights: number[] = [], tri: number[] = [], blink: number[] = [];
  const oval = new SphereGeometry(1, 12, 8), head = new SphereGeometry(1, 28, 20);
  const ear = new ConeGeometry(1, 2, 7), limb = new CapsuleGeometry(1, 2, 3, 12).scale(1, .5, 1);
  const eye = new SphereGeometry(1, 10, 6);
  const star = new CircleGeometry(1, 8), points = star.attributes.position;
  for (let i = 2; i <= 8; i += 2) points.setXY(i, points.getX(i) * .36, points.getY(i) * .36);
  const cream = 0xffefd5, white = 0xfffbef, orange = 0xef9444, gold = 0xffcc66;
  const blue = 0x466399, navy = 0x25385f, ink = 0x282039, pink = 0xff9381;

  // Joint anchors and local offsets in millimetres; the pack stores metres.
  function bone(name: string, parent: string | null, x: number, y: number) {
    const index = bones.push(name) - 1;
    joints[name] = { parent, p: [x / 1000, y / 1000, 0], r: [0, 0, 0, 1] };
    return (paint: number, at: Vector3Tuple, radius: Vector3Tuple, tilt = 0, shape: BufferGeometry = oval) => {
      const geo = shape.clone().scale(...radius).rotateZ(tilt).translate(...at);
      const offset = position.length / 3;
      for (const v of geo.index!.array) tri.push(offset + v);
      const { position: p, normal: n } = geo.attributes;
      for (let i = 0; i < p.count; i++) {
        position.push((x + p.getX(i)) / 1000, (y + p.getY(i)) / 1000, p.getZ(i) / 1000);
        normal.push(n.getX(i) * 32767, n.getY(i) * 32767, n.getZ(i) * 32767);
        const shade = .91 + .09 * n.getY(i);
        color.push((paint >> 16) * shade, ((paint >> 8) & 255) * shade, (paint & 255) * (.5 + .5 * shade));
        joint.push(index, 0, 0, 0);
        weights.push(65535, 0, 0, 0);
        blink.push(0, shape === eye ? (61 - p.getY(i)) * .00092 : 0, 0);
      }
    };
  }
  const hip = bone("Hips", null, 0, 491);
  const coat = bone("Spine", "Hips", 0, 558);
  const chest = bone("Chest", "Spine", 0, 639);
  bone("Neck", "Chest", 0, 716);
  const cat = bone("Head", "Neck", 0, 769);
  hip(navy, [0, -5, 0], [99, 71, 73]);
  hip(orange, [70, 28, -67], [70, 89, 70], Math.PI, new TorusGeometry(1, .36, 10, 24, 3.88));
  hip(cream, [116, 98, -67], [25, 36, 24], .75);
  coat(blue, [0, 1, 0], [108, 109, 81]);
  chest(blue, [0, 2, 0], [100, 79, 73]);
  chest(orange, [0, 53, 0], [118, 32, 93]);
  chest(navy, [0, 25, 86], [28, 28, 12]);
  chest(gold, [0, 25, 99], [21, 24, 1], 0, star);
  for (const y of [-5, 35]) coat(gold, [0, y, 79], [7, 7, 6]);
  chest(orange, [-38, -1, -81], [25, 66, 10], -.34);
  chest(gold, [12, 4, -84], [20, 58, 10], .16);
  cat(cream, [0, 62, 0], [156, 132, 126], 0, head);
  cat(ink, [0, 36, 142], [10, 7, 6]);
  cat(orange, [-84, 130, 88], [1, 1, 1], 0, star.clone().scale(27, 30, 1).rotateY(-.49).rotateX(-.64));
  for (const s of [1, -1]) {
    const side = s === 1 ? "L" : "R";
    cat(orange, [99 * s, 173, -8], [63, 82, 50], -.34 * s, ear);
    cat(pink, [99 * s, 172, 11], [42, 51, 34], -.34 * s, ear);
    cat(ink, [55 * s, 61, 116], [17, 24, 11], 0, eye);
    cat(white, [55 * s - 4, 69, 126], [6, 6, 3], 0, eye);
    cat(pink, [92 * s, 34, 98], [19, 9, 9]);
    cat(white, [17 * s, 26, 123], [29, 21, 18]);
    cat(ink, [7 * s, 27, 141], [9, 2, 2], .34 * s);
    bone("Shoulder" + side, "Chest", 53 * s, 684);
    const arm = bone("UpperArm" + side, "Shoulder" + side, 89 * s, 684);
    const sleeve = bone("LowerArm" + side, "UpperArm" + side, 204 * s, 684);
    arm(blue, [56 * s, 0, 0], [45, 91, 45], Math.PI / 2, limb);
    sleeve(blue, [46 * s, 0, 0], [42, 78, 42], Math.PI / 2, limb);
    sleeve(gold, [104 * s, 0, 0], [17, 43, 43]);
    const paw = bone("Hand" + side, "LowerArm" + side, 315 * s, 684);
    paw(cream, [28 * s, 0, 0], [44, 35, 35]);
    const thigh = bone("UpperLeg" + side, "Hips", 38 * s, 464);
    const shin = bone("LowerLeg" + side, "UpperLeg" + side, 38 * s, 263);
    thigh(navy, [0, -94, 0], [42, 135, 48], 0, limb);
    shin(cream, [0, -99, 0], [35, 136, 37], 0, limb);
    shin(orange, [0, -178, 0], [42, 31, 46]);
    const foot = bone("Foot" + side, "LowerLeg" + side, 38 * s, 53);
    foot(orange, [0, -13, 19], [45, 42, 75]);
    foot(navy, [0, -43, 19], [45, 14, 76]);
  }
  const chunks: [number, Uint8Array][] = [];
  let size = 0;
  function block(data: Float32Array | Int16Array | Uint8Array | Uint16Array | Uint32Array): [number, number] {
    const start = size;
    chunks.push([start, new Uint8Array(data.buffer)]);
    size += Math.ceil(data.byteLength / 4) * 4;
    return [start, data.length];
  }
  const mesh = {
    name: "Star", position: block(new Float32Array(position)), normal: block(new Int16Array(normal)),
    color: block(new Uint8Array(color)), joint: block(new Uint8Array(joint)),
    weights: block(new Uint16Array(weights)), tri: block(new Uint32Array(tri)),
    shapes: { blink: block(new Float32Array(blink)) },
  };
  const body = new Uint8Array(size);
  for (const [at, chunk] of chunks) body.set(chunk, at);
  return binary({ format: "ema.partner.v1", actor: "star", bones, joints, meshes: [mesh] }, body);
}
