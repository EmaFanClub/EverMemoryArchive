import { WorldAccess } from "@prism-shadow/EverMemoryArchive/world-sdk";
import { describe, it, expect, vi } from "vitest";
import { readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RealityBroker } from "../src/broker.js";
import { defaults, condition, clock, cities } from "../src/sources.js";
import { ownerRoutes } from "../src/admin.js";
import plugin, { EmaRealWorldPlugin, RealWorld, createWorld } from "../src/index.js";
import { openLocalReality } from "../src/host.js";
const t = Date.UTC(2026, 11, 17, 0, 40, 0);
const manual = {
  ...defaults(),
  zone: "Asia/Shanghai",
  mode: "manual",
  condition: "snow",
  temperature: 4,
  humidity: 65,
};
const model = { ...manual, mode: "model", city: { label: "Fixture", lat: 12.34, lon: 56.78 } };
const fields = ["time", "weather", "outdoor"] as const;
const pack = () =>
  Response.json({
    latitude: 1,
    longitude: 2,
    current: { time: t / 1000, weather_code: 71, temperature_2m: 4, relative_humidity_2m: 65 },
  });
function setup(get = vi.fn(async () => pack())) {
  let now = t;
  const b = new RealityBroker({ now: () => now, get });
  const a = b.mount("hd0"),
    other = b.mount("web");
  const request = () => a.request([...fields], "窗外");
  const grant = (key: string) =>
    b.decide(b.owner().requests.find((r) => r.scope === key)!.id, "allow");
  return { b, a, other, get, request, grant, advance: (n: number) => (now += n) };
}
describe("optional world boundary", () => {
  it("zero ambient permission, explicit per field consent and no metadata leaks", async () => {
    const { b, a, other, get, request, grant } = setup();
    expect((await a.read()).data).toEqual({});
    b.configure(model);
    request();
    request();
    expect(b.owner().requests).toHaveLength(3);
    expect((await a.read()).data).toEqual({});
    grant("time");
    expect((await a.read()).data).toEqual({ time: { time: "08:40", date: "2026-12-17" } });
    expect(get).not.toHaveBeenCalled();
    grant("weather");
    const frame = await a.read();
    expect(frame.data.weather).toEqual({ source: "model", condition: "snow" });
    expect(frame.data.outdoor).toBeUndefined();
    expect(String(get.mock.calls[0][0])).not.toContain("humidity");
    for (const field of [
      "Fixture",
      "longitude",
      "lat",
      "lon",
      "Shanghai",
      "12.34",
      "56.78",
      "humidity",
    ])
      expect(JSON.stringify(frame)).not.toContain(field);
    expect((await other.read()).data).toEqual({});
    expect(Object.keys(a)).toEqual(["request", "read", "disconnect"]);
    expect(() => a.request(["admin" as never], "x")).toThrow();
  });
  it("grants expire by wall time, reject stale decisions and require fresh approval", async () => {
    const { a, b, advance, request, grant } = setup();
    b.configure(manual);
    request();
    const [rule, weather] = b.owner().requests;
    grant("time");
    b.decide(weather.id, "deny");
    request();
    expect((await a.read()).permissions.weather).toBe("denied");
    advance(900000);
    expect((await a.read()).data).toEqual({});
    expect(request().permissions.time).toBe("pending");
    expect(() => b.decide(rule.id, "allow")).toThrow();
    b.decide(weather.id, "reset");
    request();
    expect((await a.read()).permissions.weather).toBe("pending");
    expect(() => b.decide(rule.id, "allow", -30)).toThrow();
  });
  it("denies room readings when switching source, city, zone, or instance", async () => {
    const { a, b, request, grant } = setup();
    b.configure(manual);
    request();
    fields.forEach(grant);
    expect((await a.read()).data.outdoor?.temperature).toBe(4);
    b.configure({ ...manual, temperature: 11 });
    expect((await a.read()).data.outdoor?.temperature).toBe(11);
    b.configure({ ...model, zone: "UTC" });
    expect((await a.read()).data).toEqual({});
    a.disconnect();
    const fresh = b.mount("hd0");
    expect((await fresh.read()).permissions).toEqual({});
    expect((await a.read()).connected).toBe(false);
    b.dispose();
    expect(fresh.request(["time"], "new").connected).toBe(false);
  });
  it("coalesces model reads; a grant revoked during fetch never receives the result", async () => {
    let resolve!: (x: Response) => void;
    const { a, b, request, grant, get } = setup(
      vi.fn(() => new Promise<Response>((r) => (resolve = r))),
    );
    b.configure(model);
    request();
    grant("outdoor");
    const results = [a.read(), a.read()];
    expect(get).toHaveBeenCalledTimes(1);
    expect(String(get.mock.calls[0][0])).not.toContain("weather_code");
    const id = b.owner().requests[2].id;
    b.decide(id, "revoke");
    b.decide(id, "reset");
    request();
    grant("outdoor");
    resolve(pack());
    for (const r of await Promise.all(results)) expect(r.data).toEqual({});
    expect((await a.read()).data.outdoor?.humidity).toBe(65);
    expect(get).toHaveBeenCalledTimes(1);
  });
  it("provider timeout, invalid fields and old model data never become sensor data", async () => {
    const { a, b, request, grant, get, advance } = setup();
    b.configure(model);
    request();
    fields.forEach(grant);
    get.mockRejectedValueOnce(Error("offline"));
    expect(Object.keys((await a.read()).data)).toEqual(["time"]);
    await a.read();
    expect(get).toHaveBeenCalledTimes(1);
    advance(60500);
    get.mockResolvedValueOnce(
      Response.json({
        current: {
          time: t / 1000,
          weather_code: 0,
          temperature_2m: null,
          relative_humidity_2m: 999,
        },
      }),
    );
    expect((await a.read()).data.outdoor).toBeUndefined();
    expect(() => b.configure({ ...model, zone: "Not/Real" })).toThrow();
    expect(() =>
      b.configure({ ...model, city: { lat: 200, lon: 60, label: "invalid" } }),
    ).toThrow();
    expect(() => b.configure({ ...manual, humidity: 101 })).toThrow();
    expect(() => b.configure({ ...manual, temperature: NaN })).toThrow();
    const stale = setup(
      vi.fn(async () => Response.json({ current: { time: t / 1000 - 7200, weather_code: 0 } })),
    );
    stale.b.configure(model);
    stale.request();
    stale.grant("weather");
    expect((await stale.a.read()).data).toEqual({});
  });
  it("no preapproval when no source exists and no simulated device fallthrough", async () => {
    const { b, a, get, request, grant } = setup();
    request();
    expect(() => grant("weather")).toThrow();
    expect((await a.read()).data).toEqual({});
    expect(get).not.toHaveBeenCalled();
    b.configure(manual);
    grant("weather");
    const frame = await a.read();
    expect(frame.data.weather?.source).toBe("manual");
    expect(get).not.toHaveBeenCalled();
  });
  it("isolates owner actions and binds the port to the actual registered instance", async () => {
    const service = new WorldAccess();
    const b = new RealityBroker();
    const provider = service.mount("real"),
      world = new RealWorld(b);
    const stop = world.start({ access: provider.port } as never);
    let alive = true;
    const reader = service.mount("window", { alive: () => alive }).port;
    expect(Object.keys(reader)).not.toContain("decide");
    reader.request("real", ["time"], "钟表");
    expect(b.owner().requests).toEqual([]);
    expect(b.owner().managed).toBe(true);
    const rule = service.list()[0];
    expect(rule.world).toBe("window");
    expect(() => b.decide(rule.id, "allow")).toThrow();
    service.decide(rule.id, "allow");
    expect((await reader.read("real")).data.time).toBeDefined();
    alive = false;
    expect((await reader.read("real")).connected).toBe(false);
    stop.dispose();
    service.dispose();
  });
  it("Penguin factory plus user workbench operate on the same broker, no grants on disk", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ema-real-test-"));
    expect(plugin.modules).toContain(EmaRealWorldPlugin);
    const p = new EmaRealWorldPlugin();
    p.setup();
    const world = createWorld({ config: { world: { dataDir: dir } } } as never);
    const source = p.world(async req => world.ownerRequest(req));
    expect(source.moduleUrl).toMatch(/^file:/);
    expect(world).toBeInstanceOf(RealWorld);
    const headers = { "X-EMA-Reality": "owner", "Content-Type": "application/json" };
    expect((await p.routes.request("/state")).status).toBe(403);
    const response = await p.routes.request("/configure", {
      method: "POST",
      headers,
      body: JSON.stringify(manual),
    });
    expect(response.status).toBe(200);
    const file = join(dir, "real-world", "settings.json");
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(manual);
    expect(new RealityBroker({ file }).owner().requests).toHaveLength(0);
    source.dispose();
    world.dispose();
    expect((await p.routes.request("/state", { headers })).status).toBe(503);
  });
  it("separate loopback owner origin, no authority via the consumer port", async () => {
    const host = await openLocalReality();
    try {
      const u = host.ownerUrl + "api/state",
        headers = { "X-EMA-Reality": "owner" };
      expect((await fetch(u)).status).toBe(403);
      expect(
        (await fetch(u, { headers: { ...headers, Origin: "https://different.invalid" } })).status,
      ).toBe(403);
      expect((await fetch(new URL("/api/state", u), { headers })).status).toBe(403);
      const p = host.mount("hd0");
      p.request(["time"], "clock");
      const r = await (await fetch(u, { headers })).json();
      expect(r.requests[0].state).toBe("pending");
      expect((await p.read()).data).toEqual({});
    } finally {
      host.close();
    }
  });
  it("explicit city lookup, fixed endpoints, normalised WMO codes and date rollover", async () => {
    const get = vi.fn(async () =>
      Response.json({ results: [{ name: "Test", latitude: 42.1111, longitude: 12.2222 }] }),
    );
    expect(await cities("Test", get)).toEqual([{ label: "Test", lat: 42.11, lon: 12.22 }]);
    expect(new URL(get.mock.calls[0][0]).hostname).toBe("geocoding-api.open-meteo.com");
    expect([0, 2, 45, 61, 71, 95].map(condition)).toEqual([
      "clear",
      "cloudy",
      "fog",
      "rain",
      "snow",
      "storm",
    ]);
    expect(() => condition(999)).toThrow();
    expect(clock(t, "America/Los_Angeles")).toEqual({ date: "2026-12-16", time: "16:40" });
    const app = ownerRoutes(new RealityBroker());
    expect(
      (
        await app.request("/decide", {
          method: "POST",
          headers: { "x-ema-reality": "owner", "content-type": "application/json" },
          body: '{"action":"allow"}',
        })
      ).status,
    ).toBe(404); // Penguin settings no longer exposes a local decision route.
  });
});
