import type { ChannelChatEvent } from "../channel";
import type { Server } from "../server";

export interface IngressAcceptedDTO {
  schemaVersion: 1;
  requestId: string;
  correlationId: string;
  idempotencyKey: string;
  accepted: true;
  persisted: true;
  duplicate: boolean;
  processing: "pending" | "deferred_until_wake";
  httpSemantics: "2xx=persisted_not_processed_or_delivered";
  inboxId: string;
}
export function stableIngressKey(input: {
  realm: string;
  connector: string;
  conversationId: number;
  externalMessageId: string;
}): string {
  const id = input.externalMessageId.trim();
  if (!id) throw new Error("INGRESS_STABLE_ID_REQUIRED");
  return `${input.realm}|${input.connector}|${input.conversationId}|${id}`;
}
export async function validateIngressRoute(
  server: Server,
  actorId: number,
  event: ChannelChatEvent,
  conversationId: number,
): Promise<{ realm: "default" | "sandbox"; ownerUserId: number }> {
  const isolation = server.runtimeIsolation;
  if (isolation.realm === "sandbox" && event.channel !== "web")
    throw new Error("SANDBOX_REAL_CHANNEL_BLOCKED");
  const conversation =
    await server.dbService.conversationDB.getConversation(conversationId);
  if (
    !conversation ||
    conversation.actorId !== actorId ||
    conversation.session !== event.session
  )
    throw new Error("INGRESS_CONVERSATION_SCOPE_MISMATCH");
  const parsed = (await import("../channel/utils")).resolveSession(
    conversation.session,
  );
  if (!parsed || parsed.channel !== event.channel)
    throw new Error("INGRESS_CONNECTOR_SCOPE_MISMATCH");
  const ownerUserId =
    await server.dbService.userOwnActorDB.getActorOwner(actorId);
  if (ownerUserId === null) throw new Error("INGRESS_ACTOR_OWNER_MISSING");
  if (event.channel === "web") {
    if (event.speaker.uid !== String(ownerUserId))
      throw new Error("INGRESS_IDENTITY_NOT_AUTHORIZED");
  } else {
    const binding =
      await server.dbService.externalIdentityBindingDB.getExternalIdentityBindingByUid(
        event.speaker.uid,
        event.channel,
      );
    if (!binding || binding.userId !== ownerUserId)
      throw new Error("INGRESS_IDENTITY_NOT_AUTHORIZED");
  }
  return { realm: isolation.realm, ownerUserId };
}
