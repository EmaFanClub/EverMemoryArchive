import type {
  ActorActivityUpdateResponse,
  ActorConversationMutationResponse,
  ActorConversationPatchRequest,
  ActorConversationResponse,
  ActorConversationSaveRequest,
  ActorDeleteResponse,
  CreateActorRequest,
  CreateActorResponse,
  ActorLlmCheckResponse,
  ActorLlmConfig,
  ActorLlmSaveResponse,
  ActorLifeLogResponse,
  ActorListResponse,
  ActorQQConnectionStatusResponse,
  ActorQQConnectionSyncReason,
  ActorQQConfig,
  ActorQQConversationCreateRequest,
  ActorQQEnabledUpdateResponse,
  ActorQQConversationMutationResponse,
  ActorQQConversationPatchRequest,
  ActorQQSaveResponse,
  ActorWechatConfig,
  ActorWechatConnectionSyncReason,
  ActorWechatConnectionStatusResponse,
  ActorWechatEnabledUpdateResponse,
  ActorWechatConversationCreateRequest,
  ActorWechatConversationMutationResponse,
  ActorWechatConversationPatchRequest,
  ActorWechatSaveResponse,
  ActorSettingsResponse,
  ActorStickerCreateRequest,
  ActorStickerListResponse,
  ActorStickerPackCreateRequest,
  ActorStickerPackPatchRequest,
  ActorStickerPatchRequest,
  ActorStickerMutationResponse,
  ActorTrainingClearResponse,
  ActorTrainingStartResponse,
  ActorTokenUsageSummaryResponse,
  ActorWebSearchConfig,
  ActorWebSearchSaveResponse,
  DashboardOverviewResponse,
  GlobalAccessTokenSaveResponse,
  GlobalEmbeddingCheckResponse,
  GlobalEmbeddingServiceConfig,
  GlobalLlmConfig,
  GlobalEmbeddingSaveResponse,
  GlobalLlmCheckResponse,
  GlobalLlmSaveResponse,
  GlobalSettingsResponse,
  OwnerQqBindingSaveResponse,
  OwnerResponse,
  TokenUsageRange,
} from "@/types/dashboard/v1beta1";

async function fetchJson<T>(input: string, init?: RequestInit): Promise<T> {
  const response = await fetch(input, init);
  const contentType = response.headers.get("content-type") ?? "";
  const payload = contentType.includes("application/json")
    ? await response.json().catch(() => null)
    : await response.text().catch(() => "");

  if (!response.ok) {
    throw new Error(
      extractMessage(payload) || `${response.status} ${response.statusText}`,
    );
  }

  return payload as T;
}

function extractMessage(payload: unknown) {
  if (typeof payload === "string") {
    return payload.trim();
  }
  if (!payload || typeof payload !== "object") {
    return null;
  }

  const record = payload as Record<string, unknown>;
  if (typeof record.message === "string") {
    return record.message;
  }
  if (
    record.error &&
    typeof record.error === "object" &&
    typeof (record.error as Record<string, unknown>).message === "string"
  ) {
    return (record.error as Record<string, string>).message;
  }
  return null;
}

export async function getDashboardOverview() {
  const [owner, actors] = await Promise.all([
    fetchJson<OwnerResponse>("/api/v1beta1/owner", {
      method: "GET",
    }),
    fetchJson<ActorListResponse>("/api/v1beta1/actors", {
      method: "GET",
    }),
  ]);
  return {
    apiVersion: "v1beta1",
    generatedAt: actors.generatedAt,
    user: owner.user,
    actors: actors.actors,
  } satisfies DashboardOverviewResponse;
}

export function createActor(request: CreateActorRequest) {
  return fetchJson<CreateActorResponse>("/api/v1beta1/actors", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

export function deleteActor(actorId: string) {
  return fetchJson<ActorDeleteResponse>(
    `/api/v1beta1/actors/${encodeURIComponent(actorId)}`,
    {
      method: "DELETE",
    },
  );
}

export function getActorLifeLog(actorId: string, init?: RequestInit) {
  return fetchJson<ActorLifeLogResponse>(
    `/api/v1beta1/actors/${encodeURIComponent(actorId)}/life-log`,
    { method: "GET", ...init },
  );
}

export function getActorSettings(actorId: string) {
  return fetchJson<ActorSettingsResponse>(
    `/api/v1beta1/actors/${encodeURIComponent(actorId)}/settings`,
    {
      method: "GET",
    },
  );
}

export function getGlobalSettings() {
  return fetchJson<GlobalSettingsResponse>("/api/v1beta1/settings/global", {
    method: "GET",
  });
}

export function updateActorActivity(actorId: string, enabled: boolean) {
  return fetchJson<ActorActivityUpdateResponse>(
    `/api/v1beta1/actors/${encodeURIComponent(actorId)}/runtime`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled }),
    },
  );
}

export function startActorTraining(actorId: string) {
  return fetchJson<ActorTrainingStartResponse>(
    `/api/v1beta1/actors/${encodeURIComponent(actorId)}/training`,
    {
      method: "POST",
    },
  );
}

export function clearActorTraining(actorId: string) {
  return fetchJson<ActorTrainingClearResponse>(
    `/api/v1beta1/actors/${encodeURIComponent(actorId)}/training`,
    {
      method: "DELETE",
    },
  );
}

export function getActorTokenUsage(
  actorId: string,
  range: TokenUsageRange,
  init?: RequestInit,
) {
  const params = new URLSearchParams({ range });
  return fetchJson<ActorTokenUsageSummaryResponse>(
    `/api/v1beta1/actors/${encodeURIComponent(actorId)}/token-usage?${params}`,
    {
      method: "GET",
      ...init,
    },
  );
}

export function getActorStickers(actorId: string) {
  return fetchJson<ActorStickerListResponse>(
    `/api/v1beta1/actors/${encodeURIComponent(actorId)}/stickers`,
    {
      method: "GET",
    },
  );
}

export function createActorStickerPack(
  actorId: string,
  request: ActorStickerPackCreateRequest,
) {
  return fetchJson<ActorStickerMutationResponse>(
    `/api/v1beta1/actors/${encodeURIComponent(actorId)}/stickers`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
    },
  );
}

export function importActorStickerPack(actorId: string, file: File) {
  const form = new FormData();
  form.append("file", file);
  return fetchJson<ActorStickerMutationResponse>(
    `/api/v1beta1/actors/${encodeURIComponent(actorId)}/stickers/import`,
    {
      method: "POST",
      body: form,
    },
  );
}

export function createActorSticker(
  actorId: string,
  packDirName: string,
  request: ActorStickerCreateRequest,
  file: File,
) {
  const form = new FormData();
  form.append("id", request.id);
  form.append("name", request.name);
  form.append("description", request.description);
  form.append("file", file);
  return fetchJson<ActorStickerMutationResponse>(
    `/api/v1beta1/actors/${encodeURIComponent(actorId)}/stickers/${encodeURIComponent(packDirName)}/items`,
    {
      method: "POST",
      body: form,
    },
  );
}

export async function exportActorStickerPack(
  actorId: string,
  packDirName: string,
) {
  const response = await fetch(
    `/api/v1beta1/actors/${encodeURIComponent(actorId)}/stickers/${encodeURIComponent(packDirName)}/export`,
    {
      method: "GET",
    },
  );
  const contentType = response.headers.get("content-type") ?? "";
  if (!response.ok) {
    const payload = contentType.includes("application/json")
      ? await response.json().catch(() => null)
      : await response.text().catch(() => "");
    throw new Error(
      extractMessage(payload) || `${response.status} ${response.statusText}`,
    );
  }

  return {
    blob: await response.blob(),
    fileName:
      fileNameFromContentDisposition(
        response.headers.get("content-disposition"),
      ) ?? "stickers.emapack",
  };
}

export function deleteActorStickerPack(actorId: string, packDirName: string) {
  return fetchJson<ActorStickerMutationResponse>(
    `/api/v1beta1/actors/${encodeURIComponent(actorId)}/stickers/${encodeURIComponent(packDirName)}`,
    {
      method: "DELETE",
    },
  );
}

export function patchActorStickerPack(
  actorId: string,
  packDirName: string,
  patch: ActorStickerPackPatchRequest,
) {
  return fetchJson<ActorStickerMutationResponse>(
    `/api/v1beta1/actors/${encodeURIComponent(actorId)}/stickers/${encodeURIComponent(packDirName)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    },
  );
}

function fileNameFromContentDisposition(value: string | null): string | null {
  if (!value) {
    return null;
  }
  const encoded = value.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  if (encoded) {
    try {
      return decodeURIComponent(encoded);
    } catch {
      return encoded;
    }
  }
  return value.match(/filename="([^"]+)"/i)?.[1] ?? null;
}

export function patchActorSticker(
  actorId: string,
  packDirName: string,
  stickerId: string,
  patch: ActorStickerPatchRequest,
) {
  return fetchJson<ActorStickerMutationResponse>(
    `/api/v1beta1/actors/${encodeURIComponent(actorId)}/stickers/${encodeURIComponent(packDirName)}/items/${encodeURIComponent(stickerId)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    },
  );
}

export function deleteActorSticker(
  actorId: string,
  packDirName: string,
  stickerId: string,
) {
  return fetchJson<ActorStickerMutationResponse>(
    `/api/v1beta1/actors/${encodeURIComponent(actorId)}/stickers/${encodeURIComponent(packDirName)}/items/${encodeURIComponent(stickerId)}`,
    {
      method: "DELETE",
    },
  );
}

export function getActorConversation(actorId: string, session: string) {
  return fetchJson<ActorConversationResponse>(
    `/api/v1beta1/actors/${encodeURIComponent(actorId)}/conversations/${encodeURIComponent(session)}`,
    {
      method: "GET",
    },
  );
}

export function saveActorConversation(
  actorId: string,
  session: string,
  conversation: ActorConversationSaveRequest["conversation"],
) {
  return fetchJson<ActorConversationMutationResponse>(
    `/api/v1beta1/actors/${encodeURIComponent(actorId)}/conversations/${encodeURIComponent(session)}`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ conversation }),
    },
  );
}

export function patchActorConversation(
  actorId: string,
  session: string,
  patch: ActorConversationPatchRequest["patch"],
) {
  return fetchJson<ActorConversationMutationResponse>(
    `/api/v1beta1/actors/${encodeURIComponent(actorId)}/conversations/${encodeURIComponent(session)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ patch }),
    },
  );
}

export function runActorLlmCheck(
  actorId: string,
  config: ActorLlmConfig,
  attempt = 0,
) {
  return fetchJson<ActorLlmCheckResponse>(
    `/api/v1beta1/actors/${encodeURIComponent(actorId)}/settings/llm/probes`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        attempt,
        config,
      }),
    },
  );
}

export function saveActorLlmConfig(
  actorId: string,
  config: ActorLlmConfig | null,
) {
  return fetchJson<ActorLlmSaveResponse>(
    `/api/v1beta1/actors/${encodeURIComponent(actorId)}/settings/llm`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ config }),
    },
  );
}

export function runGlobalLlmCheck(config: GlobalLlmConfig, attempt = 0) {
  return fetchJson<GlobalLlmCheckResponse>(
    "/api/v1beta1/settings/global/llm/probes",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        attempt,
        config,
      }),
    },
  );
}

export function saveGlobalLlmConfig(config: GlobalLlmConfig) {
  return fetchJson<GlobalLlmSaveResponse>("/api/v1beta1/settings/global/llm", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ config }),
  });
}

export function runGlobalEmbeddingCheck(
  config: GlobalEmbeddingServiceConfig,
  attempt = 0,
) {
  return fetchJson<GlobalEmbeddingCheckResponse>(
    "/api/v1beta1/settings/global/embedding/probes",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        attempt,
        config,
      }),
    },
  );
}

export function saveGlobalEmbeddingConfig(
  config: GlobalEmbeddingServiceConfig,
) {
  return fetchJson<GlobalEmbeddingSaveResponse>(
    "/api/v1beta1/settings/global/embedding",
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ config }),
    },
  );
}

export function saveOwnerQqBinding(uid: string) {
  return fetchJson<OwnerQqBindingSaveResponse>(
    "/api/v1beta1/owner/identity-bindings/qq",
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ uid }),
    },
  );
}

export function saveGlobalAccessToken(token: string) {
  return fetchJson<GlobalAccessTokenSaveResponse>(
    "/api/v1beta1/settings/global/access-token",
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    },
  );
}

export function saveActorWebSearchConfig(
  actorId: string,
  config: ActorWebSearchConfig,
) {
  return fetchJson<ActorWebSearchSaveResponse>(
    `/api/v1beta1/actors/${encodeURIComponent(actorId)}/settings/web-search`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ config }),
    },
  );
}

export function saveActorQqConfig(actorId: string, config: ActorQQConfig) {
  return fetchJson<ActorQQSaveResponse>(
    `/api/v1beta1/actors/${encodeURIComponent(actorId)}/channels/qq`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ config }),
    },
  );
}

export function updateActorQqEnabled(actorId: string, enabled: boolean) {
  return fetchJson<ActorQQEnabledUpdateResponse>(
    `/api/v1beta1/actors/${encodeURIComponent(actorId)}/channels/qq`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled }),
    },
  );
}

export function createActorQqConversation(
  actorId: string,
  conversation: ActorQQConversationCreateRequest["conversation"],
) {
  return fetchJson<ActorQQConversationMutationResponse>(
    `/api/v1beta1/actors/${encodeURIComponent(actorId)}/channels/qq/conversations`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ conversation }),
    },
  );
}

export function patchActorQqConversation(
  actorId: string,
  conversationId: string,
  patch: ActorQQConversationPatchRequest["patch"],
) {
  return fetchJson<ActorQQConversationMutationResponse>(
    `/api/v1beta1/actors/${encodeURIComponent(actorId)}/channels/qq/conversations/${encodeURIComponent(conversationId)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ patch }),
    },
  );
}

export function deleteActorQqConversation(
  actorId: string,
  conversationId: string,
) {
  return fetchJson<ActorQQConversationMutationResponse>(
    `/api/v1beta1/actors/${encodeURIComponent(actorId)}/channels/qq/conversations/${encodeURIComponent(conversationId)}`,
    {
      method: "DELETE",
    },
  );
}

export function syncActorQqConnectionStatus(
  actorId: string,
  reason: ActorQQConnectionSyncReason,
) {
  return fetchJson<ActorQQConnectionStatusResponse>(
    `/api/v1beta1/actors/${encodeURIComponent(actorId)}/channels/qq/connection-syncs`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason }),
    },
  );
}

export function saveActorWechatConfig(
  actorId: string,
  config: ActorWechatConfig,
) {
  return fetchJson<ActorWechatSaveResponse>(
    `/api/v1beta1/actors/${encodeURIComponent(actorId)}/channels/wechat`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ config }),
    },
  );
}

export function updateActorWechatEnabled(actorId: string, enabled: boolean) {
  return fetchJson<ActorWechatEnabledUpdateResponse>(
    `/api/v1beta1/actors/${encodeURIComponent(actorId)}/channels/wechat`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled }),
    },
  );
}

export function createActorWechatConversation(
  actorId: string,
  conversation: ActorWechatConversationCreateRequest["conversation"],
) {
  return fetchJson<ActorWechatConversationMutationResponse>(
    `/api/v1beta1/actors/${encodeURIComponent(actorId)}/channels/wechat/conversations`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ conversation }),
    },
  );
}

export function patchActorWechatConversation(
  actorId: string,
  conversationId: string,
  patch: ActorWechatConversationPatchRequest["patch"],
) {
  return fetchJson<ActorWechatConversationMutationResponse>(
    `/api/v1beta1/actors/${encodeURIComponent(actorId)}/channels/wechat/conversations/${encodeURIComponent(conversationId)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ patch }),
    },
  );
}

export function deleteActorWechatConversation(
  actorId: string,
  conversationId: string,
) {
  return fetchJson<ActorWechatConversationMutationResponse>(
    `/api/v1beta1/actors/${encodeURIComponent(actorId)}/channels/wechat/conversations/${encodeURIComponent(conversationId)}`,
    { method: "DELETE" },
  );
}

export function syncActorWechatConnectionStatus(
  actorId: string,
  reason: ActorWechatConnectionSyncReason,
) {
  return fetchJson<ActorWechatConnectionStatusResponse>(
    `/api/v1beta1/actors/${encodeURIComponent(actorId)}/channels/wechat/connection-syncs`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason }),
    },
  );
}
