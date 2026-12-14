import { readExpressions, type Expression } from "./portrait.js";
import { petFigure } from "./pet-figure.js";
import type { PetEngine } from "./pet-engine.js";

/**
 * A local rendering adapter, not an uploaded avatar. Only the approved engine
 * bytes enter an opaque frame; the avatar is data. No host API, chat, audio,
 * filesystem handle or network is available to the renderer.
 */
export type LocalEngine = PetEngine | { kind: "manual"; core: ArrayBuffer; renderer: ArrayBuffer };
export type ModelData = {
  name: string;
  expressions: Expression[];
  moc: File;
  physics?: File;
  textures: File[];
  groups: unknown[];
};
export interface LiveStage {
  mouth(level: number): void;
  pose(values: import("../../../../src/services/delivery.js").Pose): void;
  expressions(active: number[]): void;
  dispose(): void;
}

const engineFiles = [
  ["live2dcubismcore.min.js", "8741f739779b5d5210872bd3d7d99f0f1e56e6c87409e7d26d6bb4b80aa1ef47"],
  ["sakana-live2d.js", "25dcf9007031e621c859f5ef9fe64416a46977fdcebfa8d97aaba12da6c089eb"],
] as const;

export async function localEngine(files: readonly File[]): Promise<LocalEngine> {
  if (!globalThis.crypto?.subtle) throw Error("请使用 HTTPS 或本机地址打开工作台。");
  const [core, renderer] = await Promise.all(
    engineFiles.map(async ([name, hash]) => {
      const matches = files.filter((f) => f.name === name);
      if (matches.length !== 1 || matches[0].size > 2_000_000)
        throw Error("请选择含 Cubism Core 和渲染器的 vendor 文件夹。");
      const buf = await matches[0].arrayBuffer();
      const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
      if (Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("") !== hash)
        throw Error("这个版本的本机渲染器尚未适配，没有执行。");
      return buf;
    }),
  );
  return { kind: "manual", core, renderer };
}

export async function localModel(files: readonly File[]): Promise<ModelData> {
  const pathOf = (f: File) => f.webkitRelativePath || f.name;
  // Pick the standard manifest over an alternate large-texture export of it.
  const choices = files.filter((f) => /\.model3\.json$/i.test(f.name));
  const standard = choices.filter((f) => !/\.\d{3,5}\.model3\.json$/i.test(f.name));
  const candidates = standard.length ? standard : choices;
  if (candidates.length !== 1 || candidates[0].size > 256 * 1024 || files.length > 1500)
    throw Error("请选择一个含 .model3.json 的模型文件夹。");
  const file = candidates[0],
    root = pathOf(file).slice(0, -file.name.length);
  let doc;
  try {
    doc = JSON.parse(await file.text());
  } catch {
    throw Error("无法读取模型清单。");
  }
  const ref = doc?.FileReferences;
  if (!Array.isArray(ref?.Textures) || !ref.Textures.length || ref.Textures.length > 12)
    throw Error("模型缺少可用的纹理。");
  let size = 0;
  function asset(path: unknown, ext: RegExp) {
    if (
      typeof path !== "string" ||
      /[:\\?#\0]|^\/|(?:^|\/)\.\.(?:\/|$)/.test(path) ||
      !ext.test(path)
    )
      throw Error("模型只能引用目录内的资源。");
    const items = files.filter((f) => pathOf(f) === root + path.replace(/^\.\//, ""));
    if (items.length !== 1 || !items[0].size) throw Error("模型缺少资源，请选择完整的模型文件夹。");
    size += items[0].size;
    if (size > 96 * 1024 * 1024) throw Error("模型超过 96 MB，请选择较小的纹理。");
    return items[0];
  }
  const moc = asset(ref.Moc, /\.moc3$/i);
  const physics = ref.Physics ? asset(ref.Physics, /\.physics3\.json$/i) : undefined;
  const textures: File[] = ref.Textures.map((p: unknown) => asset(p, /\.png$/i));
  const groups = Array.isArray(doc.Groups)
    ? doc.Groups.filter((g: any) => g?.Name === "LipSync" && Array.isArray(g.Ids)).map(
        (g: any) => ({
          Name: "LipSync",
          Target: "Parameter",
          Ids: g.Ids.filter((id: unknown) => typeof id === "string" && id.length < 129).slice(
            0,
            12,
          ),
        }),
      )
    : [];
  const name = file.name.replace(/\.model3\.json$/i, "").slice(0, 80);
  const expressions = await readExpressions(file, files, ref.Expressions);
  return { name, moc, physics, textures, groups, expressions };
}

// Self-contained bootstrap. Loaded only in a sandbox without allow-same-origin.
// No relative or external URLs from a model are ever used for a network load.
function liveFrame(renderPet: typeof petFigure) {
  window.addEventListener(
    "message",
    async (event) => {
      if (event.source !== parent || !event.ports.length) return;
      const port = event.ports[0];
      const { engine, model, active } = event.data as {
        engine: LocalEngine;
        model: ModelData;
        active: number[];
      };
      const url = (source: BlobPart, type: string) =>
        URL.createObjectURL(new Blob([source], { type }));
      try {
        const script = document.createElement("script");
        await new Promise<void>((done, reject) => {
          script.onload = () => done();
          script.onerror = reject;
          script.src = url(engine.core, "text/javascript");
          document.head.append(script);
        });
        const adapter = await import(url(engine.renderer, "text/javascript"));
        const canvas = document.querySelector("canvas")!;
        if (engine.kind === "pet") {
          await renderPet(adapter, canvas, model, engine.shaders, port, active);
          port.postMessage("ready");
          return;
        }
        const character = new adapter.SakanaModel(canvas, {
          framing: "half",
          visible: 0.52,
          shaderPath: "./",
          reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
        });
        const manifest = {
          Version: 3,
          Groups: model.groups,
          FileReferences: {
            Moc: "mesh",
            Physics: model.physics ? "physics" : undefined,
            Textures: model.textures.map((f) => url(f, "image/png")),
          },
        };
        const local = "https://ema.invalid/";
        character.fetchBuffer = async (path: string) => {
          if (path === local + "model")
            return new TextEncoder().encode(JSON.stringify(manifest)).buffer;
          if (path === local + "mesh") return model.moc.arrayBuffer();
          if (path === local + "physics" && model.physics) return model.physics.arrayBuffer();
          throw Error("unavailable");
        };
        await character.load(local + "model");
        character.start();
        port.onmessage = ({ data }) => {
          if (typeof data === "number" && Number.isFinite(data))
            character.setMouth(Math.min(1, Math.max(0, data)));
          if (data === "dispose") character.destroy();
        };
        canvas.addEventListener("webglcontextlost", () => port.postMessage("failed"));
        const gl = canvas.getContext("webgl")!;
        if (!gl || gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw Error("graphics");
        port.postMessage("ready");
      } catch {
        port.postMessage("failed");
      }
    },
    { once: true },
  );
}

export function mountLiveStage(
  host: HTMLElement,
  engine: LocalEngine,
  model: ModelData,
  notify: (ready: boolean) => void,
  initial: number[] = [],
): LiveStage {
  const frame = document.createElement("iframe");
  frame.title = "本机 Live2D";
  frame.className = "ema-live2d";
  frame.setAttribute("sandbox", "allow-scripts");
  frame.referrerPolicy = "no-referrer";
  const { port1, port2 } = new MessageChannel();
  let active = true;
  const timer = window.setTimeout(() => {
    if (active) notify(false);
  }, 25000);
  port1.onmessage = ({ data }) => {
    if (active) {
      clearTimeout(timer);
      notify(data === "ready");
    }
  };
  frame.addEventListener(
    "load",
    () => {
      if (active)
        frame.contentWindow?.postMessage({ engine, model, active: initial }, "*", [port2]);
    },
    { once: true },
  );
  frame.srcdoc =
    "<!doctype html><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' blob:; style-src 'unsafe-inline'; img-src blob:; connect-src 'none'; base-uri 'none'; form-action 'none'\"><style>:root{color-scheme:dark}html,body,canvas{margin:0;width:100%;height:100%;display:block;overflow:hidden;background:transparent!important}</style><canvas></canvas><script>(" +
    liveFrame.toString() +
    ")(" +
    petFigure.toString() +
    ")<\/script>";
  host.replaceChildren(frame);
  return {
    expressions(list) {
      if (active) port1.postMessage({ expressions: list });
    },
    pose(values) {
      if (active && engine.kind === "pet") port1.postMessage({ pose: values });
    },
    mouth(level) {
      if (active) port1.postMessage(level);
    },
    dispose() {
      if (!active) return;
      active = false;
      clearTimeout(timer);
      port1.postMessage("dispose");
      port1.close();
      frame.remove();
    },
  };
}
