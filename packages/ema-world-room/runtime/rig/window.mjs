import * as T from "three";
import { windowOutlook } from "../scene/outlook.mjs";
import { paintSky } from "./sky-paint.mjs";

function surface(width, height) {
  const el = document.createElement("canvas");
  el.width = width;
  el.height = height;
  const map = new T.CanvasTexture(el);
  map.colorSpace = T.SRGBColorSpace;
  return { map, ctx: el.getContext("2d") };
}
function clockFace(ctx, o) {
  const wall = ctx.createLinearGradient(0, 0, 480, 200);
  wall.addColorStop(0, "#233142");
  wall.addColorStop(1, "#0a121d");
  ctx.fillStyle = wall;
  ctx.fillRect(0, 0, 480, 200);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const text = (value, x, y, font, color) => {
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.fillText(value, x, y);
  };
  const cream = "#ffecd0",
    blue = "#a1cfde";
  if (o.clock) {
    text(o.clock, 240, 84, "500 119px 'Segoe UI',sans-serif", cream);
    const date = o.date?.slice(5).replace("-", " / ") || "";
    text(
      [date, o.weather].filter(Boolean).join("    ·    "),
      240,
      164,
      "500 32px 'Microsoft YaHei', sans-serif",
      blue,
    );
  } else {
    text(o.weather, 240, 85, "500 80px 'Microsoft YaHei', sans-serif", cream);
    text("窗  外", 240, 160, "500 27px 'Microsoft YaHei', sans-serif", blue);
  }
}
function mount(stage) {
  const group = new T.Group();
  group.name = "HD0.window";
  stage.add(group);
  const dial = surface(480, 200);
  // This is attached to the measured 45 mm centre mullion; the metal handle
  // is lower and offset. The frame geometry and all other fixtures stay intact.
  const clock = new T.Group();
  clock.position.set(5.645, 1.355, -1.602);
  clock.rotation.y = -Math.PI / 2;
  group.add(clock);
  const bead = new T.Mesh(
    new T.BoxGeometry(0.232, 0.103, 0.016),
    new T.MeshStandardMaterial({ color: 0xbd945f, roughness: 0.57, metalness: 0.24 }),
  );
  clock.add(bead);
  const plate = new T.Mesh(
    new T.BoxGeometry(0.227, 0.098, 0.012),
    new T.MeshLambertMaterial({ color: 0x1a2331 }),
  );
  plate.position.z = 0.006;
  clock.add(plate);
  const display = new T.Mesh(
    new T.PlaneGeometry(0.221, 0.092),
    new T.MeshBasicMaterial({ map: dial.map, toneMapped: false, fog: false }),
  );
  display.position.z = 0.0128;
  clock.add(display);
  const sky = surface(2048, 768);
  const shape = new T.SphereGeometry(113, 80, 44);
  const uv = shape.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    // Centre the denser painted arc on the balcony. Clamp pole samples.
    const u = uv.getX(i);
    uv.setXY(i, 0.5 + (u - 0.5) * 2, 0.5 + (uv.getY(i) - 0.5) * 2.66);
  }
  const dome = new T.Mesh(
    shape,
    new T.MeshBasicMaterial({
      map: sky.map,
      side: T.BackSide,
      fog: false,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  dome.position.set(4.8, 1.2, -1.2);
  dome.name = "HD0.sky";
  dome.renderOrder = 99;
  group.add(dome);
  let last = "";
  const wipe = () => {
    if (!group.visible) return;
    group.visible = false;
    last = "";
    for (const { ctx, map } of [sky, dial]) {
      ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
      map.needsUpdate = true;
    }
  };
  return (o) => {
    if (!o?.active) return wipe();
    const key = o.skyKey + "|" + o.date;
    if (group.visible && last === key) return;
    paintSky(sky.ctx, o);
    sky.map.needsUpdate = true;
    clockFace(dial.ctx, o);
    dial.map.needsUpdate = true;
    group.visible = true;
    last = key;
  };
}

// Staging and headless pose checks do not acquire GPU resources. Drop both
// the frame and the display after a revoke, including while leaving rehearsal.
export function createWindow(stage) {
  let update, prev;
  return (data) => {
    if (!stage.parent || typeof document === "undefined" || !stage.parent.isScene) return;
    if (!data?.weather && !data?.time) {
      if (update && prev) update(null);
      prev = null;
      return;
    }
    if (data === prev) return;
    prev = data;
    update ??= mount(stage);
    update(windowOutlook(data));
  };
}
