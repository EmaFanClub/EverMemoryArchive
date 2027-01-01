import * as path from "node:path";
import { DEFAULT_PENGUIN_PROJECT_ID } from "@prism-shadow/ema-penguin/paths.js";
import {
  inspectMicroDream, EmaMicroDreamCoordinator, EmaMicroDreamEngine, type EmaMicroDreamConfig,
  type MicroDreamCoordinatorStatus,
} from "@prism-shadow/ema-persona/dreaming/micro-dream.js";
import { validateQuietPolicyConfig } from "@prism-shadow/ema-action/quiet-policy.js";
import { PenguinServerLLMClient } from "@prism-shadow/ema-penguin/llm-client.js";
import { coldArchive } from "@prism-shadow/ema-memory";
import { loadOrCreateCognitiveState } from "@prism-shadow/ema-persona/state.js";
import { readArchiveIndex } from "@prism-shadow/ema-memory/archive/store.js";
import { cognitionFor } from "@prism-shadow/ema-cognition/profile.js";
import { committedActorTurns } from "@prism-shadow/ema-cognition/evidence.js";
import { ActorReader } from "@prism-shadow/ema-transcript/reader.js";
import { memoryModelsFor } from "@prism-shadow/ema-penguin/model.js";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import type { EmaPersonaActivityConfig } from "@prism-shadow/ema-penguin/activities.js";
import {
  assertSafeId,
  toAgentId,
  warnNonFatal,
} from "../shared.js";
import { recordSessionBudgetSpend } from "../budget-ledger.js";
import { resolvePenguinServerConnection } from "../model-catalog.js";
import { personaExists } from "../personas/persona-store.js";
import { readActorProfile, readCheckpoint } from "@prism-shadow/ema-persona/card.js";

interface CompanionOptions {
  personaId: string;
  personasDir: string;
  globalCfg: EmaGlobalConfig;
}

type DreamOptions = CompanionOptions & Pick<EmaMicroDreamConfig, "maxIndexBytes" | "targetIndexBytes">;

function routeOf(pin?: EmaPersonaActivityConfig) {
  if (!pin) return;
  return { world: pin.world.trim(), channelId: pin.channelId.trim(), scope: pin.scope.trim() };
}

export function activitySettings(pin?: EmaPersonaActivityConfig) {
  return {
    pinnedRoute: routeOf(pin),
    policy: validateQuietPolicyConfig({ mode: "advisory", ...pin?.quietPolicy }),
  };
}

function loadTrainedCheckpointPersonality(personaDir: string) {
  try {
    const personality = readCheckpoint(personaDir)?.personality;
    if (personality && typeof personality === "object") return personality;
  } catch (err) {
    warnNonFatal("companion-lifecycle", err);
  }
}

/**
 * Strictly read-only status snapshot for a persona's Micro-Dream (D_0 / D_1) index state.
 */
export function readCompanionDreamStatusSnapshot(options: DreamOptions): MicroDreamCoordinatorStatus | null {
  const safeId = assertSafeId(options.personaId, "persona id");
  if (!personaExists(safeId, options.personasDir)) return null;

  const agentId = toAgentId(safeId);
  const personaDir = path.join(options.personasDir, safeId);
  let index;
  try {
    index = readArchiveIndex(personaDir);
  } catch (err) {
    warnNonFatal("companion-lifecycle", err);
  }
  return inspectMicroDream({
    companionAgentId: agentId, archiveDbPath: coldArchive(personaDir).archiveDbPath,
    maxIndexBytes: options.maxIndexBytes, targetIndexBytes: options.targetIndexBytes,
  }, index);
}

/**
 * Creates a non-blocking Step-1 Micro-Dream (D_0) & Continuous Compression Dream (D_1)
 * coordinator for a live companion persona.
 */
export function createCompanionMicroDreamCoordinator(options: DreamOptions &
  Pick<EmaMicroDreamConfig, "d1MaxAttempts" | "d1SampleCount" | "syncAgentsPolicy"> & {
    runtime?: {dataRoot?:string};
    projectId?: string;
    idleFlushMs?: number;
  },
): EmaMicroDreamCoordinator {
  const safeId = assertSafeId(options.personaId, "persona id");
  if (!personaExists(safeId, options.personasDir)) {
    throw new Error(`Persona "${safeId}" not found in ${options.personasDir}.`);
  }
  const agentId = toAgentId(safeId);
  const personaDir = path.join(options.personasDir, safeId);
  const { charName, protagonistName } = readActorProfile(personaDir);
  const personaTomlPath = path.join(personaDir, "persona.toml");
  const archive = coldArchive(personaDir);

  const trainedPersonality = loadTrainedCheckpointPersonality(personaDir);
  const state = loadOrCreateCognitiveState({
    ...archive,
    agentId,
    companionName: charName,
    protagonistName,
    initialPersonality: trainedPersonality,
  });
  if (
    trainedPersonality?.goldenExemplars?.length &&
    !state.personality.goldenExemplars?.length
  ) {
    state.personality.goldenExemplars = [...trainedPersonality.goldenExemplars];
  }

  const client = new PenguinServerLLMClient({
    ...resolvePenguinServerConnection(options.runtime?.dataRoot),
    projectId: options.projectId || DEFAULT_PENGUIN_PROJECT_ID,
  });
  const store = new ActorReader(personaDir);
  const reset = store.head()?.resetId;
  const pinned = options.globalCfg.activities?.personas?.[safeId];
  const { dialogue } = cognitionFor(options.globalCfg, safeId);
  const engine = new EmaMicroDreamEngine(
    {
      targetCharacter: charName,
      protagonistCharacter: protagonistName,
      companionAgentId: agentId,
      ...archive,
      appDataDir: options.globalCfg.appDataDir,
      personaTomlPath,
      syncAgentsPolicy: options.syncAgentsPolicy,
      memoryRoute: routeOf(pinned),
      dialogue,
      ...memoryModelsFor(options.globalCfg, safeId),
      maxIndexBytes: options.maxIndexBytes,
      targetIndexBytes: options.targetIndexBytes,
      d1MaxAttempts: options.d1MaxAttempts,
      d1SampleCount: options.d1SampleCount,
    },
    {
      client, readActorTurns: cursors => committedActorTurns(store, cursors),
      // head() also verifies that the published instance has not been replaced.
      current: () => store.head()?.resetId === reset,
      onUsage(stage, metrics, model) {
        recordSessionBudgetSpend({
          personaId: safeId, personasDir: options.personasDir, instance: store.instance,
          track: "essential", trigger: "background_dream", category: stage === "D0" ? "dream_d0" : "dream_d1",
          provider: model.provider, model: model.modelId,
          metrics,
          summary: stage === "D0" ? "后台短期记忆归档 (D0)" : "后台长期记忆压缩 (D1)",
        });
      },
    },
  );

  return new EmaMicroDreamCoordinator({ engine, state, idleFlushMs: options.idleFlushMs });
}
