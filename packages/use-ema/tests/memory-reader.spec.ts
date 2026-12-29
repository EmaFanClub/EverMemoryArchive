import { setImmediate } from "node:timers/promises";
import { afterEach, expect, it, vi } from "vitest";
import { actorEvidence, type EmaGlobalConfig } from "@prism-shadow/EverMemoryArchive";
import { localReader, memoryReader, MemoryReaders } from "../src/services/memory-reader.js";

const { stream, spend } = vi.hoisted(() => ({ stream: vi.fn(), spend: vi.fn() }));
vi.mock("@prismshadow/penguin-core", () => ({
  streamProjectModel: stream, mapThinkingLevel: String,
  usageToTokenCounts: () => ({ cache_read: 0, cache_write: 1, output: 1 }),
}));
vi.mock("../src/services/budget-ledger.js", () => ({
  pricedModel: () => ({ model: { provider: "local", model_id: "mock" },
    price: { cache_read: 1, cache_write: 1, output: 1 } }),
  recordSessionBudgetSpend: spend,
}));
vi.mock("../src/services/persona-store.js", () => ({ publishedInstance: () => undefined }));
vi.mock("../src/services/chat-session.js", () => ({ chatStore: () => ({ head: () => chat }) }));

const now = Date.UTC(2026, 9, 8);
const actorSession = { id: "session", start: 0, seen: 1, binding: "owner", transport: "penguin" as const };
const chat = { actorSession, personaId: "test", agentId: "test", title: "test", updatedAt: "",
  messages: [{ id: "old", role: "user" as const, speaker: "guest", world: "local", channel: "local:room",
    text: "在桥边集合。", at: new Date(now - 10 * 86400000).toISOString() }] };
const input = { id: "new", world: "local", partId: "local:room", timestamp: now,
  sender: { id: "guest", name: "A" }, content: "哪里集合？" };
afterEach(() => { vi.restoreAllMocks(); vi.clearAllMocks(); });

it("ranks an eligible original locally, never another actor or a visible line", async () => {
  const read=(actor:string,visible=0)=>localReader(actorEvidence(chat,actor,now),[input],visible);
  expect((await read("test")).dream?.picks.map(p=>p.item.visitor)).toEqual(["在桥边集合。"]);
  expect((await read("other")).dream).toBeUndefined();
  expect((await read("test",1)).dream).toBeUndefined();
  expect(stream).not.toHaveBeenCalled();
});

// The provider takes time to report usage even after cancellation. The
// original eight-second clock is advanced explicitly, never by sleeping.
it.each(["expired", "expiring", "failed", "foreground"])("does not wait for a discarded selection: %s", async mode => {
  const gate = Promise.withResolvers<void>(), started = Promise.withResolvers<void>();
  const deadline = new AbortController();
  const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(deadline.signal);
  stream.mockImplementation(async function* (_, finish) {
    if (stream.mock.calls.length === 1) {
      started.resolve();
      await gate.promise;
    }
    yield { content_items: [{ type: "text.done", text: "[0]" }] };
    await finish({ status: "completed", usage: {} });
  });
  const readers = new MemoryReaders();
  const read = memoryReader(readers, "local", { personasDir: "roles" } as EmaGlobalConfig, "test", "local", "mock");
  const ask = (batch = [input]) => read(actorEvidence(chat, chat.personaId, now), batch, 0, actorSession, () => {});
  const failed = mode === "failed";
  if (mode !== "foreground") {
    const previous = (await ask([]))!;
    previous.submitted(failed ? "灯亮了" : "A：" + input.content, () => {});
    await started.promise;
    if (failed) previous.failed();
    else previous.commit(chat, 1, () => 0, () => {});
  }
  if (mode === "expired") deadline.abort();
  const turn = ask();
  let closing: Promise<void> | undefined;
  try {
    await started.promise;
    expect(timeout).toHaveBeenCalledWith(8000);
    if (mode === "expiring" || mode === "foreground") deadline.abort();
    expect((await turn)?.dream?.picks.map(p => p.index)).toEqual(failed ? [0] : undefined);
    expect(spend).toHaveBeenCalledTimes(failed ? 1 : 0);
    if (mode === "foreground") expect((await ask())?.dream).toBeUndefined();
    closing = readers.dispose();
    expect(await Promise.race([closing, setImmediate("pending")])).toBe("pending");
  } finally {
    gate.resolve();
    await Promise.all([turn, closing ?? readers.dispose()]);
  }
  expect(stream).toHaveBeenCalledTimes(failed ? 2 : 1);
  expect(spend).toHaveBeenCalledTimes(stream.mock.calls.length);
});
