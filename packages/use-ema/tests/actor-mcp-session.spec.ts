import { setTimeout as delay } from "node:timers/promises";
import { Hono } from "hono";
import { postWorldMessages, SimpleEmaRouter } from "@prism-shadow/EverMemoryArchive";
import { FakeQqBotWorld } from "../../ema/src/testing/fake-qqbot-world.js";
import {
  Environment, Session, assistantText, toolCall, userText,
  type AmspRecord, type LLMInterface,
} from "@prismshadow/penguin-core";
import { afterEach, expect, it, vi } from "vitest";
import { ActorActions, type PostInput } from "../src/services/actor-actions.js";
import { createActorMcp } from "../src/services/actor-mcp.js";

afterEach(() => vi.unstubAllGlobals());

const isCall = ({ payload }: AmspRecord) => "type" in payload && payload.type === "tool_call";

// Real Penguin Session, Environment and MCP client. Only the model and recipient
// are synthetic; fetch goes directly to Hono without a socket or a running host.
it.each([
  { approve: false, lag: 0 },
  { approve: true, lag: 0 },
  { approve: true, lag: 20 },
])("links an executing post to its root record (approve=$approve, lag=$lag ms)", async ({ approve, lag }) => {
  const name = "mcp__ema__post";
  const input: PostInput = { to: "test-ref", messages: ["第一句。\n\n第二句，$5 '\" --channel 不改变收件人", "字面量 \\n 不改写"], via: "phone" };
  let first = true;
  const llm: LLMInterface = {
    async *streamGenerate() {
      if (first) yield toolCall({ name, toolCallId: "post-1", arguments: JSON.stringify(input) });
      else yield assistantText("done");
      first = false;
      return { status: "completed" };
    },
  };
  const workspace = process.cwd();
  const environment = new Environment({
    workspaceDir: workspace,
    toolConfig: { customTools: [], mcpServers: [{ name: "ema", config: { transport: "http", url: "http://localhost:7364/api/ema/mcp" } }] },
  });
  const session = new Session({
    meta: {
      session_id: "test-session", provider: "custom", model_id: "stub", model_context_window: 8192,
      system_prompt: "test", agent_state: workspace, workspace, source: "user",
    },
    bootstrap: async () => ({ llm }), environment, imagesDir: workspace, modelHasVision: true,
  });
  const actions = new ActorActions();
  const channel = "qqbot:group:fixture";
  const qq = new FakeQqBotWorld(), router = new SimpleEmaRouter();
  const binding = qq.start({ router });
  router.serve("/world/pending", () => ({ pendingInbound: [] }));
  const close = actions.open(session.sessionId, "project", "actor", () => {}, {
    to: input.to,
    async send(body, check) {
      return postWorldMessages(async (path, init) => {
        check();
        return (await router.app.request(path, init)).json();
      }, { world: "qqbot", channel, messages: body.messages, via: body.via, delayMs: 0 });
    },
  });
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
    expect((await environment.listTools()).map(t => t.name)).toContain(name);
    expect(session.toolPermission(name)).toBe("rw");
    const options = approve ? { approve: async () => "allow" as const } : {};
    for await (const record of session.run([userText("test")], options)) {
      // The engine runs tools concurrently with the host publishing the stream.
      if (lag && isCall(record)) await delay(lag);
      records.push(record);
    }
    if (lag) expect(arrivedBeforeRecord).toBe(true);
    const events = records.map(r => r.payload);
    expect(events).toContainEqual(expect.objectContaining({
      type: "approval_decision", tool_call_id: "post-1", decision: approve ? "allow" : "deny",
    }));
    expect(events).toContainEqual(expect.objectContaining({
      type: "tool_call_output", tool_call_id: "post-1", status: approve ? "completed" : "aborted",
    }));
    const sent = qq.getOutboundMessages();
    expect(sent.map(m => [m.channelId, m.message])).toEqual(approve ? input.messages.map(m => [channel, m]) : []);
    if (approve) {
      const output = events.find(p => "type" in p && p.type === "tool_call_output");
      if (!output || !("type" in output) || output.type !== "tool_call_output") throw Error("Missing tool receipt");
      expect(JSON.parse(output.output)).toMatchObject({
        ok: true, world: "qqbot", channelId: channel, sentCount: 2,
        messageIds: sent.map(m => m.id), sentMessages: input.messages,
      });
    }
    expect(session.listToolCalls()).toEqual([]);
  } finally {
    await close();
    actions.dispose();
    binding.dispose();
    await session.dispose();
  }
});

it("keeps concurrent actors on separate leases and consumes a Penguin call only once", async () => {
  const actions = new ActorActions();
  const name = "mcp__ema__post", toolCallId = "same-id";
  const alice = { to: "alice-ref", messages: ["original"] };
  const bob = { ...alice, to: "bob-ref" };
  const send = vi.fn(async () => ({ ok: true }));
  const open = (id: string, to: string) => actions.open(id, "p", id, () => {}, { to, send });
  const closeA = open("A", alice.to), closeB = open("B", bob.to);
  const payload = { type: "tool_call", name, tool_call_id: toolCallId, arguments: JSON.stringify(alice) };
  let origin: string[] = ["child"];
  const api = createActorMcp(actions, {
    listToolCalls: id => id === "A" ? [{ name, toolCallId }] : [],
    liveRun: () => ({ records: [{ type: "model_msg", payload, origin }], omitted: 0 }),
  });
  const call = async (input: object) => {
    const response = await api.request("http://localhost/", {
      method: "POST", headers: { accept: "application/json, text/event-stream", "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "post", arguments: input } }),
    });
    const envelope = await response.json() as { result: { isError?: boolean } };
    return !envelope.result.isError;
  };
  try {
    expect(await call(bob)).toBe(false);
    expect(await call(alice)).toBe(false); // a subagent's call cannot speak for the root
    origin = [];
    expect(await call({ ...alice, messages: ["different"] })).toBe(false);
    expect(await call({ ...alice, channelId: "B" })).toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect((await Promise.all([call(alice), call(alice)])).sort()).toEqual([false, true]);
    await closeA();
    expect(await call(alice)).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
  } finally {
    await closeA();
    await closeB();
    actions.dispose();
  }
});
