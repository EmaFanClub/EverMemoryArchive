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
    expect(actorDialogue("a", restored.messages, route, active).map(m => [m.text, m.elsewhere]))
      .toEqual([["arrived during inference", false], ["arrived after", false], ["different audience", true]]);
    return { sessionId:"one" };
  });
  second.commit(restored, () => {});
  expect(actorDialogue("a", restored.messages, route, restored.actorSession)).toEqual([]);
  expect(actorDialogue("a", restored.messages, route)).toHaveLength(5);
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

it("does not consolidate a replayed World batch, even after its cursor or directly after the original", () => {
  const actorSession:ActorSession = {id:"s",start:0,seen:5,transport:"penguin",binding:"test"};
  const ask = {...line("question"),role:"user" as const,speaker:"player",actorTurn:1};
  const reply = {...line("reply"),actorTurn:1};
  const log = {personaId:"a",actorSession,messages:[ask,reply,{...ask,actorTurn:3},ask,reply]};
  expect(committedActorTurns(log,{}).turns.map(t=>t.turnIndex)).toEqual([2,3]);
  expect(committedActorTurns(log,{s:3}).turns).toEqual([]);
  const batch = [ask,ask,reply,reply];
  expect(committedActorTurns({...log,messages:[...batch,...batch]},{}).turns.map(t=>t.turnIndex)).toEqual([4]);
});

it("keeps a single handle when the listener changes, not when authority or transport changes", async () => {
  const log = archive();
  const run = await runActorSession(log, {...route, episodes:"slice"}, async () => ({ sessionId:"one" }));
  run.commit(log, () => {});
  const before = log.actorSession;
  for (const change of [{identity:"new"},{grant:"changed"},{project:"another"},{transport:"host" as const}]) {
    await expect(runActorSession(log, {...route, ...change}, async active => {
      expect(active).toBeUndefined();
      throw Error("offline");
    })).rejects.toThrow("offline");
  }
  expect(log.actorSession).toBe(before);
  for (const target of [{world:"hd0", channel:"hd0:room", scope:"studio:chat"},
    {world:"webui", channel:"webui:chat"}, {world:"studio", channel:"studio:chat"}, {channel:"group:y"}, route]) {
    const change = await runActorSession(log, {...route, ...target}, async active => {
      expect(active).toMatchObject({id:before!.id, handle:"one", episodes:"slice"});
      return {sessionId:"one"};
    });
    change.commit(log, () => {});
  }
  expect(log.actorSession).toEqual(before);
  expect(log.messages).toEqual([line("first")]);
  const pin = {world:route.world, channelId:route.channel, scope:"friends"};
  expect(memoryScope(route.world, route.channel, pin)).toBe("friends");
  expect(memoryScope("other", route.channel, pin)).toBeUndefined();
  expect(memoryScope("group", "group:y", pin)).toBe("group:y");
});

it("commits a one-use turn without exposing either transport to the other", async () => {
  const log = archive();
  const first = await runActorSession(log, route, async () => ({sessionId:"previous"}));
  first.commit(log, () => {});
  const id = log.actorSession!.id;
  const media = await runActorSession(log, {...route, transient:true, episodes:"one-off"}, async active => {
    expect(active).toBeUndefined();
    return {sessionId:"image"};
  });
  media.commit(log, () => log.messages.push(line("confirmed")));
  expect(log.actorSession).toMatchObject({id, seen:2});
  expect(log.actorSession).not.toHaveProperty("handle");
  expect(log.actorSession).not.toHaveProperty("episodes");
  const next = await runActorSession(log, route, async active => {
    expect(active).toBeUndefined();
    return {sessionId:"fresh"};
  });
  next.commit(log, () => {});
  expect(log.actorSession).toMatchObject({id, handle:"fresh", seen:2});
});

it("persists a successful silent turn when the archive lent its handle during submission", async () => {
  const log = archive();
  const first = await runActorSession(log,route,async()=>({sessionId:"one"}));
  first.commit(log,()=>{});
  const latest = structuredClone(log);
  const next = await runActorSession(log,route,async active=>{
    expect(active?.handle).toBe("one");
    delete latest.actorSession!.handle;
    return {sessionId:"one"};
  });
  expect(next.commit(latest,()=>{})).toBe(true);
  expect(latest.actorSession).toEqual(log.actorSession);
});
