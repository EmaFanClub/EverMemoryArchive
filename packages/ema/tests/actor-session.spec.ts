import { expect, it } from "vitest";
import { runActorSession, type ActorSession } from "../src/cognition/actor-session.js";
import { actorDialogue, committedActorTurns, memoryScope } from "../src/cognition/actor-memory.js";
import { turnsToMemoryItems } from "../src/dreaming/micro-dream-types.js";

const route = { world:"group", channel:"group:x", scope:"friends", transport:"penguin" as const,
  project:"home", identity:"actor:model" };
const line = (text: string) => ({ role:"companion" as const, speaker:"a", at:"2026-01-01", text,
  world:route.world, channel:route.channel });
const archive = () => ({ personaId:"a", agentId:"a", messages:[line("first")], actorSession:undefined as ActorSession | undefined });

it("advances over the submitted turn, not over independent receipts arriving during it", async () => {
  const log = archive();
  const first = await runActorSession(log, route, async active => {
    expect(active).toBeUndefined();
    log.messages.push(line("arrived during inference"));
    return { sessionId:"one" };
  });
  first.commit(log, () => log.messages.push(line("already observed")));
  log.messages.push(line("arrived after"), {...line("different audience"), channel:"group:y"});
  const restored = JSON.parse(JSON.stringify(log)) as typeof log;
  const second = await runActorSession(restored, route, async active => {
    expect(active?.handle).toBe("one");
    expect(actorDialogue("a", restored.messages, route, active).map(m => m.text))
      .toEqual(["arrived during inference", "arrived after"]);
    return { sessionId:"one" };
  });
  second.commit(restored, () => {});
  expect(actorDialogue("a", restored.messages, route, restored.actorSession)).toEqual([]);
  expect(actorDialogue("a", restored.messages, route)).toHaveLength(4);
});

it("links adjacent senders by committed batch, not message offsets or display names", async () => {
  const log = archive();
  const run = await runActorSession(log, route, async () => ({sessionId:"one"}));
  run.commit(log, () => {});
  const user = (actorTurn: number, senderId?: string) =>
    ({...line("hello"), actorTurn, role:"user" as const, senderId, senderName:"same name"});
  const messages = [...log.messages, user(2,"first-id"), {...line("yes"),actorTurn:2},
    user(4,"first-id"), {...line("ok"),actorTurn:4}, user(6,"other-id"), user(7), user(8)];
  const {turns} = committedActorTurns({...log, messages}, {});
  expect(turns.map(t => t.turnIndex)).toEqual([3,5,6,7,8]);
  const items = turnsToMemoryItems("one", turns);
  expect(items.map(t => !!t.sameSourceAsPrevious)).toEqual([false,true,false,false,false]);
  expect(JSON.stringify({turns,items})).not.toMatch(/first-id|other-id/);
});

it("does not move the cursor on failure or reuse the previous audience after a change", async () => {
  const log = archive();
  const run = await runActorSession(log, route, async () => ({ sessionId:"one" }));
  run.commit(log, () => {});
  for (const change of [{channel:"group:y"},{world:"other"},{scope:"new"},{identity:"new"},{grant:"changed"},
    {project:"another"},{transport:"host" as const}]) {
    await expect(runActorSession(log, {...route, ...change}, async active => {
      expect(active).toBeUndefined();
      throw Error("offline");
    })).rejects.toThrow("offline");
  }
  expect(log.actorSession?.handle).toBe("one");
  const id = log.actorSession?.id;
  const change = await runActorSession(log, {...route, channel:"group:y"}, async active => {
    expect(active).toBeUndefined();
    return {sessionId:"new-transport"};
  });
  change.commit(log, () => {});
  expect(log.actorSession).toMatchObject({id, handle:"new-transport"});
  expect(log.messages).toEqual([line("first")]);
  const pin = {world:route.world, channelId:route.channel, scope:"friends"};
  expect(memoryScope(route.world, route.channel, pin)).toBe("friends");
  expect(memoryScope("other", route.channel, pin)).toBeUndefined();
  expect(memoryScope("group", "group:y", pin)).toBe("group:y");
});
