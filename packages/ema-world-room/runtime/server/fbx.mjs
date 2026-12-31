import { Texture, TextureLoader } from "three";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { readFileSync } from "node:fs";

// Geometry only: textures are served by the room's own local allowlist.
// FBXLoader.parse is synchronous. Restore the Node environment even on a bad asset.
export function loadMesh(file) {
  const data = readFileSync(file);
  const loader = new FBXLoader();
  const win = globalThis.window;
  const load = TextureLoader.prototype.load;
  try {
    globalThis.window ??= { innerWidth: 1280, innerHeight: 720 };
    TextureLoader.prototype.load = () => new Texture();
    return loader.parse(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength), "");
  } finally {
    TextureLoader.prototype.load = load;
    if (win === undefined) delete globalThis.window;
  }
}
