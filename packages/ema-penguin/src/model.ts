import { cognitionFor, type EmaCognitionConfig } from "@prism-shadow/ema-cognition/profile.js";

export interface EmaPersonaModelOverride {
  provider?: string;
  modelId?: string;
  thinkingLevel?: "low" | "medium" | "high" | "xhigh" | "max";
}

export interface EmaModelConfig extends EmaPersonaModelOverride {
  personas?: Record<string, EmaPersonaModelOverride>;
}

function parseOptionalModelOverride(raw: unknown): EmaPersonaModelOverride | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const provider = typeof obj.provider === "string" ? obj.provider.trim() : undefined;
  const modelId =
    typeof obj.model_id === "string"
      ? obj.model_id.trim()
      : typeof obj.modelId === "string"
        ? obj.modelId.trim()
        : undefined;
  const rawThinking =
    typeof obj.thinking_level === "string"
      ? obj.thinking_level.trim()
      : typeof obj.thinkingLevel === "string"
        ? obj.thinkingLevel.trim()
        : undefined;
  const validThinking = new Set(["low", "medium", "high", "xhigh", "max"]);
  const thinkingLevel =
    rawThinking && validThinking.has(rawThinking)
      ? (rawThinking as EmaPersonaModelOverride["thinkingLevel"])
      : undefined;
  if (!provider && !modelId && !thinkingLevel) return undefined;
  return {
    ...(provider ? { provider } : {}),
    ...(modelId ? { modelId } : {}),
    ...(thinkingLevel ? { thinkingLevel } : {}),
  };
}

export function parseModelConfig(raw: unknown): EmaModelConfig | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const base = parseOptionalModelOverride(obj) ?? {};
  let personas: Record<string, EmaPersonaModelOverride> | undefined;
  if (obj.personas && typeof obj.personas === "object" && !Array.isArray(obj.personas)) {
    const map: Record<string, EmaPersonaModelOverride> = {};
    for (const [pid, val] of Object.entries(obj.personas as Record<string, unknown>)) {
      const parsed = parseOptionalModelOverride(val);
      if (parsed) map[pid] = parsed;
    }
    if (Object.keys(map).length > 0) personas = map;
  }
  if (!base.provider && !base.modelId && !base.thinkingLevel && !personas) return undefined;
  return {
    ...base,
    ...(personas ? { personas } : {}),
  };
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
