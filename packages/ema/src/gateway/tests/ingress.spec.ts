import { describe, expect, test } from "vitest";
import { stableIngressKey, validateIngressRoute } from "../ingress";
const event: any = {
  kind: "chat",
  channel: "qq",
  session: "qq-chat-same-uid",
  channelMessageId: "m",
  speaker: { uid: "same-uid" },
  inputs: [],
};
describe("channel ingress scope", () => {
  test("stable key includes realm connector conversation and external ID", () => {
    expect(
      stableIngressKey({
        realm: "default",
        connector: "qq",
        conversationId: 7,
        externalMessageId: "42",
      }),
    ).toBe("default|qq|7|42");
    expect(() =>
      stableIngressKey({
        realm: "default",
        connector: "qq",
        conversationId: 7,
        externalMessageId: "",
      }),
    ).toThrow("INGRESS_STABLE_ID_REQUIRED");
  });
  test("same UID does not cross connector and owner binding", async () => {
    const server: any = {
      runtimeIsolation: { realm: "default" },
      dbService: {
        conversationDB: {
          getConversation: async () => ({
            id: 7,
            actorId: 1,
            session: event.session,
          }),
        },
        userOwnActorDB: { getActorOwner: async () => 10 },
        externalIdentityBindingDB: {
          getExternalIdentityBindingByUid: async (
            uid: string,
            channel: string,
          ) => (channel === "qq" ? { uid, channel, userId: 10 } : null),
        },
      },
    };
    await expect(validateIngressRoute(server, 1, event, 7)).resolves.toEqual({
      realm: "default",
      ownerUserId: 10,
    });
    await expect(
      validateIngressRoute(server, 1, { ...event, channel: "wechat" }, 7),
    ).rejects.toThrow("INGRESS_CONNECTOR_SCOPE_MISMATCH");
  });
  test("sandbox real callbacks fail closed before writes", async () => {
    const server: any = { runtimeIsolation: { realm: "sandbox" } };
    await expect(validateIngressRoute(server, 1, event, 7)).rejects.toThrow(
      "SANDBOX_REAL_CHANNEL_BLOCKED",
    );
  });
});
