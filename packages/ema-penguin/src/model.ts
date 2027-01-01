import { cognitionFor, type EmaCognitionConfig } from "@prism-shadow/ema-cognition/profile.js";
import { asRecord } from "@prism-shadow/ema-core/config.js";
import type { DefaultChatThinkingLevel } from "@prismshadow/penguin-core";
// Penguin's DEFAULT_CHAT_THINKING_LEVELS is this same list, without loading the server.
import { SUBAGENT_THINKING_LEVELS as DEFAULT_CHAT_THINKING_LEVELS } from "@prismshadow/penguin-core/interfaces";

export interface EmaPersonaModelOverride {
  provider?: string;
  modelId?: string;
  thinkingLevel?: DefaultChatThinkingLevel;
}

export interface EmaModelConfig extends EmaPersonaModelOverride {
  personas?: Record<string, EmaPersonaModelOverride>;
}

function parseOptionalModelOverride(raw: unknown): EmaPersonaModelOverride | undefined {
  const obj = asRecord(raw);
  const provider = typeof obj.provider === "string" ? obj.provider.trim() : "";
  const model = typeof obj.model_id === "string" ? obj.model_id : obj.modelId;
  const modelId = typeof model === "string" ? model.trim() : "";
  const thinking = typeof obj.thinking_level === "string" ? obj.thinking_level : obj.thinkingLevel;
  const thinkingLevel = typeof thinking === "string"
    ? DEFAULT_CHAT_THINKING_LEVELS.find(level => level === thinking.trim()) : undefined;
  if (!provider && !modelId && !thinkingLevel) return;
  return {
    ...(provider && { provider }),
    ...(modelId && { modelId }),
    ...(thinkingLevel && { thinkingLevel }),
  };
}

export function parseModelConfig(raw: unknown): EmaModelConfig | undefined {
  const base = parseOptionalModelOverride(raw);
  const personas: Record<string, EmaPersonaModelOverride> = {};
  for (const [id, value] of Object.entries(asRecord(asRecord(raw).personas))) {
    const parsed = parseOptionalModelOverride(value);
    if (parsed) personas[id] = parsed;
  }
  return Object.keys(personas).length ? { ...base, personas } : base;
}

/** Actor memory needs an explicit binding, not the project's chat-model fallback. */
export function memoryModelsFor<C extends object>(
  cfg: C & { cognition?: EmaCognitionConfig; model?: EmaModelConfig },
  id: string,
) {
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
