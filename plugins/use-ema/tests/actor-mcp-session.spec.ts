import { setTimeout as delay } from "node:timers/promises";
import { Hono } from "hono";
import { postWorldMessages } from "@prism-shadow/EverMemoryArchive";
import {
  Environment, Session, assistantText, toolCall, userText,
  type AmspRecord, type LLMInterface,
} from "@prismshadow/penguin-core";
import { afterEach, expect, it, vi } from "vitest";
import { TurnActions, type PostInput, type Speak } from "@prism-shadow/EverMemoryArchive/action";
import { ActorActions, type ActorTool } from "../src/services/actor-actions.js";
import { createActorMcp } from "../src/services/actor-mcp.js";

afterEach(() => vi.unstubAllGlobals());

const isCall = ({ payload }: AmspRecord) => "type" in payload && payload.type === "tool_call";

type Task = Parameters<ActorActions["open"]>[1];
type Call = { tool: ActorTool; input: object; rejected?: boolean };
const task = {
  validate() {},
  memory: { from: "memory-ref", recall() { throw Error("Unexpected recall"); } },
} satisfies Task;

// Real Penguin Session, Environment and MCP client. Only the model and recipient
// are synthetic; fetch goes directly to Hono without a socket or a running host.
async function run(grant: Task, calls: Call[], approve = true, lag = 0) {
  let first = true;
  const llm: LLMInterface = {
    async *streamGenerate() {
      if (first) {
        for (const [i, { tool, input }] of calls.entries()) {
          yield toolCall({ name: "mcp__ema__" + tool, toolCallId: "call-" + i, arguments: JSON.stringify(input) });
        }
      } else yield assistantText("done");
      first = false;
      return { status: "completed" };
    },
  };
  const workspace = process.cwd();
  const environment = new Environment({
    workspaceDir: workspace,
    toolConfig: { customTools: [], mcpServers: [{ name: "ema", config: { transport: "http", url: "http://localhost:0/api/ema/mcp" } }] },
  });
  const session = new Session({
    meta: {
      session_id: "test-session", provider: "custom", model_id: "stub", model_context_window: 8192,
      system_prompt: "test", agent_state: workspace, workspace, source: "user",
    },
    bootstrap: async () => ({ llm }), environment, imagesDir: workspace, modelHasVision: true,
  });
  const actions = new ActorActions();
  const close = actions.open(session.sessionId, grant);
  const records: AmspRecord[] = [];
  let arrivedBeforeRecord = false;
  const app = new Hono().route("/api/ema/mcp", createActorMcp(actions, {
    listToolCalls: id => id === session.sessionId ? session.listToolCalls() : [],
    liveRun(id) {
      if (id !== session.sessionId) return null;
      if (!records.some(isCall)) arrivedBeforeRecord = true;
      return { records, omitted: 0 };
    },
  }));
  vi.stubGlobal("fetch", (url: URL, init: RequestInit) => app.fetch(new Request(url, init)));
  try {
    expect((await environment.listTools()).map(t => t.name).sort()).toEqual([
      "mcp__ema__act", "mcp__ema__post", "mcp__ema__recall",
    ]);
    expect(session.toolPermission("mcp__ema__post")).toBe("rw");
    const options = approve ? { approve: async () => "allow" as const } : {};
    for await (const record of session.run([userText("test")], options)) {
      // The engine runs tools concurrently with the host publishing the stream.
      if (lag && isCall(record)) await delay(lag);
      records.push(record);
    }
    if (lag) expect(arrivedBeforeRecord).toBe(true);
    const events = records.map(r => r.payload);
    expect(session.listToolCalls()).toEqual([]);
    return calls.map(({ rejected }, i) => {
      const id = "call-" + i;
      expect(events).toContainEqual(expect.objectContaining({
        type: "approval_decision", tool_call_id: id, decision: approve ? "allow" : "deny",
      }));
      const receipt = events.find(p => "type" in p && p.type === "tool_call_output" && p.tool_call_id === id);
      if (!receipt || !("type" in receipt) || receipt.type !== "tool_call_output") throw Error("Missing " + id);
      expect(receipt.status).toBe(!approve ? "aborted" : rejected ? "fatal" : "completed");
      return receipt.output;
    });
  } finally {
    await close();
    actions.dispose();
    await session.dispose();
  }
}

it.each([
  { approve: false, lag: 0 },
  { approve: true, lag: 0 },
  { approve: true, lag: 20 },
])("links an executing post to its root record (approve=$approve, lag=$lag ms)", async ({ approve, lag }) => {
  const input: PostInput = { to: "test-ref", messages: ["第一句。\n\n第二句，$5 '\" --channel 不改变收件人", "字面量 \\n 不改写"] };
  const channel = "qqbot:group:fixture";
  const sent: { channelId: string; message: string }[] = [];
  const send: Speak = (messages, check) => postWorldMessages(async (path, init) => {
    check();
    if (path.startsWith("/world/pending?")) return { pendingInbound: [] };
    if (path !== "/world/qqbot/actions/message.post" || init.method !== "POST") throw Error("Unexpected route: " + path);
    const post = JSON.parse(String(init.body));
    sent.push(post);
    return { ok: true, world: "qqbot", channelId: post.channelId, messageId: "ack-" + sent.length };
  }, { world: "qqbot", channel, messages, delayMs: 0 });
  const turn = new TurnActions({ targets: [{ label: "QQ", post: send }] }, () => input.to);
  const [output] = await run({ ...task, turn }, [{ tool: "post", input }], approve, lag);
  expect(sent).toEqual(approve ? input.messages.map(message => ({ channelId: channel, message })) : []);
  if (approve) expect(JSON.parse(output)).toMatchObject({
    ok: true, world: "qqbot", channelId: channel, sentCount: 2,
    messageIds: ["ack-1", "ack-2"], sentMessages: input.messages,
  });
});

it("inspects the current world, acts and recalls in one turn with no speech destination", async () => {
  const query = "两行\n原文 $5 '\\n' 和 --channel";
  const recalled = "原话：\n" + query, moved = { stage: "completed", target: "书桌" };
  const here = "current-room-ref", world = "room", args = { object: "desk" };
  const recall = vi.fn(() => recalled);
  const room = vi.fn((action: string | undefined, _args: Record<string, unknown>, check: () => void) => {
    check();
    return action ? moved : { actions: ["move"] };
  });
  const outputs = await run({
    ...task,
    turn: new TurnActions({ worlds: { room } }, () => here),
    memory: { from: "memory-ref", recall },
  }, [
    { tool: "act", input: { here } },
    { tool: "act", input: { here, world } },
    { tool: "act", input: { here, world, action: "move", args } },
    { tool: "recall", input: { from: "memory-ref", query } },
    { tool: "act", input: { here, world, action: "move", focus: "书桌" }, rejected: true },
    { tool: "act", input: { choice: "choice-ref" }, rejected: true },
    { tool: "act", input: { here: "previous-turn-ref", world, action: "move", args }, rejected: true },
    { tool: "recall", input: { from: "old-ref", query }, rejected: true },
    { tool: "post", input: { to: "unbound", messages: ["not sent"] }, rejected: true },
  ]);
  expect(room.mock.calls.map(([action, params]) => [action, params])).toEqual([[undefined, {}], ["move", args]]);
  expect(recall).toHaveBeenCalledExactlyOnceWith(query);
  expect(JSON.parse(outputs[0])).toEqual({ worlds: [world] });
  expect(JSON.parse(outputs[1])).toEqual({ actions: ["move"] });
  expect(JSON.parse(outputs[2])).toEqual(moved);
  expect(outputs[3]).toBe(recalled);
});

it("keeps scene speech and phone messages separate in one task", async () => {
  const scene = { to: "scene-ref", messages: ["字面量 $x\n\\n --route"] };
  const phone = { to: "device-ref", messages: ["只发给手机那头"] };
  const speak = vi.fn(async () => ({ stage: "spoken" })), send = vi.fn(async () => ({ stage: "sent" }));
  const refs = [scene.to, phone.to];
  const turn = new TurnActions({ targets: [{ label: "场景", post: speak }, { label: "手机", post: send }] }, () => refs.shift()!);
  await run({ ...task, turn }, [
    { tool: "post", input: { ...scene, delivery: "joy.soft" }, rejected: true },
    { tool: "post", input: { ...phone, via: "phone" }, rejected: true },
    { tool: "post", input: { ...scene, channelId: phone.to }, rejected: true },
    { tool: "post", input: { ...phone, to: "unbound-ref" }, rejected: true },
    { tool: "post", input: phone },
    { tool: "post", input: scene },
  ]);
  expect(speak).toHaveBeenCalledExactlyOnceWith(scene.messages, expect.any(Function));
  expect(send).toHaveBeenCalledExactlyOnceWith(phone.messages, expect.any(Function));
});

it("checks revocation again at the point of action", async () => {
  let valid = true;
  const move = vi.fn();
  await run({
    ...task,
    validate() { if (!valid) throw Error("Revoked"); },
    turn: new TurnActions({ worlds: { room(_action, _args, check) {
      valid = false;
      check();
      move();
    } } }, () => "current-room-ref"),
  }, [{ tool: "act", input: { here: "current-room-ref", world: "room", action: "move" }, rejected: true }]);
  expect(valid).toBe(false);
  expect(move).not.toHaveBeenCalled();
});

// Exercise the actual transport with a live-call snapshot so a duplicate or
// mismatched request can race the original without inventing a second tool call.
it("binds a post to one running root call, not a matching id on another session", async () => {
  const actions = new ActorActions();
  const name = "mcp__ema__post";
  const alice = { to: "alice-ref", messages: ["original"] }, bob = { ...alice, to: "bob-ref" };
  const sent: string[] = [];
  const open = (id: string, to: string) => actions.open(id, {
    ...task, memory: { ...task.memory, from: id },
    turn: new TurnActions({ targets: [{ label: id, post(_, check) { check(); sent.push(id); return { ok: true }; } }] }, () => to),
  });
  const closeA = open("A", alice.to), closeB = open("B", bob.to);
  let source = "child", both = false, runningName = name, recordedName = name, toolCallId = "same-id";
  const api = createActorMcp(actions, {
    listToolCalls: id => id === "A" || both ? [{ name: runningName, toolCallId }] : [],
    liveRun(id) {
      const root = toolCall({ name: recordedName, toolCallId, arguments: JSON.stringify(id === "A" ? alice : bob) });
      const records: unknown[] = [source === "child" ? { ...root, origin: ["child"] } : root];
      if (source === "compact") records.unshift({ type: "event_msg", payload: { type: "compaction_begin" } });
      return { omitted: 0, records };
    },
  });
  let request = 0;
  const post = async (input: object) => {
    const response = await api.request("http://localhost/", {
      method: "POST", headers: { accept: "application/json, text/event-stream", "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++request, method: "tools/call", params: { name: "post", arguments: input } }),
    });
    const { result } = await response.json() as { result: { isError?: boolean } };
    return !result.isError;
  };
  try {
    expect(await post(alice)).toBe(false); // child only
    source = "compact";
    expect(await post(alice)).toBe(false);
    source = "root";
    expect(await post(bob)).toBe(false); // no running call in B
    runningName = "mcp__ema__act";
    expect(await post(alice)).toBe(false);
    runningName = name;
    recordedName = "mcp__ema__recall";
    expect(await post(alice)).toBe(false);
    recordedName = name;
    expect(await post({ ...alice, messages: ["different"] })).toBe(false);
    expect(sent).toEqual([]);
    both = true;
    const [a1, a2, b] = await Promise.all([post(alice), post(alice), post(bob)]);
    expect([a1, a2].sort()).toEqual([false, true]);
    expect(b).toBe(true);
    expect(await post(alice)).toBe(false); // replay while the grant is still open
    await closeA();
    toolCallId = "fresh-id";
    expect(await post(alice)).toBe(false); // an expired task cannot authorize even a new id
    expect(sent.sort()).toEqual(["A", "B"]);
  } finally {
    await closeA();
    await closeB();
    actions.dispose();
  }
});
