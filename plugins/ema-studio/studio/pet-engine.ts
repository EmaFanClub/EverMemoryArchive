// Runtime contract of @penguinharness/pet-live2d-cubism 0.1.0 (Cubism Web 5-r.5).
// Deliberately use the Penguin host serving this browser, NOT the EMA machine
// proxy. No source from the selected model can influence these GETs.
const VENDOR = "/api/plugins/@penguinharness/pet-live2d-cubism/vendor/";
const SHADERS = [
  "shaders/fragshadersrcalphablend.frag",
  "shaders/fragshadersrccolorblend.frag",
  "shaders/fragshadersrccopy.frag",
  "shaders/fragshadersrcmaskinvertedpremultipliedalpha.frag",
  "shaders/fragshadersrcmaskpremultipliedalpha.frag",
  "shaders/fragshadersrcpremultipliedalpha.frag",
  "shaders/fragshadersrcpremultipliedalphablend.frag",
  "shaders/fragshadersrcsetupmask.frag",
  "shaders/vertshadersrc.vert",
  "shaders/vertshadersrcblend.vert",
  "shaders/vertshadersrccopy.vert",
  "shaders/vertshadersrcmasked.vert",
  "shaders/vertshadersrcsetupmask.vert",
] as const;
export interface PetEngine {
  kind: "pet";
  core: ArrayBuffer;
  renderer: ArrayBuffer;
  shaders: Record<string, ArrayBuffer>;
}
export class PetUnavailable extends Error {}

async function verify(bytes: ArrayBuffer, expected: string) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  if (Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("") !== expected)
    throw new PetUnavailable("本机 Pet 驱动版本不匹配，未运行。");
}

export async function petEngine(): Promise<PetEngine> {
  if (!globalThis.crypto?.subtle) throw new PetUnavailable("请使用 HTTPS 或本机地址打开工作台。");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  async function read(name: string, limit: number) {
    const res = await fetch(VENDOR + name, {
      credentials: "same-origin",
      mode: "same-origin",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: ctrl.signal,
    });
    if (!res.ok || Number(res.headers.get("content-length")) > limit) throw Error("unavailable");
    const bytes = await res.arrayBuffer();
    if (!bytes.byteLength || bytes.byteLength > limit) throw Error("size");
    return bytes;
  }
  try {
    const core = await read("live2dcubismcore.js", 512 * 1024);
    await verify(core, "3ba426cc788d74f276598e98fe97983214f2a95758b48dafb1e606d041db1ba7");
    const [renderer, parts] = await Promise.all([
      read("framework.js", 1024 * 1024),
      Promise.all(SHADERS.map((name) => read(name, 32 * 1024))),
    ]);
    await verify(renderer, "4ab037cc6c73e3f8b57869afb3da7ac4049e6094b072559379f8178bb7e448db");
    // One digest over the pinned order, NUL-separated (including the final entry).
    const shaders: Record<string, ArrayBuffer> = {};
    const all: BlobPart[] = [];
    for (const [i, part] of parts.entries()) {
      if (new Uint8Array(part).includes(0)) throw Error("invalid shader");
      all.push(part, "\0");
      shaders[SHADERS[i]] = part;
    }
    await verify(
      await new Blob(all).arrayBuffer(),
      "1f5f25f3d018e5d2e5ca08a228aaef88c192aebca7049efaf71338c2800884a7",
    );
    return { kind: "pet", core, renderer, shaders };
  } catch (e) {
    if (e instanceof PetUnavailable) throw e;
    throw new PetUnavailable(
      "本机 Pet 驱动不可用。请在本机 Penguin 安装 Pet · Live2D（Cubism），或使用兼容渲染器。",
    );
  } finally {
    clearTimeout(timer);
    ctrl.abort();
  }
}
