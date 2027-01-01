import * as fs from "node:fs";
import * as path from "node:path";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import { DEFAULT_PENGUIN_PROJECT_ID } from "@prism-shadow/ema-penguin/paths.js";
import {
  assertSafeId,
  getDataRootOverride,
  warnNonFatal,
  type UseEmaRuntimeOptions,
} from "../shared.js";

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

export function actorModelPreference(cfg: EmaGlobalConfig | undefined, id: string,
  explicit?: { provider?: string; modelId?: string }) {
  const defaults = cfg?.model;
  const local = defaults?.personas?.[id];
  return {
    provider: explicit?.provider?.trim() || local?.provider?.trim() || defaults?.provider?.trim(),
    modelId: explicit?.modelId?.trim() || local?.modelId?.trim() || defaults?.modelId?.trim(),
    thinkingLevel: local?.thinkingLevel || defaults?.thinkingLevel || "low",
  };
}

// Read the same project model for chat and metered observation. Only the
// metered caller requires a price; loading a turn must not migrate the file.
export async function projectChatModel(dataRoot: string, projectId: string, preferred: ReturnType<typeof actorModelPreference>) {
  const { projectConfigPath, parseProjectConfigToml, projectConfigFromTable, getModel } =
    await import("@prismshadow/penguin-core");
  const file = projectConfigPath(dataRoot, assertSafeId(projectId, "project id"));
  const config = projectConfigFromTable(file, parseProjectConfigToml(fs.readFileSync(file, "utf8")));
  const provider = preferred.provider || config.default_model?.provider;
  const modelId = preferred.modelId || config.default_model?.model_id;
  if (!provider || !modelId || !isChatCapableModelId(modelId)) throw Error("model_missing");
  const entry = getModel(config, { provider, model_id: modelId });
  if (!entry) throw Error("model_missing");
  return { config, entry };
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

export async function listAvailableChatModels(
  runtime?: UseEmaRuntimeOptions,
  projectId = DEFAULT_PENGUIN_PROJECT_ID,
): Promise<{
  models: ChatModelOption[];
  recommended: ChatModelOption | null;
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
      return { models: [], recommended: null };
    }
    const payload = (await res.json()) as {
      providers?: Record<string, { apiKeyMasked?: string; apiKey?: string }>;
      models?: Array<{
        provider?: string;
        modelId?: string;
        displayName?: string;
        apiKeyMasked?: string;
        credential?: { apiKeyMasked?: string };
        effective?: { apiKeyMasked?: string };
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
      const configured = Boolean(
        provInfo?.apiKeyMasked ||
          provInfo?.apiKey ||
          m.apiKeyMasked ||
          m.credential?.apiKeyMasked ||
          m.effective?.apiKeyMasked,
      );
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
    };
  } catch (err) {
    warnNonFatal("model-catalog:list", err);
    return { models: [], recommended: null };
  }
}
