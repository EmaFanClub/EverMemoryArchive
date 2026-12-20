import * as T from "three";
import { orbitRoom, restoreRoom, panRoom } from "./dollhouse.mjs";
const V = (...v) => new T.Vector3(...v);
const clamp = (v, m, M) => Math.max(m, Math.min(M, v));
export const modes = ["环绕", "第一人称", "自由飞行"];
let readingShot;
let objectTarget;
// Shared entrance and F reset: never use the resident or a room centre
// as the target of a player-follow view.
export function resetPlayerView(view) {
  Object.assign(view,{mode:0,manual:false,arrival:null,anchor:null,welcome:false});
  view.pan.set(0,0,0);
  return {yaw:1.08,tilt:.46,zoom:2.42};
}
const camAspect = () => innerWidth / Math.max(innerHeight, 1);
const lerp = (a, b, k) => a + (b - a) * k;
const turn = (a, b, k) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * k;
function smooth(x) {
  x = clamp(x, 0, 1);
  return x * x * (3 - 2 * x);
}
function atBook(view, focus, yaw, angle, length, first) {
  const r = globalThis[Symbol.for("HD0.paper.view")];
  if (!r) {
    readingShot = null;
    return [yaw, angle, length];
  }
  if (!readingShot || first || r.age < readingShot.age) {
    readingShot = {
      age: r.age,
      delta: 0,
      tilt: 0,
      wide: 0,
      zoom: 1,
      yaw,
      angle,
      length,
      pan: view.pan.clone(),
    };
  }
  const shot = readingShot;
  if (view.manual) {
    shot.delta += turn(shot.yaw, yaw, 1) - shot.yaw;
    shot.tilt += angle - shot.angle;
    shot.zoom *= length / shot.length;
  } else {
    shot.delta = 0;
    shot.tilt = 0;
    shot.zoom = 1;
    shot.pan.set(0, 0, 0);
  }
  shot.wide = lerp(shot.wide, +!!r.wide, 1 - Math.exp(-Math.max(0.001, r.age - shot.age) * 9.6));
  Object.assign(shot, { age: r.age, yaw, angle, length });
  if (view.mode === 2) return [yaw, angle, length];
  const k = smooth(r.age / 0.88) * (1 - smooth((r.leaving - 0.56) / 1.38)),
    seat = r.seat;
  if (view.mode === 1) {
    focus.y = lerp(focus.y, 0.496, seat);
    return [yaw, clamp(angle + 0.27 * seat, -1.52, 1.52), length];
  }
  const near = smooth((3.11 - r.y) / 1.18) * smooth((2.8 - r.x) / 0.75);
  const ready = lerp(near, 1, seat);
  const bias = 0.61 * ready + 0.74 * (1 - ready);
  const x = lerp(r.x, 1.828, seat);
  const z = lerp(-r.y, -1.946, seat);
  focus.lerp(V(x, lerp(0.435, 0.301, seat), z).sub(shot.pan), k);
  const length0 = lerp(
    1.94,
    1.16 +
      Math.max(0, 0.88 / camAspect() - 1) +
      0.075 * (innerWidth < 650 ? 1 : 0) +
      shot.wide * (innerWidth < 980 ? 0.51 : 0.32),
    seat,
  );
  const desiredYaw = lerp(0.38, 1.57 + bias, smooth((3.24 - r.x) / 1.22));
  return [
    turn(yaw, desiredYaw + shot.delta, k),
    lerp(angle, clamp(lerp(0.75, 0.565, seat) + shot.tilt, -1.48, 1.48), k),
    lerp(length, clamp(length0 * shot.zoom, 0.34, 6), k),
  ];
}
let seatShot;
function atSeat(view, focus, yaw, angle, length, dt, first) {
  globalThis[Symbol.for("HD0.seats.camera")] = view.mode;
  globalThis[Symbol.for("HD0.seats.heading")] = 0;
  const r = globalThis[Symbol.for("HD0.seats.view")];
  if (!r || view.mode === 2) {
    seatShot = null;
    return [yaw, angle, length];
  }
  if (first || !seatShot || r.age < seatShot.age || seatShot.mode !== view.mode) {
    seatShot = {
      mode: view.mode,
      age: r.age,
      yaw,
      angle,
      length,
      delta: 0,
      tilt: 0,
      zoom: 1,
      aim: focus.clone(),
      dir: yaw,
      slant: angle,
      d: length,
      pan: view.pan.clone(),
    };
  }
  const q = seatShot;
  if (view.manual) {
    q.delta += turn(q.yaw, yaw, 1) - q.yaw;
    q.tilt += angle - q.angle;
    q.zoom *= length / q.length;
  } else {
    q.delta = 0;
    q.tilt = 0;
    q.zoom = 1;
    q.pan.set(0, 0, 0);
  }
  Object.assign(q, { age: r.age, yaw, angle, length });
  const alpha = 1 - Math.exp(-dt * 5.3),
    p = r.at[0];
  if (view.mode === 1) {
    const desk = p.site === "desk";
    focus.y = lerp(focus.y, p.site === "bed" ? 0.852 : desk ? 0.84 : 0.78, p.h);
    q.dir = turn(q.dir, p.h > 0.1 ? p.face : yaw - q.delta, alpha);
    return [q.dir + q.delta, clamp(angle - (desk ? 0.26 : 0) * p.h, -1.52, 1.52), length];
  }
  const personal = globalThis[Symbol.for("HD0.personal.view")];
  // Entering HD0 should show both people, not just the back of the sofa.
  // Keep the angle offset from a manual drag; yield as soon as a trip starts.
  const greet=view.welcome && r.j<0 && personal==null && !p.seat && !readingShot;
  const selected =
      r.j >= 0 ? r.j : !view.manual && personal != null ? personal : greet || r.follow === 1 ? 1 : 0,
    v = r.at[selected],
    desk = v.site === "desk",
    sofa = v.site === "sofa",
    bed = v.site === "bed";
  const k = smooth(v.h * 1.65),
    both = !r.split && v.seat;
  const x = bed ? (both ? 4.72 : v.x) : desk ? (both ? 4.29 : selected ? 4.12 : 4.46) : 2.34,
    z = bed ? v.z : sofa ? (both ? 2.06 : v.z) : 0.87;
  const target = V(v.x, 0.56, -v.z).lerp(V(x, bed ? 0.722 : desk ? 0.78 : 0.609, -z), k);
  // Look in from the foot of the bed, not through the bedside lamp.
  const deskAngle = v.reading && !both ? 1.29 : -0.19;
  const az = lerp(0.87, bed ? 2.79 : desk ? deskAngle : 1.82, k);
  const pitch = lerp(0.7, bed ? 0.36 : desk ? 0.405 : 0.222, k);
  const wide =
    lerp(2.18, bed ? (both ? 1.52 : 1.32) : desk ? 1.63 : 1.52, k) +
    Math.max(0, 0.88 / camAspect() - 1);
  if(greet && sofa && Math.hypot(v.x-p.x,v.z-p.z)<2.65){
    const spread=Math.hypot(v.x-p.x,v.z-p.z);
    const width=2*Math.tan((camAspect()<1.26?61:49)*Math.PI/360)*camAspect();
    const fit=clamp((spread+0.89)/width,2.28,3.73);
    target.set((v.x+p.x)*.5,.63,-(v.z+p.z)*.5);
    q.aim.lerp(target, alpha);
    q.dir=turn(q.dir,1.08,alpha);
    q.slant=lerp(q.slant,.46,alpha);
    q.d=lerp(q.d,fit,alpha);
  }else{
    q.aim.lerp(target, alpha);
    q.dir = turn(q.dir, az, alpha);
    q.slant = lerp(q.slant, pitch, alpha);
    q.d = lerp(q.d, wide, alpha);
  }
  focus.copy(q.aim).sub(q.pan);
  globalThis[Symbol.for("HD0.seats.heading")] = q.dir + q.delta - yaw;
  return [q.dir + q.delta, clamp(q.slant + q.tilt, -1.5, 1.5), clamp(q.d * q.zoom, 0.34, 6)];
}
// The initial camera still uses an opaque "whole bathroom" box. The revisioned
// rig supplies the measured walls and support heights to the orbit ray instead.
const terrainRay = new T.Ray(),
  hit = new T.Vector3();
function terrainRange(v, o, dir, dist) {
  if (!v.walls)
    v.walls = v.boxes
      .filter((b) => !b[4].includes("玻璃"))
      .map(
        ([x, z, X, Z, , , h]) =>
          new T.Box3(V(x - 0.012, -0.24, -Z - 0.012), V(X + 0.012, h + 0.015, -z + 0.012)),
      );
  let limit = dist;
  for (const [p, d, lo, hi] of [
    [o.x, dir.x, 0.04, 7.12],
    [o.y, dir.y, -0.11, 2.45],
    [o.z, dir.z, -6.74, -0.06],
  ]) {
    if (Math.abs(d) > 0.0001) limit = Math.min(limit, ((d > 0 ? hi : lo) - p) / d);
  }
  terrainRay.set(o, dir);
  for (const b of v.walls)
    if (!b.containsPoint(o) && terrainRay.intersectBox(b, hit))
      limit = Math.min(limit, o.distanceTo(hit) - 0.06);
  return Math.max(0.16, limit);
}
function supportView(view, focus) {
  const v = globalThis[Symbol.for("HD0.terrain.view")];
  if (!v) return;
  if (v.shade)
    for (let i = 0; i < v.shade.length; i++) {
      const piece = v.shade[i],
        p = piece.position,
        root = v.height[i < 3 ? 0 : 1];
      const y = Math.abs(root - v.sd(p.x, -p.z)) > 0.216 ? root : v.sd(p.x, -p.z);
      p.y = y + 0.004;
      if (i % 3 && Math.abs(root) > 0.08) piece.material.opacity = 0.46;
    }
  if (
    view.mode === 1 &&
    !readingShot &&
    (!seatShot || !globalThis[Symbol.for("HD0.seats.view")]?.at[0].h)
  ) {
    focus.y = 0.78 + v.height[0];
  } else if (view.mode === 0 && !readingShot) {
    const j = seatShot ? v.focus : 0;
    const pair = !seatShot && Math.hypot(focus.x - v.p.x, focus.z + v.p.z) > 0.04;
    focus.y += pair ? (v.height[0] + v.height[1]) * 0.5 : v.height[j];
  }
  return v;
}
// Look into the shower from the washstand, not from outside the building.
// Orbit drag takes ownership at the current angle. No bias in first person/flight.
let bathBias = 0,
  bathFrame = 0;
const bathHeading = Symbol.for("HD0.terrain.heading");
function bathView(v, view, focus, yaw, angle, length, dt, first) {
  if (!v || view.mode !== 0) {
    bathBias = bathFrame = globalThis[bathHeading] = 0;
    return [yaw, angle, length];
  }
  const w = v.focus && seatShot ? v.a : v.p;
  const inside = w.x < 1.03 && w.z > 5.56;
  const strength = inside ? smooth((w.z - 5.56) / 0.355) : 0;
  const k = first ? 1 : 1 - Math.exp(-dt * 4.84);
  if (!view.manual) {
    const bias = turn(yaw, -1.71, 1) - yaw;
    if (w.speed < 0.09 || v.place || !strength) bathBias = turn(bathBias, strength * bias, k);
    bathFrame = lerp(bathFrame, strength, k);
  } else bathFrame = lerp(bathFrame, 0, k);
  if (Math.abs(bathBias) < 0.0001) bathBias = 0;
  globalThis[bathHeading] = bathBias;
  if (bathFrame > 0.001) {
    const target = V(0.528, 0.56, -6.216);
    focus.lerp(target, bathFrame);
    angle = lerp(angle, 0.411, bathFrame);
    length = lerp(length, 1.66 + Math.max(0, 0.82 / camAspect() - 1) * 0.45, bathFrame);
  }
  return [yaw + bathBias, angle, length];
}
const marks = {
  tv: [2.291, 0.683, -2.028, 2.674, 0.3, 1.23],
  web: [4.165, 0.75, -0.862, 1.734, 0.448, 1.047],
  game: [4.347, 0.713, -0.956, -1.944, 0.29, 1.107],
};
function dayShot(view, focus, yaw, angle, length) {
  const a = globalThis[Symbol.for("HD0.daily.view")];
  // Explicit cuts between the screen master and hand/face inserts. A user's
  // orbit still wins until they press the camera button again.
  const shot = a?.side ? a.serial : 0;
  view.dayCut = !!a && a.k === 1 && view.mode === 0 && shot !== (view.daySide || 0);
  view.daySide = shot;
  if (view.dayCut) {
    view.manual = false;
    view.pan.set(0, 0, 0);
  }
  if (!a || view.mode === 2 || !a.k) return [yaw, angle, length];
  const { id, k } = a;
  if (view.mode === 1) {
    if (id === "sleep") focus.lerp(V(4.812, 0.735, -3.76), k);
    if (id === "tv" && !view.manual) yaw = turn(yaw, -1.48, k);
    return [yaw, angle, length];
  }
  if (view.manual) return [yaw, angle, length];
  if (a.side && k > 0.001) {
    const [x, y, z, h, p, d] = marks[id];
    focus.lerp(V(x, y, z), k);
    return [
      turn(yaw, h, k),
      lerp(angle, p, k),
      lerp(length, d * Math.max(1, 1.51 / camAspect()), k),
    ];
  }
  // Show the screen and both people, not the backs of the screen and chairs.
  const target = {
    groom: [0.481, 1.045, -5, 0.368, 0.209, 0.932],
    wash: [0.53, 0.626, -6.23, -1.58, 0.274, 1.24],
    tv: [1.21, 0.697, -2.035, -0.986, 0.267, 2.91],
    web: [4.25, 0.663, -0.56, -0.26, 0.32, 1.79],
    game: [4.27, 0.661, -0.62, -0.55, 0.364, 1.83],
    sleep: [4.696, 0.635, -3.51, 2.93, 1.215, 1.34],
  }[id];
  if (!target) return [yaw, angle, length];
  const [x, y, z, a0, e, w] = target;
  focus.lerp(V(x, y, z), k);
  return [
    turn(yaw, a0, k),
    lerp(angle, e, k),
    lerp(length, w + Math.max(0, 0.9 / camAspect() - 1) * 0.83, k),
  ];
}
// Keep an orbit pan inside the narrower dimension of the visible frustum.
// The floor stop in orbitRoom shortens the lens when looking up. A downward
// pan also lowers that stop: solve pan <= slope * (height - down * pan) / up.
function limitPan(cam, pan, distance, up = 0, height = 0) {
  const size = pan.length();
  if (!size) return;
  const slope = .56 * Math.min(1, cam.aspect) * Math.tan(cam.fov * Math.PI / 360);
  if (up > 0) {
    const down = Math.max(0, -pan.y / size);
    distance = Math.min(distance, Math.max(.12, (height - .09) / (up + slope * down)));
  }
  if (size > slope * distance) pan.multiplyScalar(slope * distance / size);
}

// In a live visit the camera belongs to the visitor, not to an activity.
// Follow only physical player displacement. Never consult a menu, the other
// actor, the selected prop, or a cinematic target for this transform.
function visitorView(cam, view, focus, yaw, angle, length, dt, first, range) {
  readingShot = seatShot = null;
  globalThis[Symbol.for("HD0.seats.camera")] = view.mode;
  globalThis[Symbol.for("HD0.seats.heading")] = globalThis[bathHeading] = 0;
  const floor = supportView(view, focus);
  const forward = V(Math.sin(yaw)*Math.cos(angle), -Math.sin(angle), Math.cos(yaw)*Math.cos(angle));
  if (cam.view?.enabled) cam.clearViewOffset();
  cam.fov = view.mode === 1 ? view.fov : cam.aspect < 1.26 ? 61 : 49;
  cam.near = .013;
  if (view.mode !== 0) restoreRoom(view, cam);
  if (view.mode === 2) {
    cam.position.copy(view.pos);
  } else {
    const anchor = view.anchor ??= focus.clone();
    // A deliberate pan is useful while stationary. Carrying that offset
    // through the next walk or an object trip loses the controlled actor.
    if (!view.mode && !first && anchor.distanceToSquared(focus) > .000004) {
      view.pan.multiplyScalar(Math.exp(-Math.min(dt,.08)*11));
      if (view.pan.lengthSq()<1e-6) view.pan.set(0,0,0);
    }
    if (first) anchor.copy(focus);
    else anchor.lerp(focus, 1 - Math.exp(-Math.min(dt, .08) * 14));
    cam.position.copy(anchor);
    if (view.mode === 0) {
      // The initial two-shot eases back to the visitor on their first walk,
      // not when a panel opens or the resident changes seats.
      if (view.arrival) {
        const f = view.arrival;
        f.weight = Math.min(f.weight, 1 - smooth(anchor.distanceTo(f.origin) / 1.24));
        // Retire the establishing shot on first direct camera input,
        // including zoom without a walk. Do not change user yaw or pitch.
        if(view.manual || !view.welcome || length<2.6)
          f.weight*=Math.exp(-Math.min(dt,.08)*18);
        if(f.weight<.001)view.arrival=null;
        else cam.position.addScaledVector(f.offset,Math.min(f.weight,.19*length/Math.max(.01,f.offset.length())));
      }
      // Zoom sliders, viewport changes and pitch can narrow the view even
      // when no new pan or wheel event occurred.
      limitPan(cam, view.pan, length, forward.y, cam.position.y);
      cam.position.add(view.pan);
      const ray = forward.clone().negate();
      if (!orbitRoom(cam, view, floor, ray, length, dt, first)) {
        const free = floor ? terrainRange(floor, cam.position, ray, length) : range(cam.position, ray, length);
        if (free < length - .005) cam.near = Math.max(.013, length - Math.max(.48, free - .05));
        cam.position.addScaledVector(ray, length);
      }
    }
  }
  cam.lookAt(cam.position.clone().add(forward));
  globalThis[Symbol.for("HD0.objects.camera")] = cam;
  // Retain the existing deliberate "看动作" insert without the cut
  // triggering the director or discarding the visitor's pan.
  const daily = globalThis[Symbol.for("HD0.daily.view")];
  if (!view.mode && daily?.side && marks[daily.id]) {
    const [x,y,z,h,p,d] = marks[daily.id];
    cam.position.set(x,y,z).addScaledVector(V(Math.sin(h)*Math.cos(p),-Math.sin(p),Math.cos(h)*Math.cos(p)), -d);
    cam.near = .013;
    cam.lookAt(x,y,z);
  }
  // Only an explicit object inspection can borrow this camera.
  const insert = view.mode === 0 && globalThis[Symbol.for("HD0.objects.view")];
  if (insert || daily?.side && marks[daily.id]) restoreRoom(view);
  finishView(cam, insert, dt);
}

// Foreground furniture can obscure an orbit shot. The near plane used to
// cut through the second character when the player walked past the sofa.
// Protect visible anatomy, never move the lens or change its aim for an actor.
export function protectActors(cam, actors) {
  if (cam.near <= .013) return;
  const inverse = cam.quaternion.clone().invert(), local = V();
  const slope = Math.tan(cam.fov * Math.PI / 360) / cam.zoom;
  let near = cam.near;
  for (const {B} of actors) {
    for (const name of ["Head", "Chest", "Hips", "HandL", "HandR", "FootL", "FootR"]) {
      if (!B[name]) continue;
      local.setFromMatrixPosition(B[name].matrixWorld).sub(cam.position).applyQuaternion(inverse);
      const depth = -local.z;
      const margin = name === "Head" ? .28 : .16;
      if (depth <= 0 || Math.abs(local.x) > depth*slope*cam.aspect + margin ||
          Math.abs(local.y) > depth*slope + margin) continue;
      near = Math.min(near, Math.max(.013, depth - margin));
    }
  }
  if (near < cam.near) {
    cam.near = near;
    cam.updateProjectionMatrix();
  }
}

export function pointOfView(cam, view, focus, yaw, angle, length, dt, first, range) {
  if (view.stable) return visitorView(cam, view, focus, yaw, angle, length, dt, first, range);
  [yaw, angle, length] = atBook(view, focus, yaw, angle, length, first);
  [yaw, angle, length] = atSeat(view, focus, yaw, angle, length, dt, first);
  const terrain = supportView(view, focus);
  [yaw, angle, length] = bathView(terrain, view, focus, yaw, angle, length, dt, first);
  [yaw, angle, length] = dayShot(view, focus, yaw, angle, length);
  // On the last metre, frame the hands and spine from the aisle, not
  // the other side of the cabinet. First person and manual orbit are untouched.
  const trip = globalThis[Symbol.for("HD0.shelf.trip")];
  if (trip && view.mode === 0 && !view.manual) {
    const k = smooth((1.93 - trip.x) / 0.99) * smooth((trip.z - 2.19) / 0.71);
    focus.lerp(V(trip.x - 0.088, 0.48, -trip.z), k);
    yaw = turn(yaw, -2.675, k);
    length = lerp(length, cam.aspect < 1 ? 1.58 : 1.29, k);
    angle = lerp(angle, 0.29, k);
  }
  const action = globalThis[Symbol.for("HD0.contacts.view")];
  if (action?.site && view.mode === 0 && !view.manual) {
    const mark = {
      fridge: [2.81, 5.94, -1.97],
      water: [3.35, 5.84, -1.992],
      night: [3.67, 3.782, 2.14],
      table: [1.925, 2.214, 0.24],
    }[action.site];
    if (mark) {
      const [x, z, az] = mark;
      const water = action.site === "water" || action.site === "fridge";
      // The glass shower divider is transparent to the terrain probe. Frame
      // the kitchen from the entry aisle instead, clear of it and the fridge.
      const u = smooth(1 - Math.hypot(action.x - x, action.z - z) / 0.88);
      focus.lerp(
        V(
          x - (action.site === "table" ? 0.24 : 0.044),
          0.583,
          -z - (action.site === "table" ? 0 : 0.114),
        ),
        u,
      );
      yaw = turn(yaw, az, u);
      angle = lerp(angle, water ? 0.215 : 0.32, u);
      length = lerp(length, water ? 0.935 : 1.22, u);
    }
  }
  const dinner = globalThis[Symbol.for("HD0.meal.view")];
  const tea = dinner || globalThis[Symbol.for("HD0.tea.view")];
  const visiblePanel = (id) =>
    typeof document !== "undefined" && document.getElementById?.(id)?.hidden === false;
  const air = globalThis[Symbol.for("HD0.climate.view")];
  const clothes = globalThis[Symbol.for("HD0.laundry.view")];
  const mealPanel =
    (air || clothes || dinner || globalThis[Symbol.for("HD0.plants.view")]) &&
    visiblePanel("roomThings");
  const mealInspector =
    (air || clothes || dinner || globalThis[Symbol.for("HD0.plants.view")]) &&
    visiblePanel("rhythmLab");
  let tableShot = 0;
  if (tea && view.mode === 0 && !view.manual) {
    // Track the kettle and the hand-off; no cuts in first person or free flight.
    const kitchen = smooth((tea.z - 4.98) / (dinner ? 0.61 : 0.8));
    const near =
      tea.p === "offer" || tea.p === "carry" ? 1 : tea.p === "sit" ? 1 - smooth(tea.t / 1.05) : 0;
    const hand =
      near * smooth(1 - Math.hypot(tea.x - 1.935, tea.z - (tea.slot ? 2.524 : 1.604)) / 0.96);
    if (dinner?.sink) {
      const dish = dinner;
      const atSink = smooth((dish.z - 4.86) / 0.74);
      const atSofa = smooth((3.48 - dish.z) / 0.61) * smooth((2.97 - dish.x) / 0.54);
      const up = smooth((dish.level - 1.44) / 0.56);
      const work = smooth(1 - Math.abs(dish.x - 1.919) / 0.32);
      if (atSofa > 0) {
        focus.lerp(V(2.066, 0.65, -dish.z), atSofa);
        angle = lerp(angle, 0.28 + 0.16 * work, atSofa);
        yaw = turn(yaw, dish.slot ? 2.55 : 0.68, atSofa);
        length = lerp(length, (cam.aspect < 1.15 ? 1.71 : 1.53) - 0.39 * work, atSofa);
      }
      if (atSink > 0) {
        focus.lerp(V(3.38, lerp(0.587, 0.984, up), lerp(-5.917, -6.169, up)), atSink);
        // Keep the eye on the room side of the 6.124 m cabinet, below the shelf.
        yaw = turn(yaw, lerp(-2.29, -1.93, up), atSink);
        angle = lerp(angle, lerp(0.292, 0.474, up), atSink);
        length = lerp(
          length,
          lerp(cam.aspect < 1.15 ? 2.12 : 1.81, cam.aspect < 1.15 ? 1.28 : 1.05, up),
          atSink,
        );
      }
    } else if (kitchen && dinner) {
      // Reveal the two planted feet for both transitions. Only move in
      // for hand work after the last step; leave manual camera modes alone.
      const high =
        smooth((dinner.level - 1.52) / 0.48) *
        (dinner.stage === "rest"
          ? 1 - smooth(dinner.park / 1.17)
          : dinner.stage === "down"
            ? 0
            : 1);
      focus.lerp(V(4.12, lerp(0.596, 0.981, high), lerp(-5.893, -6.124, high)), kitchen);
      yaw = turn(yaw, lerp(-1.245, -1.598, high), kitchen);
      angle = lerp(angle, lerp(0.152, 0.456, high), kitchen);
      length = lerp(
        length,
        lerp(cam.aspect < 1.15 ? 2.2 : 1.9, cam.aspect < 1.15 ? 1.34 : 1.06, high),
        kitchen,
      );
    } else if (kitchen) {
      focus.lerp(V(3.469, 0.641, -5.971), kitchen);
      yaw = turn(yaw, -1.527, kitchen);
      angle = lerp(angle, 0.245, kitchen);
      length = lerp(length, cam.aspect < 1.15 ? 1.21 : 0.835, kitchen);
    }
    if (tea.p === "eat") {
      const k = smooth(tea.t / 0.98);
      tableShot = k;
      focus.lerp(V(2.228, 0.656, -2.07), k);
      angle = lerp(angle, 0.19, k);
      yaw = turn(yaw, 1.41, k);
      length = lerp(length, cam.aspect < 1.25 ? 1.61 : 1.08, k);
    }
    if (tea.p === "sip") {
      const k = smooth(tea.t / 1.14) * (1 - smooth((tea.t - 3.94) / 1.04));
      focus.lerp(V(2.245, 0.665, -2.057), k);
      angle = lerp(angle, 0.127, k);
      length = lerp(length, cam.aspect < 1.25 ? 1.58 : 1.17, k);
    }
    if (hand) {
      focus.lerp(V(2.126, 0.623, tea.slot ? -2.441 : -1.681), hand);
      yaw = turn(yaw, tea.slot ? 2.94 : 0.23, hand);
      angle = lerp(angle, 0.195, hand);
      length = lerp(length, cam.aspect < 1.15 ? 1.47 : 1.03, hand);
    }
  }
  if (clothes && view.mode === 0 && !view.manual) {
    const { at, x, z, slot, height, phase } = clothes;
    const lift = smooth((height - 0.537) / 1.374);
    // Frame the selected clip pair, not the height of the fixed ceiling rail.
    const shot = at.startsWith("Line")
      ? [
          6.651,
          0.384 + lift * 0.672,
          -slot,
          0.57,
          0.204 - 0.19 * lift,
          1.053 + 1.31 * lift,
          6.511,
          slot,
        ]
      : {
          RailBath: [1.5, 0.797, -4.693, -0.636, 0.181, 1.177, 1.5, 4.936],
          BathRug: [1.032, 0.345, -5.38, -2.665, 0.474, 1.11, 1.255, 5.385],
          RailKitchen:
            phase === "work"
              ? [3.754, 0.834, -6.126, 1.74, 0.78, 0.903, 3.719, 5.895]
              : [3.835, 0.747, -6.057, 2.014, 0.604, 1.201, 3.719, 5.895],
          TubBath: [0.699, 0.594, -5.001, -0.58, 0.385, 1.012, 0.868, 5.008],
          TubKitchen: [3.36, 0.598, -5.902, 1.626, 0.316, 1.026, 3.366, 5.73],
        }[at];
    if (shot && phase !== "away") {
      const [cx, cy, cz, heading, el, zoom, px, pz] = shot;
      const k = 1 - smooth((Math.hypot(x - px, z - pz) - 0.126) / 0.714);
      focus.lerp(V(cx, cy, cz), k);
      yaw = turn(yaw, heading, k);
      angle = lerp(angle, el, k);
      length = lerp(length, zoom * Math.max(1, 1.18 / cam.aspect), k);
    }
  }
  const plant = globalThis[Symbol.for("HD0.plants.view")];
  if (plant && view.mode === 0 && !view.manual) {
    const { x, z, phase, id } = plant;
    const can = ["lift", "park", "fetch", "return"].includes(phase);
    const tap = ["tap", "fill"].includes(phase);
    const mark = can
      ? [6.44, 0.212, -0.54, 1.07, 0.26, 1.03, 0.78]
      : tap
        ? [3.33, 0.63, -5.79, 1.55, 0.32, 0.99, 5.68]
        : {
            living: [0.779, 0.601, -0.54, 0.22, 0.343, 1.15, 0.593],
            balcony: [6.76, 0.429, -0.668, -1.65, 0.26, 1.06, 0.926],
            shelf: [0.45, 1.013, -3.554, -2.75, 0.1, 1.852, 3.496],
            desk: [3.372, 0.687, -0.702, 2.28, 0.291, 1.13, 0.942],
          }[id];
    const [fx, fy, fz, a, el, d, goalZ] = mark;
    const gap = Math.hypot(x - fx, z - goalZ);
    const k = phase === "away" ? 0 : 1 - smooth((gap - 0.28) / 0.79);
    focus.lerp(V(fx, fy, fz), k);
    yaw = turn(yaw, a, k);
    angle = lerp(angle, el, k);
    length = lerp(length, d * Math.max(1, 1.28 / cam.aspect), k);
  }
  if (air && view.mode === 0 && !view.manual) {
    const k = air.unit ? 1 : 1 - smooth((Math.hypot(air.x - 2.535, air.z - 4.006) - 0.125) / 0.65);
    focus.lerp(air.unit ? V(0.17, 2.34, -3.4) : V(2.432, 0.621, -4.006), k);
    yaw = turn(yaw, air.unit ? -1.98 : -2.784, k);
    angle = lerp(angle, air.unit ? -0.12 : 0.134, k);
    length = lerp(length, (air.unit ? 1.23 : 1.096) * Math.max(1, 1.18 / cam.aspect), k);
  }
  const forward = V(
    Math.sin(yaw) * Math.cos(angle),
    -Math.sin(angle),
    Math.cos(yaw) * Math.cos(angle),
  );
  cam.near = 0.013;
  if (view.mode === 2) {
    cam.position.copy(view.pos);
    cam.lookAt(cam.position.clone().add(forward));
  } else if (view.mode === 1) {
    cam.position.copy(focus);
    cam.lookAt(cam.position.clone().add(forward));
  } else {
    // Do not steer the camera up, zoom in, or change the chosen orbit when it
    // passes furniture. Slice occluding foreground at its near side instead.
    focus.add(view.pan);
    const target = focus.clone().addScaledVector(forward, -length);
    // Cut to the second pair of hands rather than flying through the kitchen.
    const cut = (!!dinner?.cut || !!air?.unit) && !view.manual;
    cam.position.lerp(
      target,
      first || cut !== !!view.dishCut || view.dayCut || view.manual ? 1 : 1 - Math.exp(-dt * 13),
    );
    view.dishCut = cut;
    let dir = cam.position.clone().sub(focus),
      actual = dir.length();
    if (actual < 0.05) {
      cam.position.copy(target);
      dir = target.clone().sub(focus);
      actual = length;
    }
    const free = terrain
      ? terrainRange(terrain, focus, dir.normalize(), actual)
      : range(focus, dir.normalize(), actual);
    if (free < actual - 0.005) cam.near = Math.max(0.013, actual - Math.max(0.29, free - 0.05));
    if (seatShot && !view.manual) cam.near = Math.min(cam.near, Math.max(0.013, actual - 0.94));
    // The low book focus intersects the coffee table: it is the visible
    // foreground, not a wall. Keep the entire tabletop in the seated shot.
    if (
      !view.manual &&
      ((readingShot && globalThis[Symbol.for("HD0.paper.view")]?.seat > 0.97) || view.daySide)
    )
      cam.near = 0.013;
    cam.lookAt(focus);
  }
  cam.fov = view.mode === 1 ? view.fov : cam.aspect < 1.26 ? 61 : 49;
  if (
    (dinner || plant || clothes || air) &&
    !view.manual &&
    view.mode === 0 &&
    (mealPanel || mealInspector) &&
    innerWidth >= 920
  ) {
    // Fit both faces and bowls in the clear strip between the two docks.
    const right = mealPanel ? 424 : 0,
      left = mealInspector ? 325 : 0;
    const gap = Math.max(315, innerWidth - left - right);
    const widen = Math.max(1, (innerHeight * (0.83 + tableShot * 0.43)) / gap);
    cam.fov = Math.min(
      90,
      (360 / Math.PI) * Math.atan(Math.tan((cam.fov * Math.PI) / 360) * widen),
    );
    cam.setViewOffset(innerWidth, innerHeight, (right - left) * 0.5, 0, innerWidth, innerHeight);
  } else if (view.mode === 0 && readingShot?.wide > 0.001) {
    const side = innerWidth >= 980 && innerHeight >= 565;
    cam.setViewOffset(
      innerWidth,
      innerHeight,
      side ? innerWidth * 0.21 * readingShot.wide : 0,
      side ? 0 : innerHeight * 0.195 * readingShot.wide,
      innerWidth,
      innerHeight,
    );
  } else if (
    (seatShot || action?.site) &&
    view.mode === 0 &&
    !view.manual &&
    globalThis[Symbol.for("HD0.personal.view")] != null
  ) {
    const small = innerWidth <= 820 && cam.aspect < 1.16;
    cam.setViewOffset(
      innerWidth,
      innerHeight,
      small ? 0 : Math.min(190, innerWidth * (action?.site ? 0.215 : 0.16)),
      small ? innerHeight * 0.18 : 0,
      innerWidth,
      innerHeight,
    );
  } else if (cam.view?.enabled) cam.clearViewOffset();
  globalThis[Symbol.for("HD0.objects.camera")] = cam;
  finishView(cam, globalThis[Symbol.for("HD0.objects.view")], dt);
}
function finishView(cam, objectView, dt) {
  if (typeof objectView === "string" && objectView.startsWith("shelf:")) {
    objectTarget = null;
    if (cam.view?.enabled) cam.clearViewOffset();
    const [at, eye, fov] = {
      sofa: [[2.362, 0.599, -2.041], [1.008, 0.916, -1.85], 42],
      fridge: [[2.815, 0.802, -6.18], [3.075, 0.989, -5.014], 73],
      fridge0: [[2.742, 0.677, -6.18], [2.742, 0.677, -5.965], 64],
      fridge1: [[2.89, 0.626, -6.18], [2.89, 0.626, -5.965], 64],
      reality: [[9.4, 1.3, -2.26], [4.846, 1.254, -1.09], 57],
      interior: [[4.84, 0.79, -1.98], [1.02, 1.72, -2.74], 72],
      bedsideWindow: [[5.24, 0.925, -2.06], [2.42, 1.48, -2.28], 64],
      "ac-unit": [[0.17, 2.343, -3.4], [1.453, 2.143, -2.977], 45],
      "ac-panel": [[2.267, 0.669, -4.006], [2.884, 0.735, -3.758], 37],
      "linen-line": [[6.751, 1.777, -1.88], [5.848, 1.623, -1.88], 88],
      "linen-shirt": [[1.5, .52, -4.576], [1.712, .655, -5.566], 44],
      "linen-towel": [[1.5, 1.058, -4.561], [1.712, 1.106, -5.566], 44],
      "linen-kitchen": [[4.06, 0.667, -6.133], [3.941, 0.731, -5.469], 44],
      "linen-mat": [[0.77, 0.004, -5.4], [1.314, 0.824, -5.2], 57],
      "plant-living": [[0.54, 0.841, -0.56], [1.659, 1.208, -1.65], 54],
      "plant-balcony": [[6.685, 0.388, -0.458], [6.108, 0.754, -1.59], 58],
      "plant-shelf": [[0.19, 1.502, -3.59], [1.005, 1.645, -3.285], 48],
      "plant-desk": [[3.397, 0.775, -0.418], [3.21, 0.987, -0.751], 41],
      mealBench: [[4.12, 0.587, -6.061], [4.45, 1.17, -4.66], 57],
      teaBench: [[3.47, 0.612, -6.02], [3.59, 0.854, -5.41], 51],
      counterLight: [[3.53, 1.175, -6.51], [3.71, 1.048, -5.518], 55],
      readingLamp: [[2.47, 0.839, -1.316], [0.905, 1.13, -2.083], 56],
      entryLights: [[5.59, 1.1, -5.38], [5.26, 1.1, -5.38], 36],
      bathLight: [[2.41, 1.15, -5.68], [2.768, 1.15, -5.68], 33],
      balconyLight: [[6.59, 1.33, -2.158], [6.16, 1.56, -0.763], 80],
      case: [[0.19, 0.93, -3.395], [1.74, 1.022, -3.33], 66],
      pile: [[0.19, 0.52, -3.57], [0.93, 0.655, -3.54], 45],
      frame: [[0.14, 0.9, -3.111], [0.79, 0.94, -3.11], 34],
      drawer: [[0.344, 0.181, -3.557], [1.085, 0.836, -3.425], 44],
      lit: [[1.287, 0.454, -1.948], [0.856, 0.692, -1.634], 37],
      jar: [[0.124, 1.234, -3.735], [0.56, 1.353, -3.669], 33],
      box: [[0.17, 1.24, -3.612], [0.628, 1.302, -3.608], 33],
      sofaBooks: [[2.38,0.43,-2.1],[1.48,1.34,-2.36],48],
      bedBooks: [[3.65, 0.459, -4.15], [3.23, 1.13, -3.55], 42],
      tableBooks: [[1.398, 0.414, -2.035], [2.24, 1.49, -1.78], 49],
    }[objectView.slice(6)] || [[0.19, 0.93, -3.39], [1.74, 1.02, -3.33], 66];
    if (objectView === "shelf:sofa") {
      const room = globalThis[Symbol.for("HD0.objects.scene")];
      const bias = room?.sofa?.userData.framing || 0;
      at[2] += 0.087 * bias;
      eye[2] += 0.087 * bias;
    }
    const small = innerWidth <= 820 && cam.aspect < 1.16;
    cam.near = 0.013;
    // Leave a clear strip between the pinned clock on the left and
    // household panel on the right. Frame the selected slip, not the gap.
    const clock =
      (objectView === "shelf:reality" ||
        objectView === "shelf:interior" ||
        objectView === "shelf:bedsideWindow" ||
        objectView.startsWith("shelf:fridge") ||
        objectView.startsWith("shelf:ac-") ||
        objectView.startsWith("shelf:linen-") ||
        objectView === "shelf:mealBench") &&
      typeof document !== "undefined" &&
      document.getElementById?.("rhythmLab")?.hidden === false;
    const narrow =
      clock && !small ? Math.max(1, (0.52 * innerHeight) / Math.max(240, innerWidth - 760)) : 1;
    const strip = innerWidth - (clock ? 755 : 418);
    const linenWidth = (1.69 * innerHeight) / Math.max(275, strip);
    const d = small
      ? 1.87
      : objectView === "shelf:ac-unit"
        ? Math.max(narrow, (0.916 * innerHeight) / Math.max(260, strip))
        : objectView === "shelf:linen-line"
          ? Math.max(narrow, linenWidth / (2 * Math.tan((fov * Math.PI) / 360)))
          : narrow;
    cam.fov = Math.min(100, (2 * Math.atan(Math.tan((fov * Math.PI) / 360) * d) * 180) / Math.PI);
    cam.position.set(...eye);
    cam.lookAt(...at);
    cam.setViewOffset(
      innerWidth,
      innerHeight,
      small
        ? 0
        : clock
          ? objectView === "shelf:reality" ||
            objectView === "shelf:interior" ||
            objectView === "shelf:bedsideWindow"
            ? -Math.min(62, innerWidth * 0.05)
            : 40
          : Math.min(185, innerWidth * 0.17),
      small ? innerHeight * 0.219 : 0,
      innerWidth,
      innerHeight,
    );
  } else if (objectView === "vinyl") {
    objectTarget = null;
    if (cam.view?.enabled) cam.clearViewOffset();
    cam.near = 0.02;
    const small = innerWidth <= 820 && cam.aspect < 1.16;
    // Fit the entire stereo pair in the strip not covered by the controls.
    const strip = small ? innerWidth : innerWidth - 355;
    const width = 2.12;
    const d = Math.max(1.61, Math.min(2.3, (width * innerHeight) / Math.max(strip, 340)));
    cam.fov = Math.max(
      48,
      Math.min(76, (2 * Math.atan((width * innerHeight) / (2 * d * strip)) * 180) / Math.PI),
    );
    cam.position.set(0.22 + d * 0.858, 0.436 + d * 0.512, -1.94);
    cam.lookAt(0.22, 0.436, -2.0);
    if (small)
      cam.setViewOffset(innerWidth, innerHeight, 0, innerHeight * 0.187, innerWidth, innerHeight);
    else
      cam.setViewOffset(
        innerWidth,
        innerHeight,
        Math.min(174, innerWidth * 0.154),
        0,
        innerWidth,
        innerHeight,
      );
  } else if (objectView) {
    if (cam.view?.enabled) cam.clearViewOffset();
    cam.near = 0.013;
    cam.fov = cam.aspect < 1.25 ? 64 : 51;
    // Only the opt-in bedside shot follows a handoff. Leave the user's
    // orbit, zoom and free camera intact. Keep both faces left of the panel.
    const p = globalThis[Symbol.for("HD0.objects.scene")]?.cup?.position;
    const next = V(3.89, 0.695, -3.73);
    if (p && p.z > -3.94 && p.z < -2.35 && p.x > 2.5 && p.x < 4.07) {
      const k = smooth((p.z + 3.94) / 0.69);
      next.lerp(V(3.59, 0.65, Math.min(-2.75, p.z + 0.2)), k);
    }
    if (!objectTarget) objectTarget = next;
    objectTarget.lerp(next, 1 - Math.exp(-dt * 6.2));
    cam.position.set(2.6, 1.125, -3.18);
    cam.lookAt(objectTarget);
  } else objectTarget = null;
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld();
}
export function truck(view, cam, dx, dy, zoom) {
  const scale =
    (2 * Math.tan((cam.fov * Math.PI) / 360) * (view.mode === 2 ? 1 : zoom)) /
    Math.max(100, innerHeight);
  const delta = V(-dx * scale, dy * scale, 0).applyQuaternion(cam.quaternion);
  if (view.mode === 2) view.pos.add(delta);
  else if (!view.mode) {
    // During a scroll-out the displayed lens is still closer than requested.
    const distance = view.stable && view.anchor
      ? Math.min(zoom, cam.position.distanceTo(view.anchor.clone().add(view.pan))) : zoom;
    if (!panRoom(view, delta, zoom)) view.pan.add(delta);
    if (view.stable) limitPan(cam, view.pan, distance);
  }
}
export function fly(view, keys, cam, dt) {
  const code = (a, b) => Number(keys.has(a) || keys.has(b));
  const accel = keys.has("ShiftLeft") || keys.has("ShiftRight") ? 3.3 : 1.35;
  const delta = V(
    code("KeyD", "ArrowRight") - code("KeyA", "ArrowLeft"),
    0,
    code("KeyS", "ArrowDown") - code("KeyW", "ArrowUp"),
  ).applyQuaternion(cam.quaternion);
  delta.y += Number(keys.has("Space")) - Number(keys.has("KeyQ"));
  view.pos.addScaledVector(delta.normalize(), dt * accel);
}
