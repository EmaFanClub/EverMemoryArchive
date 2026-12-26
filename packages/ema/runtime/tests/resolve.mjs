// Source tests only. Installed images use bundled JS; the checkout has
// NodeNext ".js" imports in TypeScript modules, not a parallel JS build.
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
const src = new URL("../../src/", import.meta.url).href;
// The external connector lives in a separate package in a checkout; the image
// builder colocates these same four dependencies next to it.
const turn = new URL("../../../use-ema/life/turn.mjs", import.meta.url);
const siblings = new Map([
  ["semantic.mjs","../actor/semantic.mjs"], ["life-frame.mjs","../actor/life-frame.mjs"],
  ["eye-world.mjs","../../src/worlds/hd0-vision.ts"], ["vision.ts","../../src/cognition/vision.ts"],
].map(([id,file]) => [new URL(id,turn).href,new URL(file,import.meta.url).href]));
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === turn.href && !specifier.startsWith("node:")) {
      const url = siblings.get(new URL(specifier, turn).href);
      if (url) return next(url);
    }
    if (context.parentURL?.startsWith(src) && /^\.\.?\/.*\.js$/.test(specifier)) {
      const path = new URL(specifier, context.parentURL);
      const ts = new URL(path.href.slice(0,-3)+".ts");
      if (ts.href.startsWith(src) && !existsSync(path) && existsSync(ts)) return next(ts.href);
    }
    return next(specifier);
  },
});
