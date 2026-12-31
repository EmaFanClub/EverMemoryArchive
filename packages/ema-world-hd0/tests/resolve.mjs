// Source tests only. Installed images use bundled JS; the checkout has
// NodeNext ".js" imports in TypeScript modules, not a parallel JS build.
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
const src = new URL("../../ema/src/", import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.startsWith(src) && /^\.\.?\/.*\.js$/.test(specifier)) {
      const path = new URL(specifier, context.parentURL);
      const ts = new URL(path.href.slice(0,-3)+".ts");
      if (ts.href.startsWith(src) && !existsSync(path) && existsSync(ts)) return next(ts.href);
    }
    return next(specifier);
  },
});
