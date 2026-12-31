import { readFileSync, readdirSync } from "node:fs";
import { join, sep } from "node:path";
import { openHD0 } from "../../../ema-world-room-hd0/src/hd0-assets.ts";

// Local --assets only. Keep paths for streaming and rebuild geometry on demand.
export function openRoom(root) {
  const source = openHD0(
    dir => readdirSync(join(root, dir), { recursive: true })
      .map(name => dir + "/" + name.split(sep).join("/")),
    path => readFileSync(join(root, path)),
  );
  const textures = Object.fromEntries([...source.textures].map(([guid, path]) => [guid, join(root, path)]));
  function readRoom() {
    const { bin, bounds, info, models, triangles } = source.readRoom();
    return { bin: Buffer.from(bin.buffer, bin.byteOffset, bin.byteLength), bounds, info, models, triangles };
  }
  return { textures, readRoom };
}
