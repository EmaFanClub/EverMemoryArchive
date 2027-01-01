import { expect, it } from "vitest";
import { runActorSession, type ActorSession } from "../src/session.js";

const route = { world:"group", channel:"group:x", scope:"friends", transport:"penguin" as const,
  project:"home", identity:"actor:model" };
const archive = () => ({ personaId:"a", agentId:"a", messages:["first"], actorSession:undefined as ActorSession | undefined });

it("accounts for explicit writes, not interleaved receipts or the log tail", async () => {
  const log = archive();
  const first = await runActorSession(log, route, async () => ({sessionId:"one"}));
  log.messages.push("independent", "incoming", "first reply", "another receipt", "second reply", "after");
  first.commit(log, [2,3,5]);
  const saved = JSON.parse(JSON.stringify(log)) as typeof log;
  const silent = await runActorSession(saved, route, async ({active}) => {
    expect(active).toMatchObject({seen:6, late:[1,2,4,5]});
    return {sessionId:"one"};
  });
  expect(silent.commit(saved)).toBe(false);
  const next = await runActorSession(saved, route, async () => ({sessionId:"one"}));
  next.commit(saved, [], {presented:[4,6]});
  expect(saved.actorSession).toMatchObject({seen:7, late:[1,2]});
});

it("keeps missing inputs, not a rejected warm render, when replacing a handle", async () => {
  const log = archive();
  const first = await runActorSession(log, route, async () => ({sessionId:"old"}));
  first.commit(log, [], {episodes:"old", recalled:[0]});
  log.messages.push("pending", "shown");
  const retry = await runActorSession(log, route, async ({current}) => {
    expect(current("old")?.episodes).toBe("old");
    expect(current("fresh")).toBeUndefined();
    return {sessionId:"fresh"};
  });
  retry.commit(log, [], {presented:[2]});
  expect(log.actorSession).toMatchObject({handle:"fresh",seen:3,late:[1,2]});
  expect(log.actorSession?.episodes).toBeUndefined();
  expect(log.actorSession?.recalled).toBeUndefined();
  const final = await runActorSession(log,route,async () => ({sessionId:"fresh"}));
  final.commit(log, [], {presented:[1]});
  expect(log.actorSession?.late).toBeUndefined();
});

it("keeps a single handle when the listener changes, not when authority or transport changes", async () => {
  const log = archive();
  const run = await runActorSession(log, route, async () => ({sessionId:"one"}));
  run.commit(log, [], {episodes:"slice", recalled:[0]});
  const before = log.actorSession;
  for (const change of [{identity:"new"},{grant:"changed"},{project:"another"},{transport:"host" as const}]) {
    await expect(runActorSession(log, {...route, ...change}, async ({active,bound}) => {
      expect(active).toBeUndefined();
      expect(bound).toBeUndefined();
      throw Error("offline");
    })).rejects.toThrow("offline");
  }
  expect(log.actorSession).toBe(before);
  for (const target of [{world:"hd0", channel:"hd0:room", scope:"studio:chat"},
    {world:"webui", channel:"webui:chat"}, {world:"studio", channel:"studio:chat"}, {channel:"group:y"}, route]) {
    const change = await runActorSession(log, {...route, ...target}, async ({active}) => {
      expect(active).toMatchObject({id:before!.id, handle:"one", episodes:"slice"});
      return {sessionId:"one"};
    });
    change.commit(log);
  }
  expect(log.actorSession).toEqual(before);
  expect(log.messages).toEqual(["first"]);
  const empty = await runActorSession(log, route, async () => ({sessionId:"one"}));
  empty.commit(log, [], {});
  expect(log.actorSession?.episodes).toBeUndefined();
  expect(log.actorSession?.recalled).toBeUndefined();
});

it("can recover a bound log without lending a missing transport handle", async () => {
  const log=archive();
  const first=await runActorSession(log,route,async()=>({sessionId:"one"}));
  first.commit(log);
  delete log.actorSession!.handle;
  await runActorSession(log,route,async ({active,bound})=>{
    expect(active).toBeUndefined();
    expect(bound).toBe(log.actorSession);
    return {sessionId:"cold"};
  });
  for(const change of [{personaId:"other"},{resetId:"new"},{actorSession:undefined},{messages:[]}]){
    await runActorSession({...log,...change},route,async ({active,bound})=>{
      expect(active).toBeUndefined();
      expect(bound).toBeUndefined();
      return {sessionId:"fresh"};
    });
  }
});

it("commits a one-use turn without exposing either transport to the other", async () => {
  const log = archive();
  const first = await runActorSession(log, route, async () => ({sessionId:"previous"}));
  first.commit(log);
  const id = log.actorSession!.id;
  log.messages.push("not yet submitted");
  const media = await runActorSession(log, {...route, transient:true}, async ({active,bound}) => {
    expect(active).toBeUndefined();
    expect(bound).toBeUndefined();
    return {sessionId:"image"};
  });
  log.messages.push("confirmed");
  media.commit(log, [2], {episodes:"one-off"});
  expect(log.actorSession).toMatchObject({id, seen:3, late:[1,2]});
  expect(log.actorSession).not.toHaveProperty("handle");
  expect(log.actorSession).not.toHaveProperty("episodes");
  const next = await runActorSession(log, route, async ({active}) => {
    expect(active).toBeUndefined();
    return {sessionId:"fresh"};
  });
  next.commit(log, [], {presented:[1]});
  expect(log.actorSession).toMatchObject({id, handle:"fresh", seen:3});
  expect(log.actorSession?.late).toBeUndefined();
});

it("persists a successful silent turn when the archive lent its handle during submission", async () => {
  const log = archive();
  const first = await runActorSession(log,route,async()=>({sessionId:"one"}));
  first.commit(log);
  const latest = structuredClone(log);
  const next = await runActorSession(log,route,async turn=>{
    expect(turn.bind("one")?.handle).toBe("one");
    delete latest.actorSession!.handle;
    return {sessionId:"one"};
  });
  expect(next.commit(latest)).toBe(true);
  expect(latest.actorSession).toEqual(log.actorSession);
});
