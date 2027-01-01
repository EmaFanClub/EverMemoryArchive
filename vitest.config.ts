import { fileURLToPath } from "node:url";

// Only this checkout has an application source tree. The published CLI exports nothing.
export default {
  resolve: {
    alias: [{
      find: /^@prism-shadow\/EverMemoryArchive\/(?!cli\/)([\w/-]+)$/,
      replacement: fileURLToPath(new URL("./packages/ema/src/$1.ts", import.meta.url)),
    }],
  },
};
