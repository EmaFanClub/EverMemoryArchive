import { expect, it, vi } from "vitest";
import { TurnActions, type Worlds } from "@prism-shadow/EverMemoryArchive/action";
import { ActorActions } from "../src/services/actor-actions.js";
import { actorCall } from "./actor-tools.js";

it("binds identical actions to each turn, even with the same running call id", async () => {
  const actions = new ActorActions();
  const open = (id: string, here: string) => actions.open(id, {
    turn: new TurnActions({ worlds: { room: () => id } }, () => here), validate() {},
  });
  const input = (here: string) => ({ here, world: "room", action: "look", args: { at: "desk" } });
  const a = open("A", "first"), b = open("B", "second");
  const name = "mcp__ema__act";
  const call = (here: string) => actions.call("act", input(here), {
    listToolCalls: () => [{ name, toolCallId: "same" }],
    liveRun: id => ({ omitted: 0, records: [{ type: "model_msg", payload: {
      type: "tool_call", tool_call_id: "same", name,
      arguments: JSON.stringify(input(id === "A" ? "first" : "second")),
    } }] }),
  });
  expect(() => open("C", "first")).toThrow();
  expect(await Promise.all([call("second"), call("first")])).toEqual(["B", "A"]);
  await expect(call("second")).rejects.toThrow();
  await a();
  const next = open("A", "next");
  await expect(call("first")).rejects.toThrow();
  await expect(call("next")).rejects.toThrow();
  await Promise.all([next(), b()]);
});

it("exposes only current own worlds and rechecks a queued dispatch", async () => {
  const actions = new ActorActions();
  const run = vi.fn(() => ({ actions: ["look"] }));
  const worlds: Worlds = Object.assign(Object.create({ inherited: run }), { room: run, off: undefined });
  const close = actions.open("A", { turn: new TurnActions({ worlds }, () => "current"), validate() {} });
  const call = (world?: string, action?: string) =>
    actorCall(actions, "A", "act", { here: "current", ...(world && { world }), ...(action && { action }) });
  expect(await call()).toEqual({ worlds: ["room"] });
  for (const name of ["inherited", "off", "constructor", "__proto__"])
    await expect(call(name)).rejects.toThrow();
  expect(await call("room")).toEqual({ actions: ["look"] });
  expect(run).toHaveBeenCalledExactlyOnceWith(undefined, {}, expect.any(Function));
  const pending = call("room", "look");
  worlds.room = vi.fn();
  await expect(pending).rejects.toThrow();
  expect(run).toHaveBeenCalledOnce();
  expect(worlds.room).not.toHaveBeenCalled();
  await close();
});
