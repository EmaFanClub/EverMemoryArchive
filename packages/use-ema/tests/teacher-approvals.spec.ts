import { afterEach, expect, it, vi } from "vitest";
import { teacherApprovals } from "../studio/teacher-approvals.js";
import { studioView } from "../studio/view.js";

vi.mock("../studio/view.js", () => ({ studioView: { renderApprovals: vi.fn() } }));
const render = vi.mocked(studioView.renderApprovals);
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

function desk() {
  const owner = new AbortController(), error = vi.fn();
  const api = vi.fn<(path: string, init: RequestInit) => Promise<Response>>();
  vi.stubGlobal("fetch", api);
  return { owner, api, error, refresh: teacherApprovals("teacher", owner.signal, error) };
}

const url = "/api/sessions/teacher/approvals";
const child = { origin: ["child"], tool_call: { tool_call_id: "call/1", name: "setup", arguments: "{}" } };

it("waits once for registration and posts only an explicit decision to the owning session", async () => {
  const { api, refresh } = desk(), gate = Promise.withResolvers<Response>();
  api.mockReturnValueOnce(gate.promise).mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(Response.json({ approvals: [] }));
  const read = refresh("tool");
  await refresh("tool");
  expect(api.mock.calls.map(([path]) => path)).toEqual([url + "?wait=30"]);
  gate.resolve(Response.json({ approvals: [child] }));
  await read;
  const [items, decide] = render.mock.calls.at(-1)!;
  expect(items).toEqual([child]);
  await decide("other", "allow");
  expect(api).toHaveBeenCalledOnce();
  const post = decide("call/1", "allow");
  await decide("call/1", "deny");
  await post;
  await decide("call/1", "allow");
  expect(render.mock.calls.at(-1)![0]).toEqual([]);
  expect(api.mock.calls.map(([path]) => path)).toEqual([url + "?wait=30", url + "/call%2F1", url]);
  expect(api.mock.calls[1][1]).toMatchObject({ method: "POST", body: '{"decision":"allow"}' });
});

it("drops superseded reads and leaves an explicit refusal alone after switching desks", async () => {
  const { api, owner, refresh, error } = desk();
  const stale = Promise.withResolvers<Response>(), post = Promise.withResolvers<Response>();
  api.mockReturnValueOnce(stale.promise).mockResolvedValueOnce(Response.json({ approvals: [child] })).mockReturnValueOnce(post.promise);
  const read = refresh("tool");
  await refresh();
  expect(api.mock.calls[0][1].signal?.aborted).toBe(true);
  stale.resolve(Response.json({ approvals: [] }));
  await read;
  expect(render).toHaveBeenCalledOnce();
  const sending = render.mock.calls[0][1]("call/1", "deny");
  expect(api.mock.calls[2][1].body).toBe('{"decision":"deny"}');
  owner.abort();
  expect(render.mock.calls.at(-1)![0]).toEqual([]);
  expect(api.mock.calls[2][1].signal).toBeUndefined();
  post.resolve(new Response(null, { status: 404 }));
  await sending;
  expect(render).toHaveBeenCalledTimes(2);
  expect(api).toHaveBeenCalledTimes(3);
  expect(error).not.toHaveBeenCalled();
});
