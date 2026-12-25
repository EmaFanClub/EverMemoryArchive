import { homeRoutes } from "./device.js";
import type { RoomLaunch } from "./launcher.js";
import type { Hono } from "hono";
import { Bind, Module, type Plugin } from "@prismshadow/penguin-core/plugin";

// This is a surface for an existing EMA, not another actor or life scheduler.
// No World access, project credentials or private asset location at install.
@Module({
  contributes: {
    "UseEmaPlugin.rooms": [{ id: "ema-world-room.host" }],
    "PluginLibraryModule.cards": [
      {
        id: "ema-world-room.card",
        title: "EMA · Rooms",
        titleZh: "EMA · 房间",
        shortDescription: "Open a room and choose the two appearances on this device.",
        shortDescriptionZh: "在本机载入房间和外观，与已有的 EMA 相见。",
        category: "learning-life",
        preinstall: false,
        onboarding: "ema-world-room",
      },
    ],
    "HttpModule.routes": [
      {
        id: "EmaRoomRoutes.routes",
        prefix: "/api/plugins/@penguinharness/ema-world-room",
        auth: "user",
        order: 69,
      },
    ],
    "PluginLibraryModule.workbenches": [
      { id: "ema-world-room.workbench", name: "room", path: "workbenches/room" },
    ],
  },
})
export class EmaRoomPlugin {
  private launch?: RoomLaunch;
  @Bind("ema-world-room.host") host = (start: RoomLaunch) => {
    this.launch = start;
    return () => { if (this.launch === start) this.launch = undefined; };
  };
  @Bind("EmaRoomRoutes.routes") routes!: Hono;
  setup() {
    this.routes = homeRoutes((plan, port) => {
      if (!this.launch) throw Error("room start");
      return this.launch(plan, port);
    });
  }
}

const plugin: Plugin = { modules: [EmaRoomPlugin] };
export default plugin;
