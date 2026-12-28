import { afterEach, expect, it, vi } from "vitest";

const draw = vi.hoisted(() => vi.fn());
const closeEditor = vi.hoisted(() => vi.fn());
vi.mock("../studio/view.js", () => ({
  studioView: { renderCompanionThread: draw, renderReceipt() {} },
}));
vi.mock("../studio/panels.js", () => ({ closeEditor }));
vi.mock("../studio/sound-stage.js", () => ({
  connectStage() {}, beginStudioReply() {}, showStudioComment() {},
}));
vi.mock("../studio/budget.js", () => ({ refreshCurrentSpending() {} }));

function snapshot(text: string, tag?: string) {
  const messages = [{ role: "user", id: text, text }];
  return Response.json({ success: true, chat: { messages } }, { headers: tag ? { ETag: tag } : {} });
}

async function desk() {
  vi.useFakeTimers();
  const input = { value: "" }, editor = { hidden: true };
  const stream = { scrollTop: 0, scrollHeight: 100, clientHeight: 100 };
  const elements: Record<string, unknown> = {
    "use-chat-input": input, "use-messages-stream": stream, "studio-editor": editor,
  };
  const page = { visibilityState: "visible", getElementById: (id: string) => elements[id], querySelector: () => null };
  const location = { pathname: "/projects/test" };
  vi.stubGlobal("location", location);
  vi.stubGlobal("window", { location });
  vi.stubGlobal("document", page);
  const get = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", get);
  const { state } = await import("../studio/state.js");
  const chat = await import("../studio/chat.js");
  state.step = "use";
  state.currentId = "fish";
  chat.switchComposer("fish");
  const tag = (i: number) => new Headers(get.mock.calls[i][1]?.headers).get("If-None-Match");
  return { ...chat, state, get, tag, page, stream, input, editor };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.resetModules();
});

it("checks one visible companion by validator and preserves history position and the open editor", async () => {
  const { get, tag, loadChatSession, stream, input, editor } = await desk();
  const { choosePersona } = await import("../studio/personas.js");
  get.mockResolvedValueOnce(snapshot("station", 'W/"a"'))
    .mockResolvedValueOnce(new Response(null, { status: 304 }))
    .mockResolvedValueOnce(snapshot("mint", 'W/"b"'))
    .mockResolvedValueOnce(snapshot("later", 'W/"c"'));
  await loadChatSession();
  expect(tag(0)).toBeNull();
  input.value = "unsent";
  Object.assign(stream, { scrollHeight: 700, scrollTop: 10 });
  await vi.advanceTimersByTimeAsync(5000);
  expect(tag(1)).toBe('W/"a"');
  expect(draw).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(5000);
  expect(draw.mock.lastCall?.[0][0].text).toBe("mint");
  expect(stream.scrollTop).toBe(10);
  editor.hidden = false;
  await choosePersona("fish");
  await vi.advanceTimersByTimeAsync(0);
  expect(tag(3)).toBe('W/"b"');
  expect(draw.mock.lastCall?.[0][0].text).toBe("later");
  expect(closeEditor).not.toHaveBeenCalled();
  expect(input.value).toBe("unsent");
});

it("stops on hide, resumes with the same validator, and discards a late read on desk change", async () => {
  const { get, tag, page, state, switchComposer, loadChatSession, stopChatRefresh } = await desk();
  const late = Promise.withResolvers<Response>();
  get.mockResolvedValueOnce(snapshot("station", '"a"')).mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce(snapshot("new desk", '"b"'));
  await loadChatSession();
  page.visibilityState = "hidden";
  stopChatRefresh();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(get).toHaveBeenCalledTimes(1);
  page.visibilityState = "visible";
  const resumed = loadChatSession();
  await loadChatSession();
  await vi.advanceTimersByTimeAsync(15_000);
  expect(get).toHaveBeenCalledTimes(2);
  expect(tag(1)).toBe('"a"');
  state.currentId = "other";
  switchComposer("other");
  expect(get.mock.calls[1][1]?.signal?.aborted).toBe(true);
  await loadChatSession();
  expect(tag(2)).toBeNull();
  late.resolve(snapshot("old desk", '"late"'));
  await resumed;
  expect(state.chat?.messages[0].text).toBe("new desk");
  switchComposer(null);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(get).toHaveBeenCalledTimes(3);
});

it("makes no request in a minimized frame, recovers from a transient error and stops on denial", async () => {
  const { get, tag, loadChatSession } = await desk();
  let shown = false;
  Object.assign(window, { frameElement: { checkVisibility: () => shown } });
  get.mockRejectedValueOnce(Error("interrupted"))
    .mockResolvedValueOnce(snapshot("back", '"a"'))
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  await loadChatSession();
  await vi.advanceTimersByTimeAsync(15_000);
  expect(get).not.toHaveBeenCalled();
  shown = true;
  await vi.advanceTimersByTimeAsync(30_000);
  expect(get).toHaveBeenCalledTimes(3);
  expect(tag(2)).toBe('"a"');
  expect(draw).toHaveBeenCalledTimes(1);
});

it("does not replace an optimistic send or reuse the old validator after its receipt", async () => {
  const { get, tag, state, loadChatSession, sendChatMessage } = await desk();
  const stale = Promise.withResolvers<Response>(), sent = Promise.withResolvers<Response>();
  get.mockResolvedValueOnce(snapshot("first", '"a"')).mockReturnValueOnce(stale.promise)
    .mockReturnValueOnce(sent.promise).mockResolvedValueOnce(snapshot("saved"));
  await loadChatSession();
  const read = loadChatSession();
  const send = sendChatMessage("second");
  expect(get.mock.calls[2][1]?.method).toBe("POST");
  stale.resolve(snapshot("late", '"late"'));
  await read;
  await loadChatSession();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(state.chat?.messages.at(-1)?.text).toBe("second");
  expect(get).toHaveBeenCalledTimes(3);
  sent.resolve(snapshot("saved"));
  await send;
  await vi.advanceTimersByTimeAsync(20_000);
  expect(tag(3)).toBeNull();
  // No validator on an old host: no recurring full downloads.
  expect(get).toHaveBeenCalledTimes(4);
});
