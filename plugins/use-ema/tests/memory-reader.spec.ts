import { setImmediate } from "node:timers/promises";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { actorEvidence } from "@prism-shadow/ema-cognition/evidence.js";
import { ActorReader } from "@prism-shadow/ema-transcript/reader.js";
import { actorProjection } from "@prism-shadow/ema-memory";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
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

const now = Date.UTC(2026, 9, 8);
const actorSession = { id: "session", start: 0, seen: 1, binding: "owner", transport: "penguin" as const };
const chat = { actorSession, personaId: "test", agentId: "test", title: "test", updatedAt: "",
  messages: [{ id: "old", role: "user" as const, speaker: "guest", world: "local", channel: "local:room",
    text: "在桥边集合。", at: new Date(now - 10 * 86400000).toISOString() }] };
const input = { id: "new", world: "local", partId: "local:room", timestamp: now,
  sender: { id: "guest", name: "A" }, content: "哪里集合？" };
beforeEach(() => { vi.spyOn(ActorReader.prototype, "head").mockReturnValue(chat); });
afterEach(() => { vi.restoreAllMocks(); vi.clearAllMocks(); });

it("ranks an eligible original locally, never another actor or a visible line", async () => {
  const local=localReader(new MemoryReaders(),"fixture");
  const read=(actor:string,visible=0)=>local(actorEvidence(chat,actor,now),[input],visible,undefined,()=>{});
  expect((await read("test"))?.dream?.picks.map(p=>p.item.visitor)).toEqual(["在桥边集合。"]);
  expect((await read("other"))?.dream).toBeUndefined();
  expect((await read("test",1))?.dream).toBeUndefined();
  expect(stream).not.toHaveBeenCalled();
});

it.each(["same", "other", "echo"])("only a real new reply can supplement the next local turn: %s", async mode => {
  vi.spyOn(Date, "now").mockReturnValue(now);
  const readers = new MemoryReaders(), read = localReader(readers, "fixture");
  const bound = { ...actorSession, handle: "warm" }, audience = { world: input.world, channel: input.partId };
  const old = { ...chat.messages[0], text: "旧天文馆那支望远镜交给卢师傅修过了。" };
  const log = { ...chat, actorSession: bound, messages: [old, ...["试用", "打包", "放映", "票价"].map((event, i) =>
    ({ ...old, id: "lens-" + i, senderId: "guest-" + i, text: "望远镜" + event }))] };
  const turn = await read(actorEvidence(log, "test", now, audience), [input], 0, bound, () => {});
  const saved = { ...log, messages: [...log.messages, { ...old, id: input.id, text: input.content },
    { ...old, id: "first", role: "companion" as const, speaker: "test", text: input.content },
    { ...old, id: "other-device", role: "companion" as const, speaker: "test", text: "旧天文馆的木门开了。" },
    { ...old, id: "sent", role: "companion" as const, speaker: "test",
      text: mode === "echo" ? input.content : "旧天文馆的木门开了。" }] };
  const start = log.messages.length, visible = vi.fn(() => 4);
  turn!.commit(saved, [start, start+1, start+3], visible, () => {});
  expect(visible).not.toHaveBeenCalled();
  await setImmediate();
  expect(visible).toHaveBeenCalledTimes(mode === "echo" ? 0 : 1);
  const sender = mode === "other" ? { ...input.sender, id: "another" } : input.sender;
  const next = await read(actorEvidence(saved, "test", now, audience),
    [{ ...input, sender, content: "望远镜" }], 4, bound, () => {});
  expect(next?.dream?.picks.map(p => p.index)).toEqual([4, 3, 2, 1]);
  expect(next?.warm?.supplement?.map(p => p.index)).toEqual(mode === "same" ? [0] : undefined);
  expect(stream).not.toHaveBeenCalled();
  await readers.dispose();
});

it.each([
  { known: [], ready: true, added: [1, 2, 3, 4, 5] },
  { known: [4], ready: true, added: [0, 1, 2, 3, 5] },
  { known: [1, 2, 3, 4, 5], ready: true, added: [0] },
  { known: [1, 2, 3, 4, 5], ready: false, added: [] },
])("counts only new positions on a warm handle: $known, ready=$ready", async ({ known, ready, added }) => {
  const readers = new MemoryReaders(), read = localReader(readers, "fixture");
  const messages = ["旧天文馆那支望远镜交给卢师傅修过了。", "望远镜试用人把铜钥匙收好", "望远镜打包",
    "望远镜放映", "望远镜票价", "铜钥匙归商店公用。"].map((text, i) => ({ ...chat.messages[0], id: String(i), text }));
  const bound = { ...actorSession, handle: "warm", seen: messages.length, recalled: known };
  const log = { ...chat, actorSession: bound, messages };
  const turn = await read(actorEvidence(log, "test", now), [], 0, bound, () => {},
    undefined, undefined, "旧天文馆的木门开了。");
  turn!.submitted(() => {});
  turn!.commit(log, [], () => 0, () => {});
  if (ready) await setImmediate();
  const next = await read(actorEvidence(log, "test", now + 1), [{ ...input, content: "望远镜" }], 0, bound, () => {});
  expect(next?.dream?.picks.map(p => p.index).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5]);
  const warm = actorProjection({ actor: "test", dialogue: [], scenes: [], experience: [] }, "message",
    undefined, next?.warm ?? next?.dream, bound);
  expect(warm.recalled.slice(known.length)).toEqual(added);
  await readers.dispose();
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
  const ask = (batch = [input], cue?: string) =>
    read(actorEvidence(chat, chat.personaId, now), batch, 0, actorSession, () => {}, undefined, undefined, cue);
  const failed = mode === "failed";
  if (mode !== "foreground") {
    const previous = (await ask([], failed ? "灯亮了" : "A：" + input.content))!;
    previous.submitted(() => {});
    await started.promise;
    if (failed) previous.failed();
    else previous.commit(chat, [], () => 0, () => {});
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
