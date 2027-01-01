import { join } from "node:path";
import { EmaMediaScratchpad } from "@prism-shadow/ema-cognition/media-scratchpad.js";
import { ensureEmaGlobalConfig, configReader } from "@prism-shadow/ema-penguin/project.js";
import { ActorHost, type LocalWorld } from "@prism-shadow/ema-actor/host.js";
import { pairedRoom } from "@prism-shadow/ema-actor/private-chat.js";
import type { Memory } from "@prism-shadow/ema-actor/memory.js";
import { openInbox } from "@prism-shadow/ema-actor/inbox.js";
import type { BuiltinPersonaEntry } from "@prism-shadow/ema-persona/card.js";
import { createSenseRuntime } from "@prism-shadow/ema-penguin/sense-runtime.js";
import { RoomProcess, type BindRoom } from "@prism-shadow/ema-world/children.js";
import type { RegisteredWorldPluginEntry } from "@prism-shadow/ema-world/world-ipc.js";
import type { Residence } from "@prism-shadow/ema-actor/clock.js";
import { registerHubCognitiveRoutes } from "./world/hub-cognitive-routes.js";
import { registerHubMemoryAndMemoRoutes } from "./world/hub-memory-memo-routes.js";
import { requestWorld } from "@prism-shadow/ema-world/world-http.js";
import { WorldProcess } from "@prism-shadow/ema-world/world-client.js";
import type { Handlers } from "@prism-shadow/ema-world/fork-ipc.js";
import type { WorldVoice } from "./world/world-main.js";

export interface EmaEnvironment {
  dataRoot: string;
  emaDataDir?: string;
  channels?: string[];
  getVoiceSettings?: () => Record<string, unknown>;
  memory?: (id: string) => Memory;
  mcpUrl?: () => string | undefined;
  worldEntry?: URL;
  personas?: readonly BuiltinPersonaEntry[];
  /** Synchronously expose the host endpoints before any restored worker can claim mail. */
  mount?(app: Ema): void | (() => void);
  /** The installer verifies local contributions and binds each to its own World identity. */
  installWorlds?(
    request: (owner: { world: string }, req: Request) => Promise<Response>,
    resources: AsyncDisposableStack,
  ): Promise<{
    worlds: readonly RegisteredWorldPluginEntry[];
    local?: (id: string) => LocalWorld | undefined;
    residence?: { id: string; code: Residence };
    rooms?: readonly { bind: BindRoom; paired: boolean }[];
  }>;
}

export type Ema = Awaited<ReturnType<typeof startEma>>;

// Studio playback is independent of permission to synthesize for a World.
function worldVoice(senses: ReturnType<typeof createSenseRuntime>) {
  return {
    voiceStatus: () => senses.getWorldTtsSynthesizer()?.getPublicStatus() ?? null,
    async synthesize({ text, emotion }) {
      const tts = senses.getWorldTtsSynthesizer();
      if (!tts?.isConfigured) throw Error("Voice unavailable");
      return tts.synthesize({ text, emotion, outputFormat: "silk" });
    },
  } satisfies Handlers<WorldVoice>;
}

/** A single lifetime for the installed Worlds, actors and their entry points. */
export async function startEma({
  dataRoot, emaDataDir, channels, getVoiceSettings, memory, mcpUrl, personas = [], installWorlds, mount,
  worldEntry = new URL("./world/world-main.js", import.meta.url),
}: EmaEnvironment) {
  const emaConfig = ensureEmaGlobalConfig({ dataRoot, emaDataDir });
  const { configPath } = emaConfig;
  const resources = new AsyncDisposableStack();
  const own = <T extends { dispose(): void | Promise<void> }>(item: T) =>
    resources.adopt(item, value => value.dispose());
  let stopping: Promise<void> | undefined;
  // Publish the promise first: a binding may call stop again while being detached.
  const stop = () => stopping ??= Promise.resolve().then(() => resources.disposeAsync());

  try {
    const world = new WorldProcess<LocalWorld>();
    const { worlds = [], local, residence, rooms = [] } =
      await installWorlds?.(world.ownerRequest.bind(world), resources) ?? {};

    // Reverse order: drain mail and viewers, release actors, then World and media.
    const senses = createSenseRuntime(getVoiceSettings);
    const mediaScratchpad = own(new EmaMediaScratchpad({
      dir: join(emaConfig.world.dataDir, "media-scratchpad"),
      getAudioTranscriber: senses.getSttTranscriber,
    }));
    own(world);
    const actors = own(new ActorHost(
      dataRoot, emaConfig, world.openScene, requestWorld.bind(null, world), memory, world.releaseActor,
    ));
    actors.local = world.local = local;
    actors.residence = residence;
    actors.mounted = id => world.mounted.has(id);
    actors.mcpUrl = mcpUrl;

    const runtime = { dataRoot, configPath, actors, worldClient: world };
    const room = rooms.length
      ? own(new RoomProcess(world, id => pairedRoom(id, runtime)))
      : undefined;
    const inbox = own(openInbox({ ...runtime, emaConfig, mediaScratchpad }));

    // The World can deliver mail during boot. Don't claim it until actors can act.
    const loadLatestConfig = configReader(emaConfig);
    registerHubCognitiveRoutes(world, { inbox, senses, actors, loadLatestConfig });
    registerHubMemoryAndMemoRoutes(world, loadLatestConfig);
    await world.start({
      entry: worldEntry, dataRoot, configPath, channels, entries: worlds, residence: residence?.id,
    }, inbox, worldVoice(senses));

    // Publish only public metadata, never installation grants or private settings.
    const app = {
      ...runtime, stop, builtinPersonas: personas, getTtsSynthesizer: senses.getTtsSynthesizer,
      worldPlugins: worlds.map(({ worldId, displayName, description, packageName, capabilities, operations }) =>
        ({ worldId, displayName, description, packageName, capabilities, operations })),
    };
    if (room) for (const { bind, paired } of rooms) {
      if (paired) actors.canVisit = room.matches;
      resources.defer(bind(paired ? room.start : room.remote));
    }
    const unmount = mount?.(app);
    if (unmount) resources.defer(unmount);
    if (stopping) throw Error("EMA stopped during startup");
    world.stopped.throwIfAborted();
    world.stopped.addEventListener("abort", () => {
      if (!stopping) void stop().catch(() => console.error("EMA failed to shut down after World disconnected"));
    }, { once: true });

    actors.restore();
    inbox.start();
    return app;
  } catch (error) {
    await stop();
    throw error;
  }
}
