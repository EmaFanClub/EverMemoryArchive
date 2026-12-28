import { afterEach, expect, it, vi } from "vitest";
import type { EmaGlobalConfig } from "@prism-shadow/EverMemoryArchive";
import { memoryReader, MemoryReaders } from "../src/services/memory-reader.js";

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
  const ask = () => read(chat, now, undefined, [input], 0, actorSession, () => {});
  if (mode !== "foreground") {
    const previous = await read(chat, now, undefined, [], 0, actorSession, () => {});
    previous!.submitted(mode === "failed" ? "灯亮了" : "A：" + input.content, () => {});
    await started.promise;
    if (mode === "failed") previous!.failed();
    else previous!.commit(chat, 1, () => 0, () => {});
  }
  if (mode === "expired") deadline.abort();
  const done = vi.fn();
  const turn = ask().then(result => done(result?.dream?.picks.map(p => p.index)));
  let closing: Promise<void> | undefined;
  try {
    await started.promise;
    expect(timeout).toHaveBeenCalledWith(8000);
    if (mode === "expiring" || mode === "foreground") deadline.abort();
    await vi.waitFor(() => expect(done).toHaveBeenCalledWith(mode === "failed" ? [0] : undefined));
    expect(spend).toHaveBeenCalledTimes(mode === "failed" ? 1 : 0);
    if (mode === "foreground") expect((await ask())?.dream).toBeUndefined();
    const closed = vi.fn();
    closing = readers.dispose().then(closed);
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(closed).not.toHaveBeenCalled();
  } finally {
    gate.resolve();
    await turn;
    await (closing ?? readers.dispose());
  }
  expect(stream).toHaveBeenCalledTimes(mode === "failed" ? 2 : 1);
  expect(spend).toHaveBeenCalledTimes(stream.mock.calls.length);
});
