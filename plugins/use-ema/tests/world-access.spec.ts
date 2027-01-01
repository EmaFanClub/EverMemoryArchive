import type { WorldClient } from "@prism-shadow/EverMemoryArchive/world/world-client";
import { it, expect } from "vitest";
import { WorldAccess } from "@prism-shadow/ema-world";
import { createUseEmaRoutes } from "../src/routes.js";
it("only the workbench owner route accepts scoped decisions; ignores no extra fields", async () => {
  const access = new WorldAccess();
  const app = createUseEmaRoutes({ worldClient: { access } as unknown as WorldClient });
  const url = "/api/plugins/@penguinharness/use-ema/access/worlds";
  const headers = { "x-ema-workbench": "world-access", "Content-Type": "application/json" };
  const post = (body: unknown) =>
    app.request(url, { headers, method: "POST", body: JSON.stringify(body) });
  const a = access.mount("reader").port;
  access
    .mount("library")
    .port.provide([{ scope: "page", label: "页码", kind: "read" }], {
      source: () => "a",
      read: () => ({ page: 51, notes: 42 }),
    });
  a.request("library", ["page"], "bookmark");
  expect((await app.request(url)).status).toBe(403);
  expect(
    (await app.request(url, { headers: { ...headers, "sec-fetch-site": "cross-site" } })).status,
  ).toBe(403);
  const r = await app.request(url, { headers });
  expect(r.headers.get("cache-control")).toBe("no-store");
  const json = await r.json();
  const id = json.requests[0].id;
  expect((await post({ id, action: "allow", world: "somebody" })).status).toBe(409);
  expect((await post({ id, action: "allow", duration: "always" })).status).toBe(409);
  expect((await post({ id, action: "allow", duration: 0 })).status).toBe(200);
  expect((await a.read("library")).data).toEqual({ page: 51 });
  expect((await post({ id, action: "revoke" })).status).toBe(200);
  expect((await a.read("library")).data).toEqual({});
  access.dispose();
});
