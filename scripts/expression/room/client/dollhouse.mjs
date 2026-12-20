import * as T from "three";

// HD0 adapter. Its exporter batches unrelated objects by material: hiding
// M_Concrete wholesale would also remove the slab and the opposite wall.
// Only the draw list changes. Vertex, skin, light, collision and prop data
// retain their identities. All measurements are in room metres (Z negative).
const ROOF = 1,
  WEST = 2,
  ENTRY = 4,
  GLASS = 8,
  TERRACE = 16,
  END = 32;
const BATH = 64,
  SLIDER = 128,
  WARDROBE = 256,
  EAST = 512;
const panels =
  /^(Concrete|FrameBlack|Aluminium|BlackGlass|Stainless|Curtain|PaintGrey|PaintWhite|Steel|LED|LEDSoft|BulbGlow|GlassFrost|PlasticGrey|PlasticWhite|Plaster|Oak|LinenGrey|LinenRust)$/;
function section(name, lo, hi) {
  if (lo.x >= 0.34 && hi.x <= 2.251 && lo.z >= -4.401 && hi.z <= -3.77 && name !== "Plaster") return WARDROBE;
  if (lo.x > 1.22 && hi.x <= 1.78 && hi.z <= -4.495 && lo.z > -4.65 && hi.y < 1.36) return BATH;
  if (hi.y <= 0.06) return 0;
  if (lo.x > 6.65 && lo.y > 1.95 && (name === "Steel" || name === "Stainless")) return ROOF;
  if (name === "Aluminium" && lo.x > 5.62 && hi.x < 5.8) return TERRACE;
  if (name === "Curtain") return hi.z < -0.27 ? TERRACE : GLASS;
  if (name === "Concrete") {
    if (lo.y >= 2.39) return ROOF;
    if (hi.x <= 0.001) return WEST;
    if (lo.x >= 5.79 && hi.z <= -4.48) return END;
    if (lo.x >= 5.59 && hi.z >= -4.41) return EAST;
    if (hi.z <= -6.79) return ENTRY;
  }
  if (name === "FrameBlack") {
    if (lo.y > 2.25 && hi.z < -0.1 && hi.x < 5.55) return ROOF;
    if (hi.z <= -6.79) return ENTRY;
    if (lo.z >= -0.031) return GLASS;
    if (lo.x >= 5.59 && lo.z >= -4.41) return TERRACE;
  }
  if (name === "Plaster") return lo.x < 2.28 || lo.z >= -4.501 ? BATH : SLIDER;
  if (lo.x >= 2.21 && hi.x <= 2.42 && hi.z <= -4.49) return SLIDER;
  if (lo.y >= 2.32 && (name !== "FrameBlack" || (hi.z < -0.06 && hi.x < 5.6))) return ROOF;
  if (name === "PaintGrey" && lo.x >= 6.98 && hi.z < -4.27) return END;
  if (name === "PaintWhite" && lo.x >= 5.79 && hi.z <= -4.39) return END;
  return 0;
}

function batch(mesh) {
  // Some interactive parts (e.g. books) already left their source mesh.
  // The original *index*, not all positions, defines the remaining faces.
  // Keep triangle slots stable: the circuit switcher uses geometry.groups.
  const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  const name = material?.name?.slice(2),
    door = mesh.userData.fixture === "Door";
  if (!door && (!material?.name?.startsWith("M_") || !panels.test(name))) return;
  const g = mesh.geometry,
    p = g.attributes.position,
    original = g.index;
  const n = original ? original.count : p.count;
  if (!n || n % 3) return;
  const low = new T.Vector3(),
    high = new T.Vector3(),
    point = new T.Vector3();
  const slots = new Map();
  function vertex(i) {
    return original ? original.getX(i) : i;
  }
  let flags = 0;
  for (let i = 0; i < n; i += 3) {
    low.fromBufferAttribute(p, vertex(i));
    high.copy(low);
    for (let j = 1; j < 3; j++) {
      point.fromBufferAttribute(p, vertex(i + j));
      low.min(point);
      high.max(point);
    }
    const bit = door ? ENTRY : section(name, low, high);
    if (!bit) continue;
    flags |= bit;
    if (!slots.has(bit)) slots.set(bit, []);
    slots.get(bit).push(i);
  }
  if (!flags) return;
  const indices = p.count > 65535 ? new Uint32Array(n) : new Uint16Array(n);
  for (let i = 0; i < n; i++) indices[i] = vertex(i);
  const index = new T.BufferAttribute(indices, 1).setUsage(T.DynamicDrawUsage);
  let previous = 0;
  return (mask) => {
    mask &= flags;
    if (previous === mask) return;
    for (const [bit, list] of slots) {
      if (!((previous ^ mask) & bit)) continue;
      for (const i of list) {
        // Zero area, so the hidden triangle is also absent from ray picking.
        indices[i + 1] = mask & bit ? indices[i] : vertex(i + 1);
        indices[i + 2] = mask & bit ? indices[i] : vertex(i + 2);
      }
    }
    previous = mask;
    index.needsUpdate = true;
    g.setIndex(mask ? index : original);
  };
}
// Derive a rotation-independent fit from a cylinder enclosing the apartment
// and balcony. Orbiting a corner must not make the zoom breathe in and out.
const centre = new T.Vector3(3.55, 0.62, -3.425);
const radius = Math.hypot(3.75, 3.575),
  halfHeight = 1.94;
export function fitDistance(cam, slope) {
  const vertical = (Math.tan((cam.fov * Math.PI) / 360) / cam.zoom) * 0.91;
  const horizontal = vertical * cam.aspect;
  const s = Math.abs(slope),
    c = Math.sqrt(Math.max(0, 1 - s * s));
  return Math.max(
    radius * Math.hypot(c, 1 / horizontal) + halfHeight * s,
    radius * (c + s / vertical) + halfHeight * Math.abs(s - c / vertical),
    radius * Math.abs(c - s / vertical) + halfHeight * (s + c / vertical),
  );
}

// Use the whole lens, not a single pixel in the middle. A ray against
// expanded boxes is a conservative swept sphere. We retract the *clip*
// plane, not the physical orbit, so crossing a chair cannot throw the
// camera across the bed. Never let it trim either actor (protectActors).
const ray = new T.Ray(),
  hit = new T.Vector3(),
  bounds = new T.Box3();
function blockers(floor) {
  const end = new T.Box3(new T.Vector3(5.79, -0.45, -4.65), new T.Vector3(7.3, 2.85, -4.5));
  const walls = [{ box: end, bit: END }],
    furniture = [];
  for (const [x, z, X, Z, name, , h] of floor?.boxes ?? []) {
    const bit =
      name === "卫浴横墙" ? BATH : /^卫浴(北门框|移门)/.test(name) ? SLIDER : name === "衣柜" ? WARDROBE : 0;
    if (!bit && (h >= 2.35 || h < 0.55 || /玻璃|花盆|纸架|毛巾架|灯|伞架|靠垫/.test(name))) continue;
    // The gap above the desktop is air; the monitor, not the entire
    // width of the desk, is the tall part of its silhouette.
    if (name === "电脑桌") {
      furniture.push({
        box: new T.Box3(new T.Vector3(3.8, 0.82, -0.32), new T.Vector3(4.4, 1.18, -0.24)),
        bit,
      });
    }
    const box = new T.Box3(new T.Vector3(x, -0.24, -Z), new T.Vector3(X, name === "电脑桌" ? 0.72 : h, -z));
    (bit ? walls : furniture).push({ box, bit });
  }
  return { walls, furniture };
}
function crossing(o, dir, distance, list, margin, ignoreInside) {
  ray.set(o, dir);
  let depth = distance,
    mask = 0;
  for (const { box, bit } of list) {
    bounds.copy(box).expandByScalar(margin);
    if (ignoreInside && bounds.containsPoint(o)) continue;
    if (!ray.intersectBox(bounds, hit)) continue;
    const d = o.distanceTo(hit);
    if (d >= distance) continue;
    mask |= bit;
    depth = Math.min(depth, d);
  }
  return { depth, mask };
}

function makeSet(room) {
  const scene = room.parent;
  let mask = 0,
    layers;
  // These simple boxes are the corridor scenery outside the entry door.
  // Older running rooms did not give them a name. Never touch stage props.
  const hall =
    scene?.children.filter(
      (m) =>
        m.isMesh &&
        m.geometry?.type === "BoxGeometry" &&
        m.position.z < -7 &&
        m.position.x >= 4 &&
        m.position.x <= 6,
    ) ?? [];
  const visibility = hall.map((m) => m.visible);
  function remount() {
    apply(0);
    layers = undefined;
  }
  function apply(bits) {
    if (!layers) {
      layers = [];
      function add(m) {
        const update = batch(m);
        if (update) layers.push(update);
      }
      room.children.forEach(add);
      // Door leaves move onto a hinge, curtains onto a hot-swappable stage.
      scene?.traverse((m) => {
        if (m.parent !== room && m.userData.fixture === "Door") add(m);
      });
      const cloth = scene?.getObjectByName("HD0.drapery");
      if (cloth) {
        add(cloth);
        if (cloth.parent !== scene) cloth.parent.addEventListener("removed", remount);
      }
    }
    if (mask === bits) return;
    for (const update of layers) update(bits);
    hall.forEach((m, i) => {
      m.visible = visibility[i] && !(bits & (ROOF | ENTRY));
    });
    mask = bits;
  }
  return {
    apply,
    get mask() {
      return mask;
    },
  };
}
const shell = Symbol.for("HD0.orbit.shell");
const memory = Symbol.for("HD0.orbit.dolly");
// A hot replacement keeps the scene, the orbit and its mask cache. Retire
// the previous renderer's card once, including its saved rain/snow layers.
function clearLegacyCover(room) {
  const cache = room?.[shell];
  if (!cache?.matte) return;
  cache.matte(0, 30);
  delete cache.matte;
  const card = room.parent?.getObjectByName("HD0.orbit.matte");
  if (card) {
    card.removeFromParent();
    card.geometry.dispose();
    card.material.dispose();
  }
}
// The city is part of HD0, not a background image. Keep it on the same
// projection as the room. Horizon meshes sit ~1 km from the apartment.
function exterior(room, cam) {
  clearLegacyCover(room);
  cam.far = Math.max(1600, cam.far);
}
export function restoreRoom(view, cam) {
  const old = view[memory];
  old?.set.apply(0);
  const room = view.room ?? globalThis[Symbol.for("HD0.objects.scene")]?.room;
  if (cam && room?.isGroup && room.name === "HD0") exterior(room, cam);
  else clearLegacyCover(old?.room);
  if (old) old.reset = true;
}

// Eye-based thresholds with a dead band: a wall leaves before the lens
// goes through it. It only comes back when the lens is safely indoors.
function cutMask(eye, aim, margin, previous, cam, dir, distance) {
  // Bound the near frustum, not the eye: on ultrawide screens a wall
  // can enter either corner half a metre before it reaches the centre.
  const depth = Math.min(0.54, distance * 0.65);
  const centre = eye.clone().addScaledVector(dir, -depth);
  const extent = (depth * Math.tan((cam.fov * Math.PI) / 360)) / cam.zoom;
  const flat = Math.hypot(dir.x, dir.z) || 1;
  const dx = (extent * (Math.abs(dir.z) * cam.aspect + Math.abs(dir.x * dir.y))) / flat;
  const dz = (extent * (Math.abs(dir.x) * cam.aspect + Math.abs(dir.z * dir.y))) / flat;
  const left = Math.min(eye.x, centre.x - dx),
    right = Math.max(eye.x, centre.x + dx);
  const back = Math.min(eye.z, centre.z - dz),
    front = Math.max(eye.z, centre.z + dz);
  const high = Math.max(eye.y, centre.y + flat * extent);
  let mask = 0;
  function wall(bit, gap) {
    if (gap < margin + (previous & bit ? 0.105 : 0)) mask |= bit;
  }
  wall(ROOF, 2.31 - high);
  wall(WEST, left);
  wall(EAST, Math.min(5.6 - eye.x, Math.max(5.6 - right, back + 4.39)));
  wall(
    WARDROBE,
    Math.max(
      left - 2.25,
      0.35 - right,
      -4.4 - front,
      back + 3.77,
      Math.min(eye.y, centre.y - flat * extent) - 2.3,
    ),
  );
  wall(ENTRY, back + 6.8);
  wall(GLASS, -0.22 - front);
  wall(TERRACE, aim.x < 5.65 ? 5.43 - right : left - 5.8);
  wall(END, back + 4.5);
  wall(BATH, Math.max(left - 2.4, -4.5 - front, back + 4.4));
  wall(SLIDER, Math.max(left - 2.41, 2.25 - right, back + 4.49));
  return mask;
}
// A deliberate pan in the overview has a separate origin. Do not store
// invisible offsets on the close-up orbit to surprise the user on return.
export function panRoom(view, delta, zoom) {
  const state = view[memory];
  if (!state?.wide || state.reset) return false;
  const target = state.wide >= 0.5 ? state.pan : view.pan;
  target.addScaledVector(delta, state.distance / (zoom * Math.max(state.wide, 1 - state.wide)));
  return true;
}

export function orbitRoom(cam, view, floor, dir, requested, dt, first) {
  const room = view.room ?? globalThis[Symbol.for("HD0.objects.scene")]?.room;
  if (!room?.isGroup || room.name !== "HD0") {
    restoreRoom(view);
    return false;
  }
  exterior(room, cam);
  let state = view[memory];
  if (state?.room !== room) {
    restoreRoom(view);
    const set = (room[shell] ??= makeSet(room));
    state = view[memory] = { room, set, reset: true, pan: new T.Vector3() };
  }
  if (floor?.boxes !== state.boxes || !state.blocks) {
    state.boxes = floor?.boxes;
    state.blocks = blockers(floor);
  }
  const snap = first || state.reset,
    t = Math.min(0.08, Math.max(0, dt));
  state.reset = false;
  // Ease only changes in the user's scroll value, not the viewing angles.
  const zoom = (state.zoom =
    snap || Math.abs(requested - state.zoom) < 1e-5
      ? requested
      : T.MathUtils.lerp(state.zoom, requested, 1 - Math.exp(-t * 13)));
  const wide = T.MathUtils.smoothstep(zoom, 3.85, 6.8);
  state.wide = wide;
  if (snap || !wide) state.pan.set(0, 0, 0);
  const aim = cam.position.clone().lerp(centre, wide).addScaledVector(state.pan, wide);
  const length = T.MathUtils.lerp(zoom, fitDistance(cam, dir.y), wide);
  // Looking upwards is allowed, going underneath the apartment is not.
  const dist = dir.y < 0 ? Math.min(length, Math.max(0.12, (aim.y - 0.09) / -dir.y)) : length;
  state.distance = dist;
  const eye = cam.position.copy(aim).addScaledVector(dir, dist);
  const pad = Math.max(0.085, 0.045 * Math.hypot(1, cam.aspect) * Math.tan((cam.fov * Math.PI) / 360));
  let mask = cutMask(eye, aim, pad, state.set.mask, cam, dir, dist);
  const { walls, furniture } = state.blocks;
  const wall = crossing(aim, dir, dist, walls, pad, false);
  if (wide < 0.88) mask |= wall.mask;
  // When the back of the wardrobe is between us and the living room,
  // peel it with the partition, not the open side of the apartment.
  if (wide >= 0.5 && eye.z < -4.48 && eye.x < 2.4) mask |= BATH | WARDROBE | SLIDER;
  if (wide > 0.2) mask |= ROOF;
  state.set.apply(mask);
  const box = crossing(aim, dir, dist, furniture, pad, true);
  const cut = (dist - Math.max(0.23, box.depth)) * (1 - T.MathUtils.smoothstep(wide, 0, 0.55));
  const near = Math.max(0.013, cut);
  state.near =
    snap || near >= state.near || state.near - near < 0.001
      ? near
      : T.MathUtils.lerp(state.near, near, 1 - Math.exp(-t * 12));
  cam.near = Math.min(state.near, Math.max(0.013, dist - 0.23));
  return true;
}
