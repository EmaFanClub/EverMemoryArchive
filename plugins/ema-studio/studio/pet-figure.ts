import type { ModelData } from "./live2d.js";

// Adapted for EMA from Prism-Shadow/penguin-harness-pet, pet-live2d-cubism
// src/web/pet-model.ts and parameter-map.json (Apache-2.0). Retain the
// parameter, physics and crop conventions, not the Pet state or pack loader.
// Serialized into a single opaque frame: do not close over module globals.
export async function petFigure(
  sdk: Record<string, any>,
  canvas: HTMLCanvasElement,
  files: ModelData,
  shaders: Record<string, ArrayBuffer>,
  port: MessagePort,
  initial: number[],
) {
  const gl =
    canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: true }) ??
    canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: true });
  if (!gl) throw Error("WebGL");
  // The SDK reads shader sources via fetch. This frame has no network and
  // resolves only the exact resources already verified by the parent.
  window.fetch = async (path) => {
    if (typeof path !== "string" || !Object.hasOwn(shaders, path)) throw Error("unknown shader");
    return new Response(shaders[path]);
  };
  const { CubismFramework, CubismMoc, CubismRenderer_WebGL, CubismPhysics, CubismMatrix44 } = sdk;
  CubismFramework.startUp({ logFunction: () => {}, loggingLevel: sdk.LogLevel.LogLevel_Warning });
  CubismFramework.initialize();
  const moc = CubismMoc.create(await files.moc.arrayBuffer(), true);
  const model = moc?.createModel();
  if (!model) throw Error("Invalid model");
  const renderer = new CubismRenderer_WebGL();
  renderer.initialize(model);
  renderer.startUp(gl);
  renderer.loadShaders("shaders/");
  renderer.setIsPremultipliedAlpha(true);
  const textures: WebGLTexture[] = [];
  for (const file of files.textures) {
    const bmp = await createImageBitmap(file, { premultiplyAlpha: "premultiply" });
    try {
      const texture = gl.createTexture();
      if (!texture || Math.max(bmp.width, bmp.height) > gl.getParameter(gl.MAX_TEXTURE_SIZE))
        throw Error("texture");
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bmp);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.bindTexture(gl.TEXTURE_2D, null);
      renderer.bindTexture(textures.length, texture);
      textures.push(texture);
    } finally {
      bmp.close();
    }
  }
  const raw = files.physics && (await files.physics.arrayBuffer());
  const physics = raw ? CubismPhysics.create(raw, raw.byteLength) : null;
  const matrix = new CubismMatrix44();
  const { drawables } = model.getModel();
  let left = Infinity,
    right = -Infinity,
    top = -Infinity,
    bottom = Infinity;
  for (let i = 0; i < drawables.count; i++) {
    const xy = drawables.vertexPositions[i];
    for (let v = 0; v < drawables.vertexCounts[i] * 2; v += 2) {
      left = Math.min(left, xy[v]);
      right = Math.max(right, xy[v]);
      top = Math.max(top, xy[v + 1]);
      bottom = Math.min(bottom, xy[v + 1]);
    }
  }
  if (!(right > left && top > bottom)) throw Error("bounds");
  // Keep the hair and face clear of both the navigation and the dialogue.
  function resize() {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(innerWidth * ratio),
      h = Math.round(innerHeight * ratio);
    if (!w || !h) return;
    canvas.width = w;
    canvas.height = h;
    const k = Math.min((0.91 * h) / ((top - bottom) * 0.52), (w * 2.1) / (right - left));
    const sx = (2 * k) / w,
      sy = (2 * k) / h;
    matrix.setMatrix(
      new Float32Array([
        sx,
        0,
        0,
        0,
        0,
        sy,
        0,
        0,
        0,
        0,
        1,
        0,
        (-sx * (right + left)) / 2,
        0.83 - top * sy,
        0,
        1,
      ]),
    );
    gl!.viewport(0, 0, w, h);
  }
  addEventListener("resize", resize);
  resize();
  const ids = CubismFramework.getIdManager();
  function bind(id: string, unit = false) {
    const index = model.getParameterIndex(ids.getId(id));
    if (index < 0 || index >= model.getParameterCount()) return () => {};
    const min = model.getParameterMinimumValue(index),
      max = model.getParameterMaximumValue(index);
    return (v: number) =>
      model.setParameterValueByIndex(
        index,
        unit ? min + (max - min) * v : Math.min(max, Math.max(min, v)),
      );
  }
  const yaw = bind("ParamAngleX"),
    pitch = bind("ParamAngleY"),
    roll = bind("ParamAngleZ"),
    body = bind("ParamBodyAngleX");
  const eyeL = bind("ParamEyeLOpen"),
    eyeR = bind("ParamEyeROpen"),
    breath = bind("ParamBreath", true);
  const group = files.groups.find((g: any) => g?.Name === "LipSync" && Array.isArray(g.Ids)) as
    { Ids?: unknown[] } | undefined;
  const smileL = bind("ParamEyeLSmile"),
    smileR = bind("ParamEyeRSmile"),
    gazeY = bind("ParamEyeBallY");
  let pose: number[] = [0, 0, 0, 0];
  const mouths = new Set(["ParamMouthOpenY"]);
  for (const id of group?.Ids?.slice(0, 12) ?? [])
    if (typeof id === "string" && id.length <= 128) mouths.add(id);
  // Some Cubism exports put a numbered corner control in LipSync alongside
  // the jaw. Prefer the actual declared lane; never assume a specific rig.
  const cornerId = [...mouths].find((id) => /^ParamMouthForm[0-9]{0,3}$/.test(id));
  const form = bind(cornerId ?? "ParamMouthForm");
  const lips = [...mouths].map((id) => bind(id, true));
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let level = 0,
    previous = 0,
    frame = 0,
    active = true;
  const expressionMap = files.expressions.map((item) =>
    item.changes.flatMap((change) => {
      const index = model.getParameterIndex(ids.getId(change.id));
      if (index < 0 || index >= model.getParameterCount()) return [];
      return [{ index, blend: change.blend, value: change.value }];
    }),
  );
  function select(list: number[]) {
    return expressionMap.filter((_, i) => list.includes(i)).flat();
  }
  let applied = select(initial);
  model.saveParameters();
  function tick(now: number) {
    if (!active) return;
    frame = requestAnimationFrame(tick);
    if (document.hidden || innerWidth < 1 || innerHeight < 1 || now - previous < 1000 / 32) return;
    const dt = Math.min(0.05, (now - previous) / 1000);
    previous = now;
    const t = now / 1000;
    model.loadParameters();
    if (!still) {
      yaw(3 * Math.sin(0.67 * t));
      pitch(1.4 * Math.sin(t));
      // Optional listening gesture, clear on every neutral or four-channel frame.
      roll(1.8 * Math.sin(0.46 * t) + 7.5 * (pose[4] ?? 0));
      body(1.4 * Math.sin(0.57 * t));
      breath(0.5 + 0.46 * Math.sin(t * 1.6));
      const blink = Math.min(1, Math.abs((t % 4.8) - 3.2) * 11);
      eyeL(blink * (1 - pose[3]));
      eyeR(blink * (1 - pose[3]));
      if (pose[0]) {
        smileL(pose[0]);
        smileR(pose[0]);
      }
      if (pose[2]) gazeY(pose[2]);
    }
    physics?.evaluate(model, dt);
    for (const lip of lips) lip(level);
    if (!still && pose[1]) form(pose[1]);
    // Blend after motion, physics and voice on each freshly restored frame.
    // Never save the result: additive expressions must not accumulate.
    for (const { index, blend, value } of applied) {
      const base = model.getParameterValueByIndex(index);
      model.setParameterValueByIndex(
        index,
        blend === "Add" ? base + value : blend === "Multiply" ? base * value : value,
      );
    }
    model.update();
    gl!.clearColor(0, 0, 0, 0);
    gl!.clear(gl!.COLOR_BUFFER_BIT);
    renderer.setMvpMatrix(matrix);
    renderer.drawModel();
  }
  port.onmessage = ({ data }) => {
    if (typeof data === "number" && Number.isFinite(data)) level = Math.min(1, Math.max(0, data));
    if (
      Array.isArray(data?.pose) &&
      (data.pose.length === 4 || data.pose.length === 5) &&
      data.pose[3] >= 0 &&
      data.pose.every(
        (v: unknown) => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= 1,
      )
    )
      pose = data.pose;
    if (Array.isArray(data?.expressions)) applied = select(data.expressions);
    if (data === "dispose" && active) {
      active = false;
      cancelAnimationFrame(frame);
      removeEventListener("resize", resize);
      physics?.release();
      renderer.release();
      for (const texture of textures) gl.deleteTexture(texture);
      moc.deleteModel(model);
      sdk.CubismMoc.delete?.(moc);
    }
  };
  canvas.addEventListener("webglcontextlost", () => port.postMessage("failed"), { once: true });
  tick(performance.now() + 32);
  if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw Error("graphics");
}
