import { starterAvatar } from "./starter-avatar.ts";
import { starterRoom } from "./starter-room.ts";

/** Blank slots only. These are local meshes, never a resident or an identity. */
export function starter(kind: "room" | "avatar") {
  return kind === "room"
    ? { adapter: "hd0-v1", files: new Map([["room.bin", starterRoom()]]) }
    : { adapter: "ema.partner.v1", files: new Map([["model.bin", starterAvatar()]]) };
}
