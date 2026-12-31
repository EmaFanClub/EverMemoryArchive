import * as T from "three";
import { indoorSnapshot } from "../scene/indoor.mjs";
import { curtainMesh } from "./drapery.mjs";

// Project the opening onto actual diffuse surfaces, not a rectangle above
// the floor or a camera-space filter. Coordinates are metres in HD0.
const fragment = [
  "uniform vec4 hdRay;",
  "uniform vec3 hdSky;",
  "uniform vec3 hdSun;",
  "varying vec3 hdAt;",
].join("\n");
const daylight = [
  "float hdD = 5.57 - hdAt.x;",
  "if (hdD>0.0 && hdAt.z > -4.41 && hdAt.z < 0.0 && hdAt.y < 2.46) {",
  "  float hdZ = hdAt.z + hdD*hdRay.x;",
  "  float hdY = hdAt.y + hdD*hdRay.y;",
  "  float hdP = .025 + .048 * hdD;",
  "  float hdEdge = min(min(hdY-.10,2.335-hdY),min(hdZ-hdRay.z,-.18-hdZ));",
  "  float hdLit = smoothstep(-hdP,hdP,hdEdge);",
  "  float hdBar = min(min(abs(hdZ+.6),abs(hdZ+1.602)),abs(hdZ+2.60));",
  "  hdLit *= mix(.24,1.,smoothstep(.012,.053+hdP,hdBar));",
  "  vec3 hdDir = normalize(vec3(1.,hdRay.y,hdRay.x));",
  "  float hdIncidence = max(0.,dot(normal,mat3(viewMatrix)*hdDir));",
  "  float hdFalloff=1.0/(1.+.21*hdD*hdD);",
  "  outgoingLight += diffuseColor.rgb * (hdSky * hdFalloff + hdSun * hdLit * hdIncidence * hdRay.w);",
  "}",
  "#include <opaque_fragment>",
].join("\n");
function shade(m, u) {
  const before = m.onBeforeCompile,
    cache = m.customProgramCacheKey;
  const priorKey = cache.call(m);
  m.customProgramCacheKey = () => priorKey + "/hd0-daylight-v1";
  m.onBeforeCompile = function (shader, renderer) {
    before.call(this, shader, renderer);
    Object.assign(shader.uniforms, u);
    shader.vertexShader =
      "varying vec3 hdAt;\n" +
      shader.vertexShader.replace(
        "#include <project_vertex>",
        "hdAt=(modelMatrix*vec4(transformed,1.0)).xyz;\n#include <project_vertex>",
      );
    shader.fragmentShader =
      fragment + "\n" + shader.fragmentShader.replace("#include <opaque_fragment>", daylight);
  };
  m.needsUpdate = true;
  return () => {
    m.onBeforeCompile = before;
    m.customProgramCacheKey = cache;
    m.needsUpdate = true;
  };
}

// The sky pass owns the absolute intensities and runs after the actor rig.
// Attenuate its fill only during the draw, leaving every user's lamp alone.
// Restore on every draw and unhook on hot replacement or rollback.
function throughGlass(scene) {
  const sky = scene.children.find((m) => m.isHemisphereLight);
  const sun = scene.children.find((m) => m.isDirectionalLight);
  const state = { sky: 1, sun: 1, dispose: () => {} };
  if (!sky || !sun) return state;
  const before = scene.onBeforeRender,
    after = scene.onAfterRender;
  let power;
  function restore() {
    if (power) {
      sky.intensity = power[0];
      sun.intensity = power[1];
      power = null;
    }
  }
  function enter(...args) {
    restore();
    before?.apply(this, args);
    power = [sky.intensity, sun.intensity];
    sky.intensity *= state.sky;
    sun.intensity *= state.sun;
  }
  function leave(...args) {
    restore();
    after?.apply(this, args);
  }
  scene.onBeforeRender = enter;
  scene.onAfterRender = leave;
  state.dispose = () => {
    restore();
    if (scene.onBeforeRender === enter) scene.onBeforeRender = before;
    if (scene.onAfterRender === leave) scene.onAfterRender = after;
  };
  return state;
}
function attach(stage, room) {
  const source = room.children.find((m) => m.material?.name === "M_Curtain");
  const cloth = source && curtainMesh(source);
  const visible = source?.visible;
  if (cloth) {
    source.visible = false;
    stage.add(cloth.mesh);
  }
  const glass = throughGlass(stage.parent);
  const u = {
    hdRay: { value: new T.Vector4() },
    hdSky: { value: new T.Color(0) },
    hdSun: { value: new T.Color(0) },
  };
  const handles = new Map();
  for (const obj of room.children) {
    const m = obj.material;
    if (
      !m?.isMeshLambertMaterial ||
      handles.has(m) ||
      !/^M_(Oak|Walnut|Plaster|Linen|Rug|Knit|Concrete|Fabric|Felt|PaintWhite|Cork|Silk|Paper|Monstera|Pothos)/.test(
        m.name,
      )
    )
      continue;
    handles.set(m, shade(m, u));
  }
  const onRemove = () => {
    stage.removeEventListener("removed", onRemove);
    if (cloth) {
      source.visible = visible;
      stage.remove(cloth.mesh);
      cloth.dispose();
    }
    for (const release of handles.values()) release();
    glass.dispose();
  };
  stage.addEventListener("removed", onRemove);
  const direct = new T.Color(),
    ambient = new T.Color(),
    tint = new T.Color();
  let elapsed;
  return (s) => {
    const v = indoorSnapshot(s);
    const now = performance.now();
    const k = elapsed == null ? 1 : 1 - Math.exp(-Math.min(100, now - elapsed) / 350);
    elapsed = now;
    cloth?.draw(v);
    const warm = v.half < 0 ? 0xffc993 : 0xff945c;
    ambient.set(v.sky).lerp(tint.set(warm), v.heat * 0.84);
    direct.set(0xffeed0).lerp(tint, v.heat);
    if (cloth) {
      cloth.mesh.material.emissive.lerp(
        tint
          .copy(ambient)
          .multiplyScalar(0.014 + 0.19 * v.day * (1 - 0.6 * (v.weather === "storm"))),
        k,
      );
    }
    const ray = u.hdRay.value;
    ray.x += (0.61 * v.azimuth - ray.x) * k;
    ray.y += (0.28 + 0.82 * (1 - v.azimuth * v.azimuth) - ray.y) * k;
    ray.z = -0.13 - 3.61 * v.gap;
    ray.w += (v.beam * 1.48 - ray.w) * k;
    u.hdSun.value.lerp(direct, k);
    u.hdSky.value.lerp(ambient.multiplyScalar(0.42 * v.bounce), k);
    // Reduce skylight and much more of the directional light behind cloth.
    // Night, storm and snow have distinct diffuse / direct balances.
    glass.sky +=
      ((0.5 + 0.5 * v.gap) *
        (v.weather === "storm"
          ? 0.68
          : v.weather === "rain"
            ? 0.85
            : v.weather === "snow"
              ? 1.12
              : 1) -
        glass.sky) *
      k;
    glass.sun +=
      ((0.12 + 0.88 * v.gap) *
        (v.weather === "storm"
          ? 0.28
          : v.weather === "fog"
            ? 0.42
            : v.weather === "rain"
              ? 0.59
              : v.weather === "snow"
                ? 0.78
                : 0.9) -
        glass.sun) *
      k;
  };
}
export function makeInterior(stage) {
  let update, parent;
  return (s) => {
    if (!stage.parent?.isScene) return;
    if (!update || parent !== stage.parent) {
      const room = stage.parent.getObjectByName("HD0");
      if (!room) return;
      parent = stage.parent;
      update = attach(stage, room);
      stage.addEventListener("removed", function detach() {
        stage.removeEventListener("removed", detach);
        update = parent = null;
      });
    }
    update(s);
  };
}
