import { describe, expect, test, vi } from "vitest";
import { RelationshipService } from "../service";
import type { Server } from "../../server";
import type { ActorChatInput } from "../../actor";

function input(uid: string, msgId: number, text: string): ActorChatInput {
  return {
    kind: "chat",
    conversationId: 2,
    msgId,
    channelMessageId: String(msgId),
    speaker: { session: `qq-chat-${uid}`, uid, name: uid },
    inputs: [{ type: "text", text }],
    time: 1000 + msgId,
  };
}

test("captures explicit evidence idempotently and isolates people", async () => {
  const events: any[] = [];
  const states = new Map<string, any>();
  const server = {
    dbService: {
      relationshipDB: {
        getRelationshipState: vi.fn(
          async (_actorId, personId) => states.get(personId) ?? null,
        ),
        appendRelationshipEvent: vi.fn(async (event) => {
          const existing = events.find(
            (item) => item.idempotencyKey === event.idempotencyKey,
          );
          if (existing) return existing.id;
          events.push({ ...event, id: events.length + 1 });
          return events.length;
        }),
        upsertRelationshipState: vi.fn(async (state) => {
          states.set(state.personId, structuredClone(state));
          return 1;
        }),
        listRelationshipEvents: vi.fn(async () => []),
      },
    },
  } as unknown as Server;
  const service = new RelationshipService(server);

  await service.captureExplicitEvents(
    1,
    input("a", 1, "以后叫我小雨，我以为你会把我忘了"),
  );
  await service.captureExplicitEvents(
    1,
    input("a", 1, "以后叫我小雨，我以为你会把我忘了"),
  );
  await service.captureExplicitEvents(1, input("b", 2, "请不要再催我"));

  expect(events.filter((item) => item.personId.endsWith(":a"))).toHaveLength(2);
  expect(events.filter((item) => item.personId.endsWith(":b"))).toHaveLength(1);
  expect(states.size).toBe(2);
});
