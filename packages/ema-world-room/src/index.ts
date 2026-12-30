import { homeRoutes } from "./device.js";
import type { RoomLaunch } from "./launcher.js";
import type { Hono } from "hono";
import { Bind, Interface, Module, Use, type Plugin } from "@prismshadow/penguin-core/plugin";

// Penguin's project views. Presence of a live connection is enough: the Room
// never sends a request through it or accepts a host address from Studio.
@Interface()
export abstract class RoomConnection {}

@Interface()
export abstract class ProjectMachines {
  abstract list(project: string): Array<{
    machineId: string | null; alias: string; local: boolean; installed: {version: string; at: string} | null;
  }>;
  abstract projectApis(project: string): Promise<Array<{
    machineId: string; alias: string; api: RoomConnection | null;
  }>>;
}

@Interface()
export abstract class ProjectAccess {
  abstract find(user: string, project: string): {role:string} | null;
}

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
        onboarding: "room",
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
  @Use() private readonly access!: ProjectAccess;
  @Use() private readonly machines!: ProjectMachines;
  private launch?: RoomLaunch;
  @Bind("ema-world-room.host") host = (start: RoomLaunch) => {
    this.launch = start;
    return () => { if (this.launch === start) this.launch = undefined; };
  };
  @Bind("EmaRoomRoutes.routes") routes!: Hono;
  setup() {
    this.routes = homeRoutes(() => this.launch, this.access, this.machines);
  }
}

const plugin: Plugin = { modules: [EmaRoomPlugin] };
export default plugin;
