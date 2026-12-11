import * as fs from "node:fs";
import * as path from "node:path";
import {
  getDataRootOverride,
  warnNonFatal,
  type UseEmaRuntimeOptions,
} from "../shared.js";
import { getPersonaModelConfig } from "./persona-store.js";

export interface ChatModelOption {
  provider: string;
  modelId: string;
  displayName: string;
  configured: boolean;
}

const NON_CHAT_MODEL_RE =
  /(?:^|[-_/:])(image|tts|asr|search|fetch|embedding|embed|rerank|whisper|moderation|nano-banana)(?:$|[-_/:])/i;

export function isChatCapableModelId(modelId: string): boolean {
  const id = (modelId || "").trim();
  if (!id) return false;
  return !NON_CHAT_MODEL_RE.test(id);
}

/**
 * Ranks chat models with Gemini series first:
 *   neon > argon > gemini-3.8-flash > carbon > other gemini-4 > other gemini > other chat models.
 */
export function rankChatModel(
  model: Pick<ChatModelOption, "provider" | "modelId" | "configured">,
): number {
  const id = model.modelId.toLowerCase();
  const providerPenalty = model.configured ? 0 : 10_000;
  const penguinGoBonus = model.provider === "penguin-go" ? 0 : 2;

  let tier = 200;
  if (id.includes("neon")) tier = 10;
  else if (id.includes("argon")) tier = 20;
  else if (id.includes("gemini-3.8-flash") || id.includes("gemini-3.8")) tier = 30;
  else if (id.includes("carbon")) tier = 40;
  else if (id.includes("gemini-4")) tier = 50;
  else if (id.includes("gemini-3.7")) tier = 60;
  else if (id.includes("gemini-3.6")) tier = 65;
  else if (id.includes("gemini-3.5-flash-lite")) tier = 75;
  else if (id.includes("gemini-3.5")) tier = 70;
  else if (id.includes("gemini-3.1-pro")) tier = 80;
  else if (id.includes("gemini-3.1")) tier = 85;
  else if (id.includes("gemini")) tier = 90;
  else if (id.includes("deepseek-flash") || id.includes("deepseek-v4-flash")) tier = 210;
  else if (id.includes("deepseek")) tier = 220;

  return providerPenalty + tier + penguinGoBonus;
}

export function sortChatModels<T extends ChatModelOption>(models: readonly T[]): T[] {
  return [...models].sort((a, b) => {
    const diff = rankChatModel(a) - rankChatModel(b);
    if (diff !== 0) return diff;
    return `${a.provider}/${a.modelId}`.localeCompare(`${b.provider}/${b.modelId}`);
  });
}

export function resolvePenguinServerConnection(dataRoot?: string): {
  baseUrl: string;
  token: string;
} {
  const root = dataRoot ?? getDataRootOverride() ?? process.env.PENGUIN_HOME;
  let baseUrl = process.env.PENGUIN_API_URL || "";
  let token = process.env.PENGUIN_API_TOKEN || "";

  if (root) {
    const lockPath = path.join(root, "server.lock");
    if (!baseUrl && fs.existsSync(lockPath)) {
      try {
        const lock = JSON.parse(fs.readFileSync(lockPath, "utf-8")) as {
          port?: number;
          host?: string;
        };
        if (lock?.port) {
          baseUrl = `http://localhost:${lock.port}`;
        }
      } catch (err) {
        warnNonFatal("model-catalog:server-lock", err);
      }
    }
    const tokenPath = path.join(root, "api-token");
    if (!token && fs.existsSync(tokenPath)) {
      try {
        token = fs.readFileSync(tokenPath, "utf-8").trim();
      } catch (err) {
        warnNonFatal("model-catalog:api-token", err);
      }
    }
  }

  return {
    baseUrl: (baseUrl || "http://localhost:7364").replace(/\/+$/, ""),
    token: token.trim(),
  };
}

const LIGHT_MODEL_TIERS: ReadonlyArray<string> = [
  "deepseek-flash",
  "gemini-3.1-flash-lite",
  "gemini-3.5-flash-lite",
  "deepseek-v4-flash",
  "gemini-3.8-flash",
];

function normalizeCatalogModelId(modelId: string): string {
  return (modelId || "")
    .trim()
    .toLowerCase()
    .replace(/^(?:google|penguin-go)\//, "");
}

function getLightModelTierIndex(modelId: string): number {
  const norm = normalizeCatalogModelId(modelId);
  const exactIdx = LIGHT_MODEL_TIERS.indexOf(norm);
  if (exactIdx >= 0) return exactIdx;
  for (let i = 0; i < LIGHT_MODEL_TIERS.length; i++) {
    if (norm.includes(LIGHT_MODEL_TIERS[i])) return i;
  }
  return -1;
}

export function pickRecommendedLightModel<T extends ChatModelOption>(
  models: readonly T[],
): T | null {
  const chatCapable = models.filter((m) => isChatCapableModelId(m.modelId));
  if (chatCapable.length === 0) return null;
  const configuredModels = chatCapable.filter((m) => m.configured);
  const pool = configuredModels.length > 0 ? configuredModels : chatCapable;

  for (let tierIdx = 0; tierIdx < LIGHT_MODEL_TIERS.length; tierIdx++) {
    const matches = pool.filter((m) => getLightModelTierIndex(m.modelId) === tierIdx);
    if (matches.length > 0) {
      const penguinGo = matches.find((m) => m.provider === "penguin-go");
      return penguinGo ?? matches[0];
    }
  }

  return sortChatModels(pool)[0] ?? null;
}

export async function listAvailableChatModels(
  runtime?: UseEmaRuntimeOptions,
  projectId = "default_project",
): Promise<{
  models: ChatModelOption[];
  recommended: ChatModelOption | null;
  recommendedLight: ChatModelOption | null;
}> {
  const { baseUrl, token } = resolvePenguinServerConnection(runtime?.dataRoot);
  try {
    const res = await fetch(
      `${baseUrl}/api/projects/${encodeURIComponent(projectId)}/models`,
      {
        headers: token ? { authorization: `Bearer ${token}` } : {},
        signal: AbortSignal.timeout(4000),
      },
    );
    if (!res.ok) {
      return { models: [], recommended: null, recommendedLight: null };
    }
    const payload = (await res.json()) as {
      providers?: Record<string, { apiKeyMasked?: string; apiKey?: string }>;
      models?: Array<{
        provider?: string;
        modelId?: string;
        displayName?: string;
        apiKeyMasked?: string;
      }>;
    };
    const providers = payload.providers ?? {};
    const seen = new Set<string>();
    const allChat: ChatModelOption[] = [];

    for (const m of payload.models ?? []) {
      const provider = String(m.provider || "").trim();
      const modelId = String(m.modelId || "").trim();
      if (!provider || !modelId || !isChatCapableModelId(modelId)) continue;
      const key = `${provider}::${modelId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const provInfo = providers[provider];
      const configured = Boolean(provInfo?.apiKeyMasked || provInfo?.apiKey || m.apiKeyMasked);
      allChat.push({
        provider,
        modelId,
        displayName: (m.displayName || "").trim() || modelId,
        configured,
      });
    }

    const configuredModels = allChat.filter((m) => m.configured);
    const chosen = configuredModels.length > 0 ? configuredModels : allChat;
    const sorted = sortChatModels(chosen);
    return {
      models: sorted,
      recommended: sorted[0] ?? null,
      recommendedLight: pickRecommendedLightModel(sorted),
    };
  } catch (err) {
    warnNonFatal("model-catalog:list", err);
    return { models: [], recommended: null, recommendedLight: null };
  }
}

export type EffectiveModelSource = "override" | "configured" | "recommended" | "fallback";

export interface EffectivePersonaModel {
  provider: string;
  modelId: string;
  source: EffectiveModelSource;
}

export async function resolveEffectivePersonaModel(
  personaId: string,
  personasDir: string,
  runtime?: UseEmaRuntimeOptions,
  projectId = "default_project",
  override?: { provider?: string; modelId?: string },
  preloadedAvailable?: {
    models: ChatModelOption[];
    recommended: ChatModelOption | null;
  },
): Promise<EffectivePersonaModel> {
  const ovProvider = typeof override?.provider === "string" ? override.provider.trim() : "";
  const ovModelId = typeof override?.modelId === "string" ? override.modelId.trim() : "";
  if (ovProvider && ovModelId) {
    return { provider: ovProvider, modelId: ovModelId, source: "override" };
  }

  const available = preloadedAvailable ?? (await listAvailableChatModels(runtime, projectId));
  const configured = getPersonaModelConfig(personaId, personasDir);
  if (configured?.provider && configured?.modelId) {
    if (available.models.length === 0) {
      return {
        provider: configured.provider,
        modelId: configured.modelId,
        source: "configured",
      };
    }
    const stillAvailable = available.models.some(
      (m) => m.provider === configured.provider && m.modelId === configured.modelId,
    );
    if (stillAvailable) {
      return {
        provider: configured.provider,
        modelId: configured.modelId,
        source: "configured",
      };
    }
    warnNonFatal(
      "model-catalog:resolveEffectivePersonaModel",
      `Configured model ${configured.provider}/${configured.modelId} for persona ${personaId} is not in available models; falling back.`,
    );
  }

  if (available.recommended?.provider && available.recommended?.modelId) {
    return {
      provider: available.recommended.provider,
      modelId: available.recommended.modelId,
      source: "recommended",
    };
  }

  return {
    provider: "penguin-go",
    modelId: "gemini-4-argon",
    source: "fallback",
  };
}


export type EffectiveLightModelSource =
  | "override"
  | "configured"
  | "auto_light"
  | "recommended"
  | "fallback";

export interface EffectivePersonaLightModel {
  provider: string;
  modelId: string;
  source: EffectiveLightModelSource;
}

export async function resolveEffectivePersonaLightModel(
  personaId: string,
  personasDir: string,
  runtime?: UseEmaRuntimeOptions,
  projectId = "default_project",
  override?: { provider?: string; modelId?: string },
  preloadedAvailable?: {
    models: ChatModelOption[];
    recommended: ChatModelOption | null;
    recommendedLight?: ChatModelOption | null;
  },
): Promise<EffectivePersonaLightModel> {
  const ovProvider = typeof override?.provider === "string" ? override.provider.trim() : "";
  const ovModelId = typeof override?.modelId === "string" ? override.modelId.trim() : "";
  if (ovProvider && ovModelId) {
    return { provider: ovProvider, modelId: ovModelId, source: "override" };
  }

  const available = preloadedAvailable ?? (await listAvailableChatModels(runtime, projectId));
  const configured = getPersonaModelConfig(personaId, personasDir);
  if (configured?.lightProvider && configured?.lightModelId) {
    if (available.models.length === 0) {
      return {
        provider: configured.lightProvider,
        modelId: configured.lightModelId,
        source: "configured",
      };
    }
    const stillAvailable = available.models.some(
      (m) =>
        m.provider === configured.lightProvider && m.modelId === configured.lightModelId,
    );
    if (stillAvailable) {
      return {
        provider: configured.lightProvider,
        modelId: configured.lightModelId,
        source: "configured",
      };
    }
    warnNonFatal(
      "model-catalog:resolveEffectivePersonaLightModel",
      `Configured light model ${configured.lightProvider}/${configured.lightModelId} for persona ${personaId} is not in available models; falling back.`,
    );
  }

  const picked =
    available.recommendedLight !== undefined
      ? available.recommendedLight
      : pickRecommendedLightModel(available.models);
  if (picked?.provider && picked?.modelId) {
    const isAutoLightTier = getLightModelTierIndex(picked.modelId) >= 0;
    return {
      provider: picked.provider,
      modelId: picked.modelId,
      source: isAutoLightTier ? "auto_light" : "recommended",
    };
  }

  if (available.recommended?.provider && available.recommended?.modelId) {
    return {
      provider: available.recommended.provider,
      modelId: available.recommended.modelId,
      source: "recommended",
    };
  }

  return {
    provider: "penguin-go",
    modelId: "gemini-3.8-flash",
    source: "fallback",
  };
}
