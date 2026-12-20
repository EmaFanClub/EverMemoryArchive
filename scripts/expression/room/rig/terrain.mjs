import * as T from "three";
import { boxes, surfaces, deckAt, hdHeight } from "../scene/floor.mjs";
import {
  clamp,
  mix,
  ease,
  yaw,
  V,
  pulse,
  around,
  PI,
  pitch,
  pair,
  leg,
  arm,
  Y,
  blend,
} from "./math.mjs";

export function createTerrain({ stage }) {
  function hdCameraBoxes() {
    return boxes(0).concat(surfaces.map((q) => [...q, 0, 0.54]));
  }
  // A support sample belongs to one deck throughout a stride. A foot probing
  // ahead must not pull the body up to a mattress before the hands are planted.
  function deckFoot(q, id) {
    if (id >= 0) {
      const [l, t, r, b] = surfaces[id];
      q.x = clamp(q.x, l + 0.043, r - 0.043);
      q.z = clamp(q.z, 0.043 - b, -t - 0.043);
    } else {
      const n = deckAt(q.x, -q.z);
      if (n < 0) return q;
      const [l, t, r, b] = surfaces[n],
        side = [q.x - l, -q.z - t, r - q.x, b + q.z];
      const k = side.indexOf(Math.min(...side));
      if (k === 0) q.x = l - 0.034;
      if (k === 1) q.z = 0.034 - t;
      if (k === 2) q.x = r + 0.034;
      if (k === 3) q.z = -b - 0.034;
    }
    return q;
  }
  function crossingHeight(w, normal) {
    const a = w.lift;
    if (!a) return normal;
    return mix(a.low, a.high, ease(0.17, 0.86, a.up ? a.u : 1 - a.u));
  }
  // The same reversible edge transfer works at either end of the sofa or bed.
  // Bend forward, plant both palms, lift the leading knee, then recover the rear foot.
  function mantle(f, w, j, hasBook = false) {
    const a = w.lift;
    if (!a) return f;
    const u = a.up ? a.u : 1 - a.u,
      b = yaw(Math.atan2(a.x, -a.z)),
      edge = V(w.x, 0, -w.z);
    // The reader braces with one arm. Begin the turn a little earlier so
    // the tucked book doesn't whip around on the way down.
    const k = hasBook ? pulse(0, 0.33, 0.63, 1, u) : pulse(0, 0.21, 0.8, 1, u),
      rise = ease(0.19, 0.83, u),
      span = a.high - a.low;
    const sit = pulse(0.11, 0.43, 0.62, 0.94, u),
      push = pulse(0, 0.275, 0.49, 0.894, u);
    const lean = push * 0.93 + 0.16 * sit,
      reach = mix(-0.103, 0.112, ease(0.22, 0.75, u));
    const hip = around(
      edge,
      b,
      (j ? 1 : -1) * 0.022 * Math.sin(PI * u),
      a.low + 0.491 + rise * span - 0.142 * sit,
      reach,
    );
    const q = b.clone().multiply(pitch(lean * 0.67)),
      spine = b.clone().multiply(pitch(lean)),
      head = b.clone().multiply(pitch(0.52 * lean));
    const feet = pair((side, i) => {
      const first = i === j,
        v = ease(first ? 0.176 : 0.37, first ? 0.554 : 0.796, u);
      const up = ease(0, 0.81, v),
        d = mix(-0.098, 0.098, ease(0.39, 1, v)),
        h = a.low + 0.057 + span * up + 0.056 * Math.sin(PI * v);
      return leg(
        b,
        side,
        around(edge, b, 0.053 * side, h, d),
        0.79 * Math.sin(v * PI),
        V(side * 0.155, -0.17, 1),
      );
    });
    const arms = pair((side, i) => {
      const anchor = around(edge, b, 0.099 * side, a.high + 0.022, 0.109 + 0.086 * rise);
      const planted = arm(
        b,
        side,
        anchor,
        0.11 * side,
        -0.32,
        1,
        V(side * 0.86, -0.12, -0.83),
        Y,
        0.17,
      );
      return blend(
        f.arms[i],
        planted,
        pulse(0.014 + i * 0.042, 0.251 + i * 0.043, 0.52 + i * 0.03, 0.854 + i * 0.024, u),
      );
    });
    const out = blend(f, { hip, q, head, spine, feet, arms, tail: q, dress: q }, k);
    out.motion = 0;
    return out;
  }
  let hdView;
  function terrainFrame(s) {
    if (typeof document === "undefined") return;
    if (!hdView) {
      const view = (hdView = { boxes: hdCameraBoxes(), shade: null });
      // M_Glass is skipped by the old HD0 renderer. Draw only the two measured
      // fixed shower panes, never a third pane across the open 425 mm entrance.
      const group = new T.Group();
      group.name = "HD0.Shower";
      stage.add(group);
      const glass = new T.MeshBasicMaterial({
        color: 0xb2e5ef,
        side: T.DoubleSide,
        transparent: true,
        opacity: 0.105,
        depthWrite: false,
      });
      const rim = new T.MeshLambertMaterial({ color: 0x9daeb7, emissive: 0x203747 });
      for (const [x, z, len, angle] of [
        [0.28, 5.66, 0.54, 0],
        [0.99, 6.23, 1.12, PI / 2],
      ]) {
        const pane = new T.Mesh(new T.PlaneGeometry(len, 2.038), glass);
        pane.position.set(x, 1.031, -z);
        pane.rotation.y = angle;
        group.add(pane);
        for (const side of [-1, 1]) {
          const post = new T.Mesh(new T.BoxGeometry(0.009, 2.038, 0.009), rim);
          post.position
            .copy(pane.position)
            .add(V(side * len * 0.5 * Math.cos(angle), 0, -side * len * 0.5 * Math.sin(angle)));
          group.add(post);
        }
      }
      // The warm shower light is now on the bathroom circuit in house-lights.mjs.
    }
    const h = [s.p, s.a].map((w, j) => {
      const id = deckAt(w.x, w.z);
      const role = s.places?.roles[j];
      const height = crossingHeight(w, hdHeight(w.x, w.z, id));
      // Transfer camera height from terrain to seat during the descent.
      if (role?.site === "bed") return height * (1 - Math.min(1, role.down * 1.65));
      return role?.seat ? 0 : height;
    });
    const view = hdView;
    view.focus =
      s.places && s.places.active >= 0
        ? s.places.active
        : (globalThis[Symbol.for("HD0.personal.view")] ?? (s.places?.focus === 1 ? 1 : 0));
    view.height = h;
    view.p = s.p;
    view.a = s.a;
    view.place = !!s.places;
    view.sd = hdHeight;
    if (!view.shade && stage.parent) {
      const planes = stage.parent.children.filter(
        (o) =>
          o.isMesh &&
          o.geometry?.type === "PlaneGeometry" &&
          o.geometry.parameters.width === 1 &&
          o.material?.transparent &&
          o.rotation.x === -PI / 2,
      );
      if (planes.length === 6) view.shade = planes;
    }
    globalThis[Symbol.for("HD0.terrain.view")] = view;
  }
  return { terrainFrame, crossingHeight, mantle, deckFoot };
}
