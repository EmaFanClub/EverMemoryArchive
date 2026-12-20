import * as T from "three";
import { bedCenter as middle, berths } from "../scene/bed-layout.mjs";
import { clamp, ease, mix } from "./math.mjs";

// The HD0 throw is part of the static bed mesh. Borrow its yarn and the
// pillow linen, not the mesh: neither the originals nor their UVs are edited.
const width = 1024,
  height = 768,
  cuff = 92;
function motif(c, kind) {
  const oval = (x, y, rx, ry, color, a = 0) => {
    c.fillStyle = color;
    c.beginPath();
    c.ellipse(x, y, rx, ry, a, 0, 2 * Math.PI);
    c.fill();
  };
  const ivory = "#fffbef",
    butter = "#ffe6a9";
  if (kind === 0) {
    // Sleeping bunny, stitched eyes and two rose cheeks.
    for (const s of [-1, 1]) {
      oval(10 * s, -13, 6.6, 16, ivory, 0.23 * s);
      oval(10 * s, -14, 3, 10, "#f7cfc6", 0.23 * s);
    }
    oval(0, 7, 22, 16, ivory);
    for (const s of [-1, 1]) {
      oval(14 * s, 11, 4, 2.3, "#f6beb8");
      c.strokeStyle = "#6a6780";
      c.lineWidth = 2;
      c.beginPath();
      c.arc(9 * s, 5, 3.5, 0.28, Math.PI - 0.28);
      c.stroke();
    }
    oval(0, 10, 1.8, 1.3, "#986a75");
  } else if (kind === 1) {
    c.fillStyle = butter;
    c.beginPath();
    c.arc(0, 0, 19, -Math.PI * 0.55, Math.PI * 0.2, true);
    c.bezierCurveTo(-4, 15, -10, -7, -3, -19);
    c.fill();
  }
  c.translate(kind === 1 ? 11 : 0, kind === 1 ? -9 : 0);
  if (kind === 1) c.scale(0.47, 0.47);
  if (kind !== 0) {
    c.fillStyle = kind === 2 ? butter : ivory;
    c.beginPath();
    c.moveTo(0, -17);
    for (let i = 0; i < 4; i++) {
      c.quadraticCurveTo(2, -2, 17, 0);
      c.rotate(Math.PI / 2);
    }
    c.fill();
  }
}

function printMap() {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const c = canvas.getContext("2d");
  const sky = c.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, "#899fc9");
  sky.addColorStop(0.56, "#9aaed9");
  sky.addColorStop(1, "#8898c3");
  c.fillStyle = sky;
  c.fillRect(0, 0, width, height);
  // The motif centres follow the same staggered diamonds as the batting.
  for (let row = 0; row < 7; row++) {
    for (let col = 0; col < 8; col++) {
      const x = 64 + 128 * col,
        y = 186 + row * 88;
      if ((col + row) % 2) {
        c.fillStyle = "#f7eedb";
        c.beginPath();
        c.arc(x, y, 3, 0, 2 * Math.PI);
        c.fill();
        continue;
      }
      c.save();
      c.translate(x, y);
      c.rotate(0.15 * Math.sin(row * 7 + col * 4));
      motif(c, [1, 3, 0, 2, 3, 1, 2, 3][(row * 3 + (col >> 1)) % 8]);
      c.restore();
    }
  }
  c.fillStyle = "#fff6e7";
  c.fillRect(0, 0, width, cuff);
  c.fillStyle = "#f2cea0";
  c.fillRect(0, cuff, width, 4);
  c.fillStyle = "#fff3d8";
  c.fillRect(0, cuff + 8, width, 2);
  c.strokeStyle = "#ffefda";
  c.lineWidth = 6;
  c.strokeRect(3, 3, width - 6, height - 6);
  c.lineWidth = 2;
  c.setLineDash([6, 5]);
  c.strokeRect(13, cuff + 16, width - 26, height - cuff - 30);
  c.strokeStyle = "#96a3cb";
  c.beginPath();
  c.moveTo(0, cuff - 10);
  c.lineTo(width, cuff - 10);
  c.stroke();
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

// The HD0 textures store surface data in alpha, not transparency. Keep their
// RGB in linear space, at the bed's 3.33 repeats/m; never edit the shared maps.
function bindFabrics(material, scene) {
  const hd = scene?.getObjectByName("HD0");
  if (!hd) return false;
  const texture = (name) =>
    hd.children.find((m) => m.material?.name === name && m.material.map?.image?.width)?.material
      .map;
  const linen = texture("M_Linen"),
    knit = texture("M_Knit");
  if (!linen || !knit) return false;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.bedLinen = { value: linen };
    shader.uniforms.bedKnit = { value: knit };
    shader.fragmentShader =
      "uniform sampler2D bedLinen, bedKnit;\n" +
      shader.fragmentShader.replace(
        "#include <map_fragment>",
        `
      #include <map_fragment>
      vec2 bedUv = vMapUv * vec2(4.50, 3.40);
      vec3 cloth = texture2D(bedLinen,bedUv).rgb * 1.48;
      vec3 yarn = texture2D(bedKnit,bedUv).rgb * 1.07;
      diffuseColor.rgb *= mix(cloth,yarn,step(${1 - cuff / height},vMapUv.y));
    `,
      );
  };
  material.needsUpdate = true;
  return true;
}

// Positions below are in HD0 metres. d grows from the foot towards the
// headboard. Sample the posed legs, not skinned vertices or the camera.
function sleeper(pose, rig) {
  const a = rig.pos("LowerLegL"),
    b = rig.pos("LowerLegR");
  const { hip } = pose;
  return {
    x: hip.x,
    shift: -hip.z - 3.44,
    gather: pose.cover?.gather || 0,
    lift: pose.cover?.lift || 0,
    fold: pose.cover?.fold || 0,
    toe: -pose.feet[0].p.z,
    knee: -(a.z + b.z) * 0.5,
    // Includes the folded dress and the raised trim above the knees.
    high: clamp(
      Math.max(a.y, b.y) + 0.111 + (pose.cover ? 0.006 + Math.max(0, hip.y - 0.6) * 0.9 : 0),
      0.75,
      0.84,
    ),
    waist: clamp(hip.y + 0.148, 0.728, 0.78),
  };
}
function loft(s, d) {
  const toes = ease(s.toe - 0.24, s.toe - 0.015, d);
  const legs = ease(s.toe - 0.056, s.knee + 0.018, d);
  return mix(
    mix(0.54, 0.664, toes),
    mix(s.high, s.waist, ease(s.knee + 0.032, s.knee + 0.22, d)),
    legs,
  );
}
const cols = 88,
  rows = 68;
function stitches() {
  const cells = [];
  for (let j = 0; j <= rows; j++)
    for (let i = 0; i <= cols; i++) {
      // The outer ring returns under the hem rather than ending in a paper edge.
      const under = !i || i === cols || !j || j === rows;
      const u = clamp((i - 1) / (cols - 2)),
        v = clamp((j - 1) / (rows - 2));
      const x = u * width,
        y = v * height;
      const diamonds =
        (Math.cos((Math.PI * (x - 64)) / 128) + Math.cos((Math.PI * (y - 186)) / 88)) / 2;
      const roll = ease(0, 0.05, v) * ease(0.158, 0.119, v);
      const wrinkle =
        0.004 * Math.sin(18 * u + 6 * v) +
        0.003 * Math.sin(41 * u - 12 * v) +
        0.0015 * Math.sin(65 * u + 16 * v);
      const tuck = y < cuff ? 0 : Math.pow(1 - Math.abs(diamonds), 6);
      const edge = Math.min(i, cols - i, j, rows - j);
      const heightOffset =
        wrinkle - 0.004 * tuck + 0.012 * roll - (under ? 0.028 : edge === 1 ? 0.006 : 0);
      const shade = (1 - 0.094 * tuck) * (under ? 0.62 : edge === 1 ? 0.92 : 1);
      const side = 2 * u - 1;
      const round = ease(0.41, 0.5, Math.abs(v - 0.5));
      cells.push({
        x: middle + side * (0.675 - 0.023 * round ** 2 - (under ? 0.012 : 0)),
        v,
        end: ease(0.417, 0.5, Math.abs(u - 0.5)) * 0.024 + (under ? 0.011 : 0),
        heightOffset,
        shade,
      });
    }
  return cells;
}

function drape(geometry, cells, pull, left, right, cover) {
  const attr = geometry.attributes;
  // When the sleepers are close the stuffing bridges both shoulders.
  // The wide, independent supports are still used on the way into bed.
  const together = ease(0.53, 0.215, right.x - left.x) * Math.min(...cover);
  const allowance = 0.2 * (cover[1] - cover[0]);
  const drop = 1.13 * (1 - together) + 0.032 * together;
  for (let i = 0; i < cells.length; i++) {
    const { x, v, end, heightOffset, shade } = cells[i];
    const w = ease(left.x, right.x, x - 0.52 * allowance);
    // The empty side stays down, independent of the other actor's pose.
    // Gather it toward the foot of the bed as that person gets up.
    const occupied = mix(cover[1], cover[0], ease(middle - 0.19, middle + 0.19, x - allowance));
    const gap = Math.min(Math.abs(x - left.x), Math.abs(x - right.x));
    const outer = Math.max(0, left.x - x, x - right.x);
    const head = ease(0.138, 0, v) * ease(0.88, 0.99, pull);
    const tuck = mix(left.gather - left.shift, right.gather - right.shift, w);
    const lift = mix(left.lift, right.lift, w);
    const fold = mix(left.fold, right.fold, w);
    const shoulder = ease(0.34, 0, v);
    const d =
      2.49 +
      (0.13 + 0.89 * pull - 0.41 * Math.max(0, pull - occupied)) * (1 - v) +
      end * (2 * v - 1) +
      0.009 * Math.sin(14 * x - 2 * v) +
      head * (0.022 - 0.04 * ease(0.14, 0.02, gap)) -
      shoulder * tuck * ease(0.35, 0.08, gap);
    // One continuous span, with a shallow sag between supports. Only the
    // turned-down neck edge follows each silhouette all the way to the sheet.
    // The knitted throw under the right foot reaches y=.540, higher than
    // the sheet. Keep even the valleys of the top layer above it.
    const knit = ease(4.65, 4.74, x) * ease(3.12, 3.032, d);
    const bed = 0.524 + 0.012 * ease(3.15, 3.01, d);
    const roof = mix(mix(bed, loft(left, d), cover[1]), mix(bed, loft(right, d), cover[0]), w);
    const span =
      ease(0.37 + 0.019 * together, 0.047 + 0.026 * together, outer) * (1 - drop * w * (1 - w));
    const support = mix(
      span,
      mix(ease(0.233, 0.053, gap), ease(0.302, 0.081, outer), together),
      head,
    );
    const purl = shoulder * ease(0.32, 0.06, gap);
    const collar = together * ease(3.3, 3.416, d) * ease(0.29, 0.095, outer);
    const crest = lift * purl * (0.73 + 0.27 * Math.sin(49 * (x - fold) + v * 24));
    const carry = ease(0.84, 0.97, v) * (1 - ease(0.88, 0.99, pull));
    const y =
      mix(bed, roof, support) +
      crest +
      collar * 0.019 +
      heightOffset +
      support * (0.012 * carry - 0.029 * head) +
      0.023 * knit * (1 - ease(0.545, 0.65, roof));
    attr.position.setXYZ(i, x + fold * purl * 0.15, y, -d);
    const light = shade * (1 - 0.16 * head * (1 - support));
    attr.color.setXYZ(i, light, light, light);
  }
  attr.position.needsUpdate = true;
  attr.color.needsUpdate = true;
  geometry.computeVertexNormals();
}
export function createQuilt(group) {
  const geometry = new T.PlaneGeometry(1, 1, cols, rows);
  geometry.setAttribute(
    "color",
    new T.BufferAttribute(new Float32Array(geometry.attributes.position.count * 3), 3),
  );
  const material = new T.MeshLambertMaterial({ side: T.DoubleSide, vertexColors: true });
  const quilt = new T.Mesh(geometry, material);
  quilt.name = "daily.quilt";
  quilt.visible = false;
  group.add(quilt);
  geometry.boundingSphere = new T.Sphere(new T.Vector3(middle, 0.65, -3.02), 0.96);
  let cells,
    last,
    complete = false;
  quilt.drape = (pull, me, self, rigs, scene, cover = [1, 1]) => {
    // Hot swaps first run in a detached stage; textures can also arrive later.
    if (!material.map && typeof document !== "undefined") {
      material.map = printMap();
      material.needsUpdate = true;
    }
    if (material.map && !complete) complete = bindFabrics(material, scene);
    function support(j, pose) {
      const x = berths[j].hip[0];
      if (!cover[j])
        return {
          x,
          shift: 0,
          gather: 0,
          lift: 0,
          fold: 0,
          toe: 3.04,
          knee: 3.23,
          high: 0.54,
          waist: 0.54,
        };
      const view = sleeper(pose, rigs[j]);
      view.x = mix(x, view.x, cover[j]);
      view.shift *= cover[j];
      view.gather *= cover[j];
      return view;
    }
    const left = support(1, self),
      right = support(0, me);
    const key = [
      pull,
      ...cover,
      left.x,
      right.x,
      left.waist,
      right.waist,
      left.knee,
      right.knee,
      left.high,
      right.high,
      left.lift,
      right.lift,
      left.fold,
      right.fold,
      left.shift,
      right.shift,
      left.gather,
      right.gather,
      left.toe,
      right.toe,
    ];
    if (last && key.every((v, i) => Math.abs(v - last[i]) < 0.001)) return;
    last = key;
    drape(geometry, (cells ??= stitches()), pull, left, right, cover);
  };
  return quilt;
}
