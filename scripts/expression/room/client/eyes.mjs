import { gazeSpot } from "../rig/attention.ts";
import { mosaic } from "./eye-projection.mjs";

const width = 448, height = 288;
const approved = new WeakMap();
const restricted = /book|paper|page|mirror|screen|monitor|webcam|display|memo|poster|daily\.(tv|desk)/i;

// Register only the static world and avatar maps, before mounting interactive
// props. Neither a matching filename nor a new texture on a familiar mesh
// authorizes a page, video, canvas, render target or other user-supplied image.
export function bindEyeAssets(env) {
  if (approved.has(env)) return;
  const maps = { textures:new WeakMap(), shaders:new WeakSet(), surfaces:new WeakSet(), decals:new WeakSet() };
  function register(material) {
    for (const m of [].concat(material)) {
      if (!m) continue;
      maps.shaders.add(m.onBeforeCompile);
      const t = m?.map;
      if (t?.isTexture && !restricted.test(m.name))
        maps.textures.set(t, { source:t.source, image:t.image, src:t.image?.src });
    }
  }
  env.hd0.all.traverse(o => {
    if (o.material) maps.surfaces.add(o.material);
    register(o.material);
  });
  for (const o of env.scene.children)
    if (o.material?.map?.isCanvasTexture && o.material.transparent && !o.material.depthWrite)
      maps.decals.add(o);
  for (const part of env.assets)
    for (const skin of part.skin) register(skin.mat);
  for (const pack of [env.assets.partner, env.assets.player])
    for (const part of pack?.parts ?? []) register(part.material);
  approved.set(env, maps);
}

function safeMaterial(m, maps) {
  if (!m || restricted.test(m.name) ||
      !(m.isMeshBasicMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial ||
        m.isMeshStandardMaterial || m.isLineBasicMaterial || m.isPointsMaterial)) return false;
  if (!maps.shaders.has(m.onBeforeCompile) &&
      !(maps.surfaces.has(m) && m.customProgramCacheKey().endsWith("/hd0-daylight-v1"))) return false;
  for (const [key, t] of Object.entries(m)) {
    if (!t?.isTexture) continue;
    if (t.isVideoTexture || t.image instanceof HTMLVideoElement) throw Error("private");
    const bound = maps.textures.get(t);
    if ((key !== "map" && key !== "emissiveMap") || t.isCanvasTexture ||
        t.isRenderTargetTexture || !bound || t.source !== bound.source) return false;
    if (t.image instanceof HTMLImageElement) {
      // TextureLoader may complete after setup. No canvas/data URL is a room
      // texture. The portable loader uses blob URLs for its packed atlas.
      if (!t.image.complete || !/^(blob:|https?:.*\/tex\/)/.test(t.image.src)) return false;
      bound.image ??= t.image;
      bound.src ??= t.image.src;
      if (t.image.src !== bound.src) return false;
    } else if (!(t.image instanceof ImageBitmap)) return false;
    if (bound.image !== t.image) return false;
  }
  return true;
}

// HD0's logical slot stays available when its display skin is a partner
// adapter. The bind inverse removes the rest basis of a non-neutral skeleton.
function headPose(T, actor) {
  const bone = actor.B.Head;
  const bind = actor.skeleton.boneInverses[actor.skeleton.bones.indexOf(bone)];
  const q = bone.getWorldQuaternion(new T.Quaternion()).multiply(
    new T.Quaternion().setFromRotationMatrix(new T.Matrix4().extractRotation(bind)),
  );
  const pos = bone.getWorldPosition(new T.Vector3());
  // Centre of the HD0 face's eyelid morph in the motion frame (metres).
  pos.add(new T.Vector3(0, 0.033, 0.042).applyQuaternion(q));
  return { pos, q };
}

function lens(T, actors, ticket) {
  const { pos, q } = headPose(T, actors[1]);
  const forward = new T.Vector3(0, 0, 1).applyQuaternion(q);
  const camera = new T.PerspectiveCamera(ticket.action === "inspect" ? 37 : 64,
    width / height, 0.009, 1600);
  camera.position.copy(pos);
  camera.up.set(0, 1, 0).applyQuaternion(q);
  const target = ticket.target;
  const point = target === "visitor" ? headPose(T, actors[0]).pos : gazeSpot(target);
  if (point && ticket.action !== "observe") {
    const delta = point.sub(pos);
    // The animated neck has already turned. Only a small residual eye
    // movement is possible; never swing a detached camera behind her.
    if (delta.length() < 0.105 || delta.angleTo(forward) > 0.52) return null;
    forward.copy(delta.normalize());
  } else if (target && target !== "left" && target !== "right" && !point) return null;
  if (![...pos.toArray(), ...forward.toArray()].every(Number.isFinite)) return null;
  camera.lookAt(pos.clone().add(forward));
  return camera;
}

// Synchronous and strictly offscreen. The player camera, DOM, overlay and
// canvas are never inputs. An opaque replacement keeps sensitive geometry
// in the depth test, rather than exposing whatever lies behind a screen.
function render(T, env, rig, camera, maps, s, ticket) {
  const { r, scene } = env;
  const old = r.getRenderTarget(), face = r.getActiveCubeFace(), level = r.getActiveMipmapLevel();
  const buffer = new T.WebGLRenderTarget(width, height, {
    colorSpace:T.SRGBColorSpace, depthTexture:new T.DepthTexture(width, height, T.UnsignedIntType),
  });
  const blank = new T.MeshBasicMaterial({ color:0x313946, side:T.DoubleSide });
  const shell = env.hd0.all[Symbol.for("HD0.orbit.shell")];
  const mask = shell?.mask;
  const restore = [];
  function set(o, key, value) {
    const prior = o[key];
    if (prior === value) return;
    restore.push(() => { o[key] = prior; });
    o[key] = value;
  }
  function protect(o, privateGroup = false) {
    if (!o.visible) return;
    const sensitive = privateGroup || restricted.test(o.name);
    if (o.isLight && o.map) throw Error("private");
    if (o.material) {
      if (o.onBeforeRender !== T.Object3D.prototype.onBeforeRender ||
          o.onAfterRender !== T.Object3D.prototype.onAfterRender) throw Error("private");
      if (o.isSprite || o.name === "HD0.sky") set(o, "visible", false);
      else if (sensitive || ![].concat(o.material).every(m => safeMaterial(m, maps))) {
        if (!o.isMesh) throw Error("private");
        // Unnamed static contact-shadow decals are non-occluding.
        if (maps.decals.has(o)) set(o, "visible", false);
        else set(o, "material", blank);
      }
    }
    for (const child of o.children) protect(child, sensitive);
  }
  try {
    // Reinstate walls removed for a high or exterior player orbit, and the
    // visitor removed for player POV. Never reveal the hidden reference rig.
    shell?.apply(0);
    const pair = rig.pickActors ?? rig.actors;
    set(pair[0].base, "visible", true);
    if (pair[1].base !== rig.actors[1].base) set(rig.actors[1].base, "visible", false);
    set(pair[1].base, "visible", true);
    protect(scene);
    set(pair[1].base, "visible", false);
    set(r, "autoClear", true);
    set(r, "autoClearColor", true);
    set(r, "autoClearDepth", true);
    r.setRenderTarget(buffer);
    r.render(scene, camera);
    return mosaic({ T, env, rig, pair, s, camera, buffer, set, ticket });
  } finally {
    for (const undo of restore.reverse()) undo();
    shell?.apply(mask);
    r.setRenderTarget(old, face, level);
    blank.dispose();
    buffer.dispose();
  }
}

// Check the same privacy boundary when advertising the lens and at exposure.
export function lensBlock(env, active, s) {
  if (document.hidden) return "hidden";
  if (!approved.has(env) || !active?.rig || !s || env.r.xr?.isPresenting ||
      env.r.getContext().isContextLost()) return "unavailable";
  const privateActivity = id => ["sleep", "shower", "wash"].includes(id);
  if (globalThis[Symbol.for("HD0.daily.local-tab")]?.video ||
      env.scene.environment || env.scene.overrideMaterial || !env.scene.background?.isColor ||
      s.rehearsal || s.house?.local || privateActivity(s.residentWork?.id) ||
      privateActivity(s.house?.dwelling?.active?.[0]) || privateActivity(s.daily?.id) ||
      s.night?.slots?.some((slot, i) => slot?.id === "wash" || (i === 1 && slot?.id === "sleep")))
    return "private";
}

export function captureEyes({ T, env, active, s }, ticket) {
  try {
    const reason = lensBlock(env, active, s);
    if (reason) return { reason };
    if (!["observe", "lookAround", "lookAt", "inspect"].includes(ticket?.action))
      return { reason:"unavailable" };
    const maps = approved.get(env);
    const camera = lens(T, active.rig.actors, ticket);
    if (!camera) return { reason:"outside" };
    return render(T, env, active.rig, camera, maps, s, ticket);
  } catch (error) {
    return { reason:error?.message === "private" ? "private" : "unavailable" };
  }
}
