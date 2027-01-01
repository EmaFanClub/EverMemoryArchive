import { afterEach, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";

const draw = vi.hoisted(() => vi.fn());
const narrate = vi.hoisted(() => vi.fn());
const renderReceipt = vi.hoisted(() => vi.fn());
const api = "/api/plugins/@penguinharness/use-ema";
vi.mock("../studio/view.js", () => ({
  studioView: { renderCompanionThread: draw, renderReceipt },
}));
vi.mock("../studio/sound-stage.js", () => ({
  connectStage() {}, beginStudioReply: () => narrate, showStudioComment() {}, leaveStage() {},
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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.resetModules();
});

it("checks one visible companion by validator and preserves history position and the open editor", async () => {
  const { get, tag, loadChatSession, stream, input, editor } = await desk();
  const closeEditor = vi.spyOn(await import("../studio/panels.js"), "closeEditor");
  const { choosePersona } = await import("../studio/personas.js");
  get.mockResolvedValueOnce(snapshot("station", 'W/"a"'))
    .mockResolvedValueOnce(new Response(null, { status: 304 }))
    .mockResolvedValueOnce(snapshot("mint", 'W/"b"'))
    .mockResolvedValueOnce(snapshot("later", 'W/"c"'));
  await loadChatSession();
  expect(get.mock.calls[0][0]).toBe(api + "/personas/fish/messages");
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
  switchComposer("fish", { machineId: "two", alias: "remote", name: "Fish" });
  expect(get.mock.calls[1][1]?.signal?.aborted).toBe(true);
  await loadChatSession();
  expect(get.mock.calls[2][0]).toBe("/server/two" + api + "/personas/fish/messages");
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

it("keeps a lost send separate from a new draft, a new Actor and a reset",async()=>{
  const input={value:""};
  let resets=0;
  let retry: HTMLButtonElement|undefined;
  const send={before:(button:HTMLButtonElement)=>{retry=button;}};
  vi.stubGlobal("window",{location:{pathname:"/projects/test"}});
  vi.stubGlobal("crypto",{getRandomValues:crypto.getRandomValues.bind(crypto)});
  vi.stubGlobal("document",{
    getElementById:(id:string)=>id==="btn-use-send"?send:id==="use-chat-input"?input:id==="btn-use-retry"?retry:null,
    createElement:()=>({remove(){retry=undefined;}}),
  });
  const sent: {message:string;turnId:string}[]=[];
  const reply={id:"reply",role:"companion",speaker:"sample",text:"ok"};
  const chat={messages:[reply]};
  let outcome="lost";
  vi.stubGlobal("fetch",async (url:string,init?:RequestInit)=>{
    expect(url).toBe(api+"/personas/sample/messages");
    if(!init?.method)return Response.json({chat});
    if(init.method==="DELETE"){
      expect(init.body).toBeUndefined();
      ++resets;
      expect(new Headers(init.headers).has("X-Ema-Edit")).toBe(true);
      return Response.json({success:true,chat:{messages:[]}});
    }
    sent.push(JSON.parse(String(init.body)));
    if(outcome==="lost")throw Error("connection lost");
    if(outcome==="failed")return Response.json({state:outcome},{status:500});
    if(outcome==="invalid")return Response.json({state:outcome},{status:400});
    return Response.json({success:true,chat,reply,recovered:outcome==="recovered"});
  });
  const {state}=await import("../studio/state.js");
  const {sendChatMessage,switchComposer,resetChatSession}=await import("../studio/chat.js");
  const select=(id:string)=>{switchComposer(id);state.currentId=id;};
  state.step="use";select("sample");
  renderReceipt.mockClear();
  await sendChatMessage("hello");
  expect(input.value).toBe("");
  expect(sent).toHaveLength(1);
  expect(sent[0].turnId).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  expect(retry).toBeDefined();
  select("other");expect(retry).toBeUndefined();
  select("sample");input.value="draft";
  expect(renderReceipt.mock.calls).toEqual([[],[]]);
  outcome="recovered";
  retry!.onclick!.call(retry!, {} as PointerEvent);
  await vi.waitFor(()=>expect(state.chatSending).toBe(false));
  expect(sent[1]).toEqual(sent[0]);
  expect(input.value).toBe("draft");
  expect(narrate).not.toHaveBeenCalledWith(reply);
  expect(retry).toBeUndefined();
  outcome="done";
  await sendChatMessage("hello");
  expect(sent[2].turnId).not.toBe(sent[0].turnId);
  expect(narrate).toHaveBeenCalledWith(reply);
  outcome="failed";
  await sendChatMessage("failed");
  expect(state.chatSending).toBe(false);
  expect(retry).toBeUndefined();
  outcome="lost";
  await sendChatMessage("lost");
  expect(retry).toBeDefined();
  await resetChatSession();
  expect(resets).toBe(0);
  expect(retry).toBeDefined();
  const panels=await import("../studio/panels.js");
  const scope={signal:new AbortController().signal,action:"reset" as const,persona:"sample",title:"重置会话"};
  vi.spyOn(panels,"editScope").mockReturnValue(scope);
  const finish=vi.spyOn(panels,"finishEdit").mockImplementation(()=>{});
  vi.stubGlobal("crypto",{randomUUID});
  await resetChatSession();
  expect(resets).toBe(1);
  expect(finish).toHaveBeenCalledWith(scope.signal);
  expect(retry).toBeUndefined();
  expect(renderReceipt.mock.calls).toEqual([[],[],[]]);
  outcome="invalid";
  await sendChatMessage("rejected");
  expect(input.value).toBe("draft");
  input.value="";
  await sendChatMessage("rejected");
  expect(input.value).toBe("rejected");
  input.value="";
  vi.stubGlobal("crypto",undefined);
  await sendChatMessage("unavailable");
  expect(input.value).toBe("unavailable");
  expect(sent.at(-1)?.message).toBe("rejected");
});

it("only saves a confirmed Penguin choice; the browser never overrides the server on send", async () => {
  const model = { provider: "custom", modelId: "other" };
  const chooseChatModel = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ ...model, label: "Other" });
  vi.doMock(new URL("./sdk/workbench.js", import.meta.url).href, () => ({ chooseChatModel }));
  const button = () => ({ disabled: true, onclick: null as null | (() => void | Promise<void>) });
  const label = { textContent: "" }, save = button(), choose = button(), follow = button();
  const elements: Record<string, unknown> = {
    "model-trigger-label": label, "model-choice": {}, "btn-model-library": button(),
    "btn-choose-model": choose, "btn-follow-model": follow, "btn-save-model": save,
  };
  vi.stubGlobal("window", { location: { pathname: "/projects/test" } });
  vi.stubGlobal("document", {
    baseURI: new URL("./page/", import.meta.url).href, getElementById: (id: string) => elements[id],
  });
  const modelUrl = api + "/studio/personas/sample/model?projectId=test";
  const calls: unknown[] = [];
  let saved: typeof model | null = null;
  vi.stubGlobal("fetch", async (url: string, { method = "GET", body, headers }: RequestInit = {}) => {
    calls.push([method, url, body && JSON.parse(String(body))]);
    if (method === "GET") return Response.json({ ok: true, id: "sample", model: saved });
    if (method === "POST") return Response.json({ success: true, chat: { messages: [] } });
    expect(new Headers(headers).has("X-Ema-Edit")).toBe(true);
    saved = method === "PUT" ? model : null;
    return Response.json({ ok: true, id: "sample", changed: true, model: saved });
  });
  const { state } = await import("../studio/state.js");
  const panels = await import("../studio/panels.js");
  const { renderModelSelector } = await import("../studio/models.js");
  const { sendChatMessage, switchComposer } = await import("../studio/chat.js");
  state.currentId = "sample";
  const { signal } = new AbortController();
  vi.spyOn(panels, "editScope").mockReturnValue({ action: "model", persona: "sample", title: "对话模型", signal });
  const finish = vi.spyOn(panels, "finishEdit").mockImplementation(() => {});
  await renderModelSelector();
  await choose.onclick!();
  expect(save.disabled).toBe(true);
  await choose.onclick!();
  expect(save.disabled).toBe(false);
  expect(calls).toEqual([["GET", modelUrl, undefined]]);
  expect(label.textContent).toBe("跟随角色");
  await save.onclick!();
  expect(calls[1]).toEqual(["PUT", modelUrl, model]);
  expect(finish).toHaveBeenCalledWith(signal);
  expect(label.textContent).toBe("Other");
  state.step = "use";
  switchComposer("sample");
  await sendChatMessage("now");
  expect(calls[2]).toEqual(["POST", api + "/personas/sample/messages",
    { projectId: "test", message: "now", turnId: expect.any(String) }]);
  await renderModelSelector();
  follow.onclick!();
  await save.onclick!();
  expect(calls.slice(3)).toEqual([["GET", modelUrl, undefined], ["DELETE", modelUrl, undefined]]);
  expect(label.textContent).toBe("跟随角色");
});
