import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { WorldClient } from "@prism-shadow/ema-world/world-client.js";
import { it, expect } from "vitest";
import { WorldAccess } from "@prism-shadow/ema-world";
import { createUseEmaRoutes } from "../src/routes.js";
it("only the workbench owner route accepts scoped decisions; ignores no extra fields", async ({ onTestFinished }) => {
  const dataRoot = mkdtempSync(join(tmpdir(), "ema-access-")), access = new WorldAccess();
  onTestFinished(() => { access.dispose(); rmSync(dataRoot, { recursive: true, force: true }); });
  const app = createUseEmaRoutes({ dataRoot, worldClient: { access } as unknown as WorldClient });
  const url = "/api/plugins/@penguinharness/use-ema/access/worlds";
  const headers = { "x-ema-workbench": "world-access", "Content-Type": "application/json" };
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
  const path = url + "/" + encodeURIComponent((await r.json()).requests[0].id);
  const put = (body: object) => app.request(path, { headers, method: "PUT", body: JSON.stringify(body) });
  expect((await put({ state: "granted", world: "somebody" })).status).toBe(409);
  expect((await put({ state: "granted", duration: "always" })).status).toBe(409);
  expect((await put({ state: "granted", duration: 0 })).status).toBe(200);
  expect((await a.read("library")).data).toEqual({ page: 51 });
  expect((await put({ state: "revoked" })).status).toBe(200);
  expect((await a.read("library")).data).toEqual({});
  expect((await app.request(path, { headers, method: "DELETE" })).status).toBe(200);
  expect(access.list()).toEqual([]);
});
