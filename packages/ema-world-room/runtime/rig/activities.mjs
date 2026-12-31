import * as T from "three";
import { createQuilt } from "./quilt.mjs";
import {
  ease,
  mix,
  smooth,
  pulse,
  yaw,
  half,
  arm,
  around,
  V,
  blend,
  pitch,
  rot,
  slerp,
  pair,
  Y,
  PI,
  leg,
  clamp,
  bank,
  norm,
} from "./math.mjs";

import { nightStage, arrivalPose } from "./night.mjs";
import { berths } from "../scene/bed-layout.mjs";
import {visitorHandPose,visitorHandRig,prepareHandset,residentHandPose,showResidentHandset} from "./hand-items.mjs";
import { remoteRig } from "./remote.mjs";
export function createActivities({ stage, rigs, actors, lapHand, getController, washPair }) {
  prepareHandset(stage);
  // Authored beats (seconds, metres in the seated/standing actor frame, radians).
  // The base gait, sockets, two-bone reach and turn-of-page solver still own contacts.
  const keysAt = (keys, t) => {
    let i = 1;
    while (i < keys.length - 1 && keys[i][0] < t) i++;
    const a = keys[i - 1],
      b = keys[i],
      u = ease(a[0], b[0], t);
    return a.slice(1).map((v, n) => mix(v, b[n + 1], u));
  };
  const pageKeys = [
    [0, 0, 0, 0],
    [1.36, 0.014, 0.026, 0],
    [2.31, 0.027, 0.047, 0.14],
    [3.12, 0.04, 0.06, 0.91],
    [3.87, 0.032, -0.045, 1],
    [4.43, 0.024, 0.04, 0.74],
    [5.38, 0.003, 0, 0],
    [8, 0, 0, 0],
  ];
  const tvKeys = [
    [0, 0.041, 0.107, 0.03, 0],
    [0.48, 0.092, 0.098, 0.04, 0],
    [1.14, 0.211, 0.174, 0.094, 0.02],
    [1.45, 0.206, 0.185, 0.109, 0.87],
    [1.56, 0.213, 0.183, 0.122, 0],
    [1.87, 0.201, 0.187, 0.092, 0.63],
    [2.04, 0.212, 0.182, 0.084, 0],
    [2.76, 0.121, 0.143, 0.018, 0],
    [3.78, 0.058, 0.123, -0.048, 0],
    [6, 0.058, 0.123, -0.018, 0],
    [8.4, 0.053, 0.127, 0.015, 0],
    [11, 0.041, 0.107, 0.03, 0],
  ];
  const padKeys = [
    [0, 0, 0, 0],
    [0.47, -0.15, 0.07, 0.017],
    [0.92, 0.07, 0.11, 0.026],
    [1.46, 0.2, 0.03, 0.003],
    [1.97, 0.08, 0.12, 0.022],
    [2.15, 0.12, 0.177, 0.034],
    [2.49, 0.04, 0.117, 0.021],
    [3.11, 0, 0.04, 0],
    [4.04, -0.2, 0.082, 0.023],
    [4.54, 0.16, 0.109, 0.019],
    [5.26, 0.08, -0.048, 0.055],
    [5.91, 0, 0, 0],
    [6.4, 0, 0, 0],
  ];
  const cursorKeys = [
    [0, 0, 0, 0, 0],
    [0.57, 0.024, 0.013, 0.01, 0],
    [1.14, -0.018, -0.012, 0.044, 0],
    [1.41, -0.016, -0.014, 0.036, 1],
    [1.53, -0.016, -0.012, 0.032, 0],
    [2.48, 0.016, 0.012, 0.064, 0],
    [2.78, 0.012, -0.014, 0.12, 0.7],
    [3.09, 0.018, 0.006, 0.151, 0],
    [3.47, 0.012, -0.016, 0.19, 0.7],
    [4.37, -0.021, 0.012, 0.216, 0],
    [5.69, 0.013, 0.001, 0.069, 0],
    [7, 0, 0, 0, 0],
  ];
  const washKeys = [
    [0, 0.121, 0.035, 0.061, 0.013],
    [0.78, 0.1, 0.157, 0.163, 0.089],
    [1.55, 0.077, 0.189, 0.212, 0.165],
    [2.5, 0.084, 0.125, 0.164, 0.116],
    [3.7, 0.054, 0.118, 0.15, 0.078],
    [4.16, 0.022, 0.151, 0.162, 0.12],
    [7.65, 0.024, 0.148, 0.165, 0.161],
    [8.39, 0.117, 0.223, 0.139, 0.136],
    [9.15, 0.122, 0.356, 0.063, 0.228],
    [9.8, 0.098, 0.397, 0.026, 0.318],
    [14.13, 0.101, 0.387, 0.038, 0.307],
    [15.03, 0.132, 0.363, 0.02, 0.29],
    [16.19, 0.142, 0.168, 0.113, -0.091],
    [17.62, 0.126, 0.085, 0.095, -0.076],
    [18.8, 0.074, 0.188, 0.116, 0.057],
    [19.77, 0.088, 0.34, 0.124, 0.237],
    [20.28, 0.095, 0.396, 0.054, 0.22],
    [21.52, 0.127, 0.353, 0.036, 0.166],
    [22.15, 0.114, 0.367, 0.061, 0.142],
    [23.32, 0.077, 0.177, 0.15, 0.11],
    [24, 0.084, 0.114, 0.13, 0.026],
  ];
  const restKeys = [
    [0, 0.491, 0, 0, 0],
    [0.17, 0.409, 0.3, 0.16, 0.01],
    [0.36, 0.243, 0.18, 0.45, 0.026],
    [0.52, 0.141, -0.014, 0.72, 0.054],
    [0.66, 0.139, -0.33, 1.04, 0.103],
    [0.82, 0.125, -0.994, 1.28, 0.072],
    [1, 0.105, -1.48, 1.33, 0],
  ];
  function dayPose(f, s, j) {
    if(!j&&s.itemTrip?.hand)return visitorHandPose(f,s);
    let a = s.night ? s.night.slots[j] : arrivalPose(s.daily, j);
    if(j===1&&!a&&s.residentDevice){
      if(s.residentDevice.via==="phone")return residentHandPose(f,s.residentDevice);
      // Reuse only keyboard/mouse IK. No shared browser or local cast.
      a={id:"web",k:s.residentDevice.k,time:s.residentDevice.time,press:-1};
    }
    if (j === 1 && a?.solo) return f;
    if (!a && s.reading?.phase === "read") a = { id: "read", time: s.reading.elapsed, k: 1 };
    if (!a && !s.house?.dwelling && s.places?.roles.every((r) => r.seat === "desk" && r.phase === "idle"))
      a = { id: "game", time: s.atlas.elapsed, k: 1, press: -1 };
    if (!a || a.groom || a.k <= 0 || s.hug || s.nearPair) return f;
    if (s.activities?.shared?.day && s.activities.shared.away === j) return f;
    const id = a.id,
      w = j ? s.a : s.p,
      h = f.hip,
      b = f.q;
    const t = a.time,
      side = j ? 1 : -1,
      k = smooth(a.k);
    const beat = a.press >= 0 ? pulse(0, 0.29, 0.87, 1.73, t - a.press - (j ? 0.44 : 0)) : 0;
    const touch = Math.max(s.touches?.pat?.weight || 0, s.touches?.kiss?.weight || 0);
    const weight = k * (1 - 0.91 * touch);
    if (id === "read" && s.reading) {
      const r = s.reading,
        inner = r.first === j ? -1 : 1;
      // Leave the pinching wrist on the leaf. The free hand lifts at a line
      // break, pauses under the chin and settles before the next turn.
      const [lean, nod, think] = keysAt(pageKeys, (t + 8 - (j ? 1.73 : 0)) % 8);
      const u =
        weight * r.open * (1 - pulse(0, 0.15, 1.06, 1.45, r.phase === "turn" ? r.time : -1));
      const i = inner > 0 ? 1 : 0,
        sign = i ? -1 : 1;
      const q = yaw(-half + inner * 0.205);
      const palm = arm(
        q,
        sign,
        around(h, q, 0.057 * sign, 0.244, 0.176),
        -0.54 * sign,
        0.9,
        0.4,
        V(sign * 0.76, -0.95, -0.3),
        V(sign, 0.26, -0.025),
        0.82,
      );
      f.arms[i] = blend(f.arms[i], palm, think * u);
      f.spine.multiply(pitch(lean * u));
      f.head.multiply(rot(nod * u, inner * think * 0.108 * u, 0.041 * think * u));
      f.smile += 0.113 * think * u;
    }
    if (id === "tv") {
      const tick = a.press >= 0 && t - a.press < 3.91 ? t - a.press : t % 11;
      const [y, z, lean, click] = keysAt(tvKeys, tick);
      const glance = pulse(4.36, 4.96, 5.79, 6.48, (t + 11 - (j ? 0.0 : 0.62)) % 11);
      const face = yaw(-half);
      f.head = slerp(
        f.head,
        face
          .clone()
          .multiply(
            rot(
              -0.164 + 0.087 * glance + 0.044 * click,
              side * (0.14 + 0.67 * glance),
              side * (0.021 + 0.089 * glance),
            ),
          ),
        weight,
      );
      f.spine.multiply(rot((j ? 0.46 : 1) * lean * weight, -side * 0.096 * glance * weight, 0));
      if (!j && a.remote) {
        const aim = around(h, face, -0.073, y - 0.006 * click, z);
        // Reach toward the real table before lifting; draw the same arc in
        // reverse when returning the remote. IK still owns elbow extension.
        const reach = smooth(a.remote.reach ?? 1);
        const extend = (1 - smooth(a.remote.amount)) * reach;
        aim.lerp(V(1.625,.404,-1.97), extend);
        f.spine.multiply(pitch(.36 * extend * weight));
        f.head.multiply(pitch(.19 * extend * weight));
        const hand = arm(
          face,
          -1,
          aim,
          0.25,
          0.05 + 0.12 * click,
          1,
          V(-0.86, -0.58, -0.62),
          V(-1, 0.38, 0.03),
          0.69 + 0.27 * click,
        );
        f.arms[1] = blend(f.arms[1], hand, weight * reach);
      } else if (j) {
        const u = pulse(4.55, 5.13, 5.7, 6.5, t % 11);
        const q = arm(
          face,
          1,
          around(h, face, 0.056, 0.266, 0.132),
          -0.36,
          0.65,
          0.3,
          V(0.84, -0.66, -0.47),
          V(1, 0.3, 0.1),
          0.62,
        );
        f.arms[0] = blend(f.arms[0], q, u * weight);
      }
      f.smile = 0.156 + 0.29 * glance;
    }
    if (id === "game") {
      const [steer, lean, hop] = keysAt(padKeys, (t + 6.4 - (j ? 0.41 : 0)) % 6.4);
      const win = beat || pulse(4.68, 5.19, 5.45, 6.1, (t + 6.4 - (j ? 0.4 : 0)) % 6.4);
      f.spine.multiply(rot(lean * weight, steer * 0.41 * weight, -steer * 0.37 * weight));
      f.head.multiply(
        rot(
          (lean * 0.62 - win * 0.104) * weight,
          0.35 * steer * weight,
          -0.12 * win * side * weight,
        ),
      );
      f.smile += 0.44 * win * weight;
      if (!j) {
        const pad = b.clone().multiply(rot(-0.13 * win + lean * 0.46, steer, -steer * 0.65));
        const ctr = around(h, b, 0.09 * steer, 0.119 + hop + 0.056 * beat, 0.181 - 0.018 * beat);
        f.arms = pair((sign, i) => {
          const thumb = pulse(0.02, 0.103, 0.144, 0.25, (t + 0.17 * i) % 0.41);
          const q = arm(
            pad,
            sign,
            around(ctr, pad, sign * 0.055, 0.003 * thumb, 0),
            -0.47 * sign,
            0.26,
            0.78,
            V(sign * 0.7, -0.8, -0.59),
            V(sign, 0.35, 0.1),
            0.78 + 0.19 * thumb,
          );
          return blend(f.arms[i], q, weight);
        });
      } else {
        f.arms[0].p.x += steer * 0.101 * weight;
        f.arms[0].p.y += hop * 0.24 * weight;
        const fist = arm(
          b,
          -1,
          around(h, b, -0.121, 0.286, 0.126),
          0.23,
          0.72,
          0.34,
          V(-1, -0.6, -0.26),
          V(-1, 0.4, 0),
          0.98,
        );
        f.arms[1] = blend(f.arms[1], fist, weight * win);
      }
    }
    if (id === "web") {
      const [mx, mz, look, click] = keysAt(cursorKeys, (t + (j ? 0 : 5.83)) % 7);
      const show = beat || pulse(5.04, 5.63, 6.16, 6.83, (t + (j ? 6.57 : 0)) % 7);
      f.head = slerp(
        f.head,
        yaw(j ? 0.035 : -0.704).multiply(
          rot(-0.19 + look, 0.33 * mx + side * 0.16 * show, 0.031 * side),
        ),
        weight,
      );
      f.spine.multiply(pitch(weight * (0.41 * look + 0.063 * show)));
      if (j) {
        // One keyboard: Astra operates it. The second chair has no phantom keys.
        const q = yaw(0);
        // Snow's reach is short: scoot forward and lean to her right
        // before extending a wrist. The world-space target is the mouse.
        const use = 1 - pulse(3.66, 4.36, 5.67, 6.49, t % 7);
        h.x -= 0.036 * weight * use;
        h.z += 0.06 * weight * use;
        f.spine.multiply(rot(0.115 * use * weight, 0, 0.272 * use * weight));
        const mouse = arm(
          q,
          -1,
          V(3.869 + mx * 0.66, 0.758 - 0.003 * click, -0.646 + mz),
          -0.17,
          -0.185,
          1,
          V(-0.7, -0.83, -0.52),
          Y,
          0.35 + 0.26 * click,
        );
        f.arms[1] = blend(f.arms[1], mouse, weight * use);
        f.arms[1].p.y += 0.044 * use * (1 - use) * weight * 3;
        f.arms[0].p.y += 0.009 * pulse(0, 0.07, 0.12, 0.21, t % 0.247) * weight;
      } else {
        f.arms = pair((sign, i) => {
          const rest = lapHand(h, b, sign, j, i === 1);
          if (i === 1) {
            const point = arm(
              b,
              sign,
              around(h, b, -0.121, 0.252, 0.212),
              -0.27,
              0.25,
              1,
              V(-0.52, -1, -0.3),
              V(-1, 0.24, -0.02),
              0.16,
            );
            return blend(f.arms[i], blend(rest, point, show), weight);
          }
          return blend(f.arms[i], rest, weight);
        });
      }
    }
    if (id === "wash") {
      const u = Math.max(0, (a.wash?.local ?? t) - (j ? 0.58 : 0));
      const lather = pulse(3.92, 4.52, 7.47, 8.19, u),
        scrub = pulse(8.72, 9.7, 14.24, 15.1, u);
      const rinse = pulse(14.44, 15.51, 18.31, 19.33, u),
        dry = pulse(19.55, 20.14, 22.64, 23.4, u);
      const axis = yaw(j ? 1.97 : 1.21);
      const [, , , lean] = keysAt(washKeys, u);
      const tilt = Math.sin(4.14 * u) * (0.079 * scrub + 0.117 * dry);
      f.q = slerp(b, axis, k);
      f.spine = slerp(f.spine, axis.clone().multiply(rot(0.38 * lean, 0, 0.52 * tilt)), k);
      f.head = slerp(
        f.head,
        axis.clone().multiply(rot(lean + 0.051 * Math.sin(u * 4.2) * scrub, side * 0.11, tilt)),
        k,
      );
      f.arms = pair((sign, i) => {
        const [width, y, z] = keysAt(washKeys, Math.max(0, u - i * (u < 3.74 ? 0.95 : 0.104)));
        const phase = 8.6 * u + i * PI;
        const aim = around(
          h,
          axis,
          sign * width + 0.023 * lather * Math.sin(7.15 * u) + 0.012 * scrub * Math.cos(phase),
          y +
            0.014 * scrub * Math.sin(phase) +
            0.01 * sign * lather +
            0.019 * dry * Math.sin(5.71 * u),
          z + 0.018 * lather * Math.cos(phase) + 0.016 * scrub * Math.cos(phase),
        );
        const q = arm(
          axis,
          sign,
          aim,
          -sign * (0.32 + 0.24 * scrub),
          0.11 + 0.6 * scrub,
          0.62,
          V(sign, -0.32, -0.51),
          V(sign, 0.31, -0.05),
          0.31 + 0.24 * dry,
        );
        return blend(f.arms[i], q, k);
      });
      f.sleep = (0.82 * scrub + 0.99 * rinse + 0.64 * dry) * k;
      f.smile = 0.27;
      f.feet = pair((sign, i) => {
        const toe = around(h, axis, sign * 0.046, 0, 0.004);
        toe.y = 0.069;
        return blend(f.feet[i], leg(axis, sign, toe), k);
      });
      return washPair(f, s, j, a, k);
    }
    if (id === "sleep") {
      // Sit down before rolling back. Unwind the same poses on wake-up,
      // never seek the cinematic timeline or teleport the logical actors.
      const u = clamp((a.k - 0.053 * j) / 0.947);
      const [h0, tilt, fold, back] = keysAt(restKeys, u);
      const rest = ease(0.68, 1, u),
        sideAngle = side * 0.79 * rest;
      const breath = 0.0035 * Math.sin(t * 1.59 + j * 1.3);
      const [restX, restZ] = berths[j].hip;
      const hip = V(
        mix(w.x, restX, rest),
        0.495 + h0 + breath * rest,
        -mix(w.z, restZ, rest) - back + side * 0.012 * rest,
      );
      const q = pitch(tilt).multiply(yaw(sideAngle)),
        spine = pitch(tilt + 0.025 + breath).multiply(yaw(sideAngle));
      const head = pitch(tilt * 0.925 + 0.1 * rest + 1.42 * breath)
        .multiply(yaw(sideAngle + 0.14 * side * rest))
        .multiply(bank(0.069 * side * rest));
      const feet = pair((sign, i) => {
        const forward = mix(0.01, 0.35 + 0.018 * i, ease(0.08, 0.59, u));
        const toe = V(
          hip.x + sign * 0.049 + side * 0.026 * rest,
          Math.max(0.552, hip.y - 0.434) + 0.039 * Math.sin(PI * ease(0.07, 0.64, u)),
          hip.z + forward,
        );
        return leg(pitch(-fold), sign, toe, -0.39 * rest, V(sign * 0.18, -0.15, 1));
      });
      const arms = pair((sign, i) => {
        const support = V(hip.x + sign * 0.146, 0.529, hip.z - 0.056);
        const down = arm(
          yaw(0),
          sign,
          support,
          0.16 * sign,
          -0.78,
          0.49,
          V(sign, 0.2, -0.89),
          Y,
          0.4,
        );
        const wrist = around(hip, q, sign * 0.059, 0.143 + sign * 0.023, 0.09);
        wrist.y = Math.max(0.548, wrist.y);
        const quiet = arm(
          q,
          sign,
          wrist,
          -sign * 0.53,
          0.46,
          0.29,
          V(sign * 0.85, -1, 0.17),
          V(sign, 0.34, 0),
          0.71,
        );
        return blend(
          f.arms[i],
          blend(down, quiet, ease(0.51 + i * 0.062, 0.85 + i * 0.06, u)),
          ease(0.04, 0.34, u),
        );
      });
      const out = blend(
        f,
        { hip, q, spine, head, feet, arms, dress: q, tail: q, sleep: rest, smile: 0.12 },
        ease(0, 0.22, u),
      );
      out.sleep = rest;
      if(j===1&&a.glance){
        // Rise on one elbow, the outside hand brings the lit phone into gaze.
        // Legs stay in the same place; let the existing quilt follow the arm.
        const {rise,lift,eyes,tap,up}=a.glance;
        const tapY=.003*tap*Math.sin(up*10);
        const lean=pitch(-.78).multiply(yaw(.32));
        out.sleep=rest*(1-.93*eyes);
        out.spine=slerp(out.spine,lean,rise);
        out.head=slerp(out.head,pitch(-.29+breath*2).multiply(yaw(.23)).multiply(bank(.04)),rise);
        const hand=V(hip.x+.086,hip.y+.235+breath+tapY,hip.z+.061);
        const grip=arm(yaw(.18),1,hand,-.37,.9,.16,V(.82,-.66,-.45),V(1,.12,.19),.79);
        out.arms[0]=blend(out.arms[0],grip,lift);
        out.arms[1]=blend(out.arms[1],arm(yaw(0),-1,V(hip.x-.148,.555,hip.z-.15),
          -.32,.08,.94,V(-1,-.56,-.62),Y,.42),rise);
      }
      if (a.phase === "leaving" && a.after === "morning") {
        // Pause sitting up. Keep one hand planted and bring the free fist
        // to the mouth before handing weight back to the feet.
        const stretch = pulse(0.32, 0.47, 0.55, 0.72, u);
        const i = j ? 0 : 1,
          sign = i ? -1 : 1;
        const hand = around(hip, q, 0.027 * sign, 0.244, 0.096);
        out.arms[i] = blend(
          out.arms[i],
          arm(
            q,
            sign,
            hand,
            -0.24 * sign,
            0.91,
            -0.27,
            V(0.74 * sign, -0.74, 0.26),
            V(sign, 0.25, -0.08),
            0.86,
          ),
          stretch,
        );
        out.head.multiply(pitch(-0.115 * stretch)).multiply(bank(-sign * 0.075 * stretch));
        out.sleep = Math.max(rest, stretch * 0.82);
        out.voice = stretch * 0.9;
      }
      out.motion = breath;
      return out;
    }
    return f;
  }
  // Props belong to the room stage. Changing activity immediately drops video
  // frames and releases the GPU texture, even when a second activity is queued.
  // HD0 batches the mouse with other desk props by material. Select only
  // triangles of its shell, wheel and base; keep their original CPU coordinates
  // for exact restoration on exit or stage swap. Do not rewrite the asset.
  function fitMouse() {
    const group = stage.parent?.children.find(
      (g) => g.isGroup && g.children.some((m) => m.userData.fixture === "Keys"),
    );
    if (!group) return null;
    const parts = [];
    for (const mesh of group.children) {
      const pos = mesh.geometry?.attributes.position;
      if (!pos || mesh.userData.fixture || mesh.geometry.index) continue;
      const inside = (i) =>
        pos.getX(i) > 3.797 &&
        pos.getX(i) < 3.864 &&
        pos.getZ(i) > -0.59 &&
        pos.getZ(i) < -0.469 &&
        pos.getY(i) > 0.722 &&
        pos.getY(i) < 0.76;
      const v = [];
      for (let i = 0; i + 2 < pos.count; i += 3) {
        if (!inside(i) || !inside(i + 1) || !inside(i + 2)) continue;
        for (let n = i; n < i + 3; n++) v.push([n, pos.getX(n), pos.getZ(n)]);
      }
      if (v.length) parts.push({ pos, v });
    }
    let u = 0,
      w = 0;
    const place = (dx, dz) => {
      if (dx === u && dz === w) return;
      u = dx;
      w = dz;
      for (const { pos, v } of parts) {
        for (const [i, x, z] of v) {
          pos.setX(i, x + dx);
          pos.setZ(i, z + dz);
        }
        const data = pos.data || pos,
          stride = data.stride || pos.itemSize;
        data.addUpdateRange?.(v[0][0] * stride, (v.at(-1)[0] - v[0][0] + 1) * stride);
        data.needsUpdate = true;
      }
    };
    stage.addEventListener("removed", () => place(0, 0));
    return place;
  }
  let dayProps = null;
  // A constant application card on the existing monitor, never a captured
  // window, account, conversation, private preview or interactive surface.
  function deviceCard(){
    const canvas=document.createElement("canvas");
    canvas.width=512;canvas.height=288;
    const ctx=canvas.getContext("2d");
    ctx.fillStyle="#173a58";ctx.fillRect(0,0,512,288);
    ctx.fillStyle="#48bbf6";ctx.beginPath();ctx.roundRect(186,62,140,116,33);ctx.fill();
    ctx.fillStyle="#fff";ctx.textAlign="center";ctx.font="bold 64px sans-serif";
    ctx.fillText("QQ",256,139);
    ctx.fillStyle="#aedcf4";ctx.fillRect(192,208,128,5);
    const map=new T.CanvasTexture(canvas);
    map.colorSpace=T.SRGBColorSpace;
    stage.addEventListener("removed",()=>map.dispose());
    return map;
  }
  function makeDayProps() {
    const g = new T.Group();
    g.name = "HD0.daily";
    stage.add(g);
    const build = (geo, color, name, parent = g, basic = false) => {
      const mat = basic
        ? new T.MeshBasicMaterial({ color, toneMapped: false })
        : new T.MeshLambertMaterial({ color });
      const o = new T.Mesh(geo, mat);
      o.name = name;
      parent.add(o);
      return o;
    };
    const brick = (x, y, z, color, id, parent) =>
      build(new T.BoxGeometry(x, y, z), color, id, parent);
    const pad=brick(.091,.018,.153,0x8ea9bc,"vanity-pad",g);
    pad.position.set(.466,.932,-5);
    pad.visible=false;
    const phone = new T.Group();
    phone.name="bedside-phone";
    g.add(phone);
    brick(.066,.128,.009,0x202536,"phone-case",phone);
    const lens=build(new T.CylinderGeometry(.0063,.0063,.002,12),0x65748e,"phone-lens",phone);
    lens.rotation.x=half;
    lens.position.set(-.021,.049,-.0052);
    const screen=build(new T.PlaneGeometry(.059,.118),0x9edbff,"frosted-display",phone,true);
    screen.position.z=.005;
    for(let i=0;i<2;i++){
      const line=build(new T.PlaneGeometry(.033,.008),0xedf7ff,"unreadable",phone,true);
      line.position.set(.007*(i?1:-1),.023-.021*i,.0053);
    }
    const remote = remoteRig(stage, g), hand=visitorHandRig(stage,g);
    const tv = build(new T.PlaneGeometry(1.205, 0.674), 0xffffff, "daily.tv", g, true);
    tv.position.set(0.045, 1.149, -2);
    tv.rotation.y = half;
    const pc = build(new T.PlaneGeometry(0.596, 0.325), 0xffffff, "daily.desk", g, true);
    pc.position.set(4.099, 1.009, -0.275);
    pc.rotation.y = PI;
    const art = document.createElement("canvas");
    art.width = 832;
    art.height = 466;
    const ctx = art.getContext("2d"),
      gradient = ctx.createLinearGradient(0, 0, 832, 466);
    gradient.addColorStop(0, "#192538");
    gradient.addColorStop(1, "#284964");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 832, 466);
    ctx.strokeStyle = "#b7e9ed";
    ctx.lineWidth = 5;
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.roundRect(374, 120, 84, 57, 12);
    ctx.moveTo(393, 147);
    ctx.lineTo(402, 147);
    ctx.moveTo(430, 147);
    ctx.lineTo(439, 147);
    ctx.moveTo(400, 107);
    ctx.lineTo(409, 119);
    ctx.moveTo(432, 107);
    ctx.lineTo(423, 119);
    ctx.stroke();
    ctx.textAlign = "center";
    ctx.fillStyle = "#f7eee0";
    ctx.font = '600 32px "Microsoft YaHei UI",sans-serif';
    ctx.fillText("等你选一个标签页", 416, 249);
    ctx.fillStyle = "#a9d7e1";
    ctx.font = '21px "Microsoft YaHei UI",sans-serif';
    ctx.fillText("B 站   /   本机投屏", 416, 302);
    const poster = new T.CanvasTexture(art);
    poster.colorSpace = T.SRGBColorSpace;
    const bath = new T.Group();
    bath.name = "daily.wash";
    g.add(bath);
    const curtain = build(new T.PlaneGeometry(1.118, 0.658, 72, 1), 0x81aeb9, "screen", bath);
    curtain.material.side = T.DoubleSide;
    const curtainPos = curtain.geometry.attributes.position;
    for (let i = 0; i < curtainPos.count; i++)
      curtainPos.setZ(i, Math.sin(curtainPos.getX(i) * 81) * 0.009);
    curtain.geometry.computeVertexNormals();
    curtain.rotation.y = half;
    const rail = brick(0.022, 0.021, 1.126, 0xdec49b, "rod", bath);
    const drops = new T.BufferGeometry(),
      rain = new T.BufferAttribute(new Float32Array(66 * 6), 3);
    drops.setAttribute("position", rain);
    const water = new T.LineSegments(
      drops,
      new T.LineBasicMaterial({
        color: 0xa5deff,
        transparent: true,
        opacity: 0.5,
        depthWrite: false,
      }),
    );
    water.frustumCulled = false;
    bath.add(water);
    const foam = pair((sign, j) => {
      const bubbles = new T.Group();
      bath.add(bubbles);
      for (let n = 0; n < 49; n++) {
        const a = n * 2.399,
          d = Math.sqrt(n / 49);
        const ball = build(
          new T.SphereGeometry(0.009 + 0.002 * ((n * 7) % 6), 8, 6),
          n % 3 ? 0xf7feff : 0xcfe8f5,
          "foam",
          bubbles,
        );
        ball.position.set(
          0.108 * d * Math.cos(a),
          0.022 - 0.038 * d * d + 0.007 * Math.sin(3 * a),
          0.097 * d * Math.sin(a),
        );
      }
      const towel = build(new T.PlaneGeometry(0.297, 0.139, 24, 13), 0xfffefa, "towel", bath);
      towel.material.side = T.DoubleSide;
      const tp = towel.geometry.attributes.position;
      for (let i = 0; i < tp.count; i++) {
        const x = tp.getX(i),
          z = tp.getY(i),
          edge = ease(0.063, 0.155, Math.abs(x));
        tp.setXYZ(
          i,
          x * (1 - 0.13 * edge),
          0.016 - 0.081 * edge - 0.024 * (z / 0.07) ** 2 + 0.004 * Math.cos(z * 122 + x * 28),
          -z,
        );
      }
      towel.geometry.computeVertexNormals();
      return { bubbles, towel };
    });
    const quilt = createQuilt(g);
    return { g, phone, pad, remote, hand, tv, pc, poster, bath, curtain, rail, rain, water, foam, quilt };
  }
  function dayScene(s, me, self) {
    if (typeof document === "undefined") return;
    const { roles, a, bath, cover, pull, shower, wet } = nightStage(s),
      k = a ? smooth(a.k) : 0,
      id = a?.id;
    globalThis[Symbol.for("HD0.daily.view")] =
      a && !s.night?.freeView
        ? { id, k, phase: a.phase, time: a.time, side: !!a.side, serial: a.serial }
        : null;
    const device=s.residentDevice;
    if (!dayProps && !a && !s.itemTrip?.hand&&!device) return;
    const o = (dayProps ??= makeDayProps());
    o.g.visible = !!a || !!s.itemTrip?.hand || !!device;
    o.hand(s,rigs[0]);
    const tv = id === "tv",
      pc = id === "web";
    const mouse=pc?a:device?.via==="computer"?device:null;
    if (mouse && mouse.k > 0) {
      const amount=pc?k:smooth(mouse.k);
      const [mx, mz] = keysAt(cursorKeys, mouse.time % 7);
      const use = 1 - pulse(3.66, 4.36, 5.67, 6.49, mouse.time % 7);
      o.slide ??= fitMouse();
      o.slide?.(amount * (0.039 + 0.66 * mx * use), amount * (-0.116 + mz * use));
    } else o.slide?.(0, 0);
    const cast = globalThis[Symbol.for("HD0.daily.local-tab")];
    const video = (tv || pc) && cast?.serial === a.serial ? cast.video : null;
    if (o.source !== video) {
      o.texture?.dispose();
      o.texture = null;
      o.source = video;
      if (video) {
        o.texture = new T.VideoTexture(video);
        o.texture.colorSpace = T.SRGBColorSpace;
      }
    }
    for (const screen of [o.tv, o.pc]) {
      const card=screen===o.pc&&device?.via==="computer"&&device.k>0;
      screen.visible = screen === o.tv ? tv : pc||card;
      screen.material.map = card?(o.card??=deviceCard()):o.texture||o.poster;
      const ratio = video?.videoWidth / Math.max(1, video?.videoHeight || 0) || 16 / 9;
      screen.scale.set(Math.min(1, (ratio * 9) / 16), Math.min(1, 16 / 9 / ratio), 1);
    }
    o.remote(s, rigs[0]);
    o.bath.visible = !!shower;
    o.quilt.visible = pull > 0;
    const glance=roles[1]?.glance;
    // Same handset, face down on a folded pad over the dry vanity rail.
    // Only her shower releases it. The visitor owns the nightstand phone.
    const dry=!!bath[1];
    o.pad.visible=dry;
    o.phone.visible=!!glance&&glance.screen>0;
    if(o.phone.visible){
      const hand=rigs[1].pos("HandL");
      o.phone.position.copy(hand).add(V(-.054,.048,-.006));
      o.phone.quaternion.copy(yaw(Math.PI+.16).multiply(pitch(.39)).multiply(bank(-.09+.026*glance.tap*Math.sin(glance.up*10))));
      o.phone.scale.setScalar(glance.screen);
    }else if(dry){
      o.phone.visible=true;
      o.phone.position.set(.466,.948,-5);
      o.phone.quaternion.copy(pitch(half));
      o.phone.scale.setScalar(1);
    }else if(!glance&&device?.via==="phone")showResidentHandset(o.phone,rigs[1],self.q,device);
    if (!a) return;
    const controller = getController();
    if (controller?.visible && id === "game")
      controller.quaternion.multiply(rot(-0.024, 0.03, 0.047 * Math.sin(5 * a.time)));
    if (["wash", "sleep"].includes(roles[0]?.id) && actors[0].hat && smooth(roles[0].k) > 0.36) {
      actors[0].hat.visible = false;
      actors[0].meshes.Hair_Ahoge.visible = true;
    }
    if (o.quilt.visible) {
      o.quilt.drape(pull, me, self, rigs, stage.parent, cover);
    }
    if (o.bath.visible) {
      const v = ease(0, 0.18, smooth(shower.k)),
        top = 0.401 + 0.995 * (shower.wash?.curtain || 0);
      o.curtain.position.set(0.969, top * 0.5, -6.778 + 0.55 * v);
      o.curtain.scale.set(Math.max(0.008, v), top / 0.658, 1);
      o.rail.position.set(0.97, top, -6.23);
      o.water.visible = wet.some(Boolean);
      for (let i = 0; i < 66; i++) {
        const j = wet[i % 2] ? i % 2 : 1 - (i % 2),
          h = (0.17893 * i + (bath[j]?.time ?? 0) * 1.34) % 1;
        const target = j ? s.a : s.p;
        const dx = s.night ? (target.x - 0.303) / 0.75 : j ? 0.652 : 0.087,
          dz = s.night ? (6.301 - target.z) / 0.75 : j ? 0.513 : -0.262;
        const x = 0.303 + 0.093 * Math.sin(i * 3.01),
          z = -6.301 + 0.103 * Math.cos(i * 1.27);
        const stream = (u) => Math.min(0.91, u * (1.36 - 0.54 * u));
        o.rain.setXYZ(i * 2, x + dx * stream(h), 2.033 - 1.943 * h, z + dz * stream(h));
        o.rain.setXYZ(
          i * 2 + 1,
          x + dx * stream(h + 0.032),
          1.974 - 1.943 * h,
          z + dz * stream(h + 0.032),
        );
      }
      o.rain.needsUpdate = true;
      for (let j = 0; j < 2; j++) {
        const { bubbles, towel } = o.foam[j];
        if (!bath[j]) {
          bubbles.visible = towel.visible = false;
          continue;
        }
        const u = (bath[j].wash?.local ?? 0) - (j ? 0.58 : 0);
        const f = j ? self : me,
          h = rigs[j].pos("Head");
        const hands = norm(f.arms[0].p, f.arms[1].p, 0.5);
        const amount = bath[j].wash?.pair == null ? pulse(4.05, 5.87, 14.55, 16.32, u) : 0;
        bubbles.visible = amount > 0.001;
        bubbles.position.copy(hands).lerp(h.clone().add(V(0, 0.13, 0)), ease(7.9, 9.62, u));
        bubbles.scale.setScalar(amount * mix(0.41, 1, ease(7.9, 9.62, u)));
        towel.visible = u > 18.8 && u < 23.76;
        towel.quaternion.copy(f.q);
        towel.position.copy(hands);
        towel.position.y += 0.004;
        towel.scale.setScalar(pulse(18.8, 19.29, 23.28, 23.76, u));
      }
    }
  }
  return { dayPose, dayScene };
}
