import type { DialogueMode } from "#actor/cognition/world-turn.js";
import type { EmaGlobalConfig } from "./types.js";

/** Assembly choices are independent of the identity and of the pinned route. */
export interface CognitionProfile {
  dialogue: DialogueMode;
  memory: "standard" | "actor";
}

export interface EmaCognitionConfig {
  personas: Record<string, CognitionProfile>;
}

const DEFAULT_PROFILE: CognitionProfile = { dialogue: "assisted", memory: "standard" };

function table(input: unknown, field: string): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error(`[EMA Config Panic] Expected table: ${field}`);
  }
  return input as Record<string, unknown>;
}

export function parseCognitionConfig(raw: unknown): EmaCognitionConfig | undefined {
  if (raw === undefined) return;
  const section = table(raw, "cognition");
  const personas: Record<string, CognitionProfile> = Object.create(null);
  for (const [id, value] of Object.entries(table(section.personas, "cognition.personas"))) {
    const key = "cognition.personas." + id;
    const row = table(value, key);
    const { dialogue = "assisted", memory = "standard" } = row;
    if (dialogue !== "native" && dialogue !== "assisted")
      throw new Error("Invalid " + key + ".dialogue");
    if (memory !== "actor" && memory !== "standard") throw new Error("Invalid " + key + ".memory");
    if (Object.keys(row).some((k) => k !== "dialogue" && k !== "memory")) {
      throw new Error("Unknown cognitive choice in " + key);
    }
    personas[id] = { dialogue, memory };
  }
  return { personas };
}

export function cognitionFor(
  cfg: EmaGlobalConfig | undefined,
  id: string,
): Readonly<CognitionProfile> {
  return cfg?.cognition?.personas[id] ?? DEFAULT_PROFILE;
}

/** No model-name guessing, no route fallback. Never put channel tastes in the shared prefix. */
export function dialogueForRoute(
  cfg: EmaGlobalConfig | undefined,
  id: string,
  world: string,
  channelId: string,
) {
  const { dialogue } = cognitionFor(cfg, id);
  const pin = cfg?.activities?.personas[id];
  if (!pin || pin.world !== world || pin.channelId !== channelId) return { dialogue };
  return { dialogue, initiative: pin.initiative, contactNote: pin.contactNote, contactFacts: pin.contactFacts,
    stickerDrawer: pin.stickerDrawer, publicShelf: pin.publicShelf };
}

export function memoryModelsFor(cfg: EmaGlobalConfig, id: string) {
  if (cognitionFor(cfg, id).memory === "standard") {
    return {
      d0Model: {
        provider: "penguin-go",
        modelId: "gemini-3.8-flash",
        thinkingLevel: "low" as const,
      },
    };
  }
  const override = cfg.model?.personas?.[id];
  const provider = override?.provider || cfg.model?.provider;
  const modelId = override?.modelId || cfg.model?.modelId;
  if (!provider || !modelId) {
    throw new Error(
      `[EMA Config Panic] cognition.personas.${id}.memory=actor needs an explicit provider and model_id`,
    );
  }
  return {
    d0Model: { provider, modelId, thinkingLevel: "low" as const },
    model: { provider, modelId, thinkingLevel: "high" as const },
  };
}
