import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import type { EmaCliModule } from "@prism-shadow/ema-core/cli.js";
import type { EmaTtsSynthesizer, EmaTtsSynthesizeRequest, EmaTtsSynthesizeResult, EmaTtsPublicStatus } from "@prism-shadow/ema-cognition/senses/index.js";
import type { WorldSettings } from "@prism-shadow/ema-world/settings.js";
import type { EmaWorld } from "@prism-shadow/ema-world/interfaces.js";
import type { SqliteWorldStore } from "@prism-shadow/ema-world/worlds/sqlite-store.js";
import type {
  EmaWorldCompanionDispatchRequest, EmaWorldCompanionDispatchResult, EmaWorldMediaEnrichRequest,
  RegisteredWorldPluginEntry,
} from "@prism-shadow/ema-world/world-ipc.js";

// Resolve relative to the terminal's build manifest, never to argv or the working directory.
export function installedCommand(entry: { name: string; checkout: string }, manifest: URL) {
  let url: URL;
  try {
    url = pathToFileURL(createRequire(manifest).resolve(entry.name + "/cli"));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "MODULE_NOT_FOUND" && code !== "ERR_PACKAGE_PATH_NOT_EXPORTED") throw error;
    const root = new URL("../../", manifest);
    if (!root.pathname.endsWith("/packages/ema/") || !existsSync(new URL("build.mjs", root))) return;
    url = new URL(entry.checkout, root);
    if (!existsSync(url)) return;
  }
  return (): Promise<EmaCliModule> => import(url.href);
}

/** Only the public voice parameters and the resulting audio cross the fork. */
export interface WorldVoice {
  voiceStatus(): EmaTtsPublicStatus | null;
  synthesize(input: Pick<EmaTtsSynthesizeRequest, "text" | "emotion">): EmaTtsSynthesizeResult;
}

/** Capabilities supplied only to the verified module that owns this World. */
export interface EmaWorldFactoryDeps {
  config: WorldSettings & { personasDir: string; pinnedPersonaId?: string };
  options: Record<string, unknown>;
  dbPath: string;
  store: SqliteWorldStore;
  publishScene?: (id: number, frame: object | null) => Promise<void>;
  getTtsSynthesizer?: () => EmaTtsSynthesizer | null;
  dispatchToCompanion?: (input: EmaWorldCompanionDispatchRequest) => Promise<EmaWorldCompanionDispatchResult | null>;
  enrichPendingMessage?: (input: EmaWorldMediaEnrichRequest) => Promise<{ updatedInPlace: boolean } | null>;
}
export type EmaWorldFactory = (deps: EmaWorldFactoryDeps) => EmaWorld;

export async function installedWorld({ moduleUrl, worldId }: RegisteredWorldPluginEntry): Promise<EmaWorldFactory> {
  const source = await import(moduleUrl);
  if (source.WORLD_ID !== worldId || typeof source.createWorld !== "function")
    throw Error(`Invalid installed World module: ${worldId}`);
  return source.createWorld;
}
