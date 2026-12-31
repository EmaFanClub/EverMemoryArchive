import { LoadingManager, Texture, TextureLoader } from "three";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";

// Geometry only. Use a private handler for every FBX texture extension, including
// embedded images. Never delegate a path from the file to an image or URL loader.
export function loadMesh(data: Uint8Array) {
  const manager = new LoadingManager();
  const placeholder = new TextureLoader(manager);
  placeholder.load = () => new Texture();
  manager.addHandler(/.*/, placeholder);
  manager.setURLModifier(() => { throw Error("External FBX resource"); });
  const loader = new FBXLoader(manager);
  const buffer = data.buffer instanceof ArrayBuffer && !data.byteOffset && data.byteLength === data.buffer.byteLength
    ? data.buffer : new Uint8Array(data).buffer;
  if (typeof window !== "undefined") return loader.parse(buffer, "");

  // FBXLoader reads the viewport for cameras and creates blob URLs for embedded
  // images. Node and workers need neither. Only supply the missing synchronous API.
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true,
    value: { innerWidth: 1280, innerHeight: 720, URL: { createObjectURL: () => "data:," } },
  });
  try {
    return loader.parse(buffer, "");
  } finally {
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else Reflect.deleteProperty(globalThis, "window");
  }
}
