import { WorldAccess } from "@prism-shadow/ema-world/world-access.js";
import { describe, it, expect, vi } from "vitest";
import { RealityBroker } from "../src/broker.js";
import { settings, condition, clock } from "../src/sources.js";
import { ownerRoutes } from "../src/admin.js";
import plugin, { EmaRealWorldPlugin, RealWorld, createWorld } from "../src/index.js";
import type { Frame } from "../src/broker.js";
const t = Date.UTC(2026, 11, 17, 0, 40, 0);
const manual = {
  zone: "Asia/Shanghai",
  mode: "manual",
  condition: "snow",
  temperature: 4,
  humidity: 65,
};
const model = { ...manual, mode: "model", city: "Fixture", lat: 12.34, lon: 56.78 };
const fields = ["time", "weather", "outdoor"] as const;
const pack = () =>
  Response.json({
    latitude: 1,
    longitude: 2,
    current: { time: t / 1000, weather_code: 71, temperature_2m: 4, relative_humidity_2m: 65 },
  });
function setup(input: Record<string, unknown> = model, get = vi.fn(async () => pack())) {
  let now = t;
  const config = settings(input);
  const b = new RealityBroker({ config, now: () => now, get });
  const access = new WorldAccess({ now: () => now });
  const provider = access.mount("real");
  b.attach(provider.port);
  function mount(id: string) {
    const { port, dispose } = access.mount(id);
    return {
      request: (fields: string[], purpose: string) => port.request("real", fields, purpose),
      read: () => port.read("real") as Promise<Frame>,
      disconnect: dispose,
    };
  }
  const a = mount("hd0"), other = mount("web");
  const request = () => a.request([...fields], "窗外");
  const grant = (key: string) => access.decide(access.list().find(r => r.scope === key)!.id, "allow");
  return { b, config, access, provider, mount, a, other, get, request, grant, advance: (n: number) => (now += n) };
}
describe("optional world boundary", () => {
  it("zero ambient permission, explicit per field consent and no metadata leaks", async () => {
    const { access, a, other, get, request, grant } = setup();
    expect((await a.read()).data).toEqual({});
    request();
    request();
    expect(access.list()).toHaveLength(3);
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
    const { a, access, advance, request, grant } = setup(manual);
    request();
    const [rule, weather] = access.list();
    grant("time");
    access.decide(weather.id, "deny");
    request();
    expect((await a.read()).permissions.weather).toBe("denied");
    advance(900000);
    expect((await a.read()).data).toEqual({});
    expect(request().permissions.time).toBe("pending");
    expect(() => access.decide(rule.id, "allow")).toThrow();
    access.decide(weather.id, "reset");
    request();
    expect((await a.read()).permissions.weather).toBe("pending");
    expect(() => access.decide(rule.id, "allow", -30)).toThrow();
  });
  it("denies room readings when switching source, city, zone, or instance", async () => {
    const { a, b, config, provider, mount, request, grant } = setup(manual);
    request();
    fields.forEach(grant);
    expect((await a.read()).data.outdoor?.temperature).toBe(4);
    config.temperature = 11;
    expect((await a.read()).data.outdoor?.temperature).toBe(11);
    Object.assign(config, settings({ ...model, zone: "UTC" }));
    expect((await a.read()).data).toEqual({});
    a.disconnect();
    const fresh = mount("hd0");
    expect((await fresh.read()).permissions).toEqual({});
    expect((await a.read()).connected).toBe(false);
    b.dispose();
    expect((await fresh.read()).connected).toBe(false);
    provider.dispose(); // The Hub owns the registration, not the adapter.
    expect(fresh.request(["time"], "new").connected).toBe(false);
  });
  it("coalesces model reads; a grant revoked during fetch never receives the result", async () => {
    let resolve!: (x: Response) => void;
    const { a, access, request, grant, get } = setup(model,
      vi.fn(() => new Promise<Response>((r) => (resolve = r))),
    );
    request();
    grant("outdoor");
    const results = [a.read(), a.read()];
    expect(get).toHaveBeenCalledTimes(1);
    expect(String(get.mock.calls[0][0])).not.toContain("weather_code");
    const id = access.list()[2].id;
    access.decide(id, "revoke");
    access.decide(id, "reset");
    request();
    grant("outdoor");
    resolve(pack());
    for (const r of await Promise.all(results)) expect(r.data).toEqual({});
    expect((await a.read()).data.outdoor?.humidity).toBe(65);
    expect(get).toHaveBeenCalledTimes(1);
  });
  it("provider timeout, invalid fields and old model data never become sensor data", async () => {
    const { a, request, grant, get, advance } = setup();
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
    expect(() => settings({ ...model, zone: "Not/Real" })).toThrow();
    expect(() => settings({ ...model, lat: undefined })).toThrow();
    expect(() => settings({ ...model, city: " " })).toThrow();
    expect(() =>
      settings({ ...model, lat: 200 }),
    ).toThrow();
    expect(() => settings({ ...manual, humidity: 101 })).toThrow();
    expect(() => settings({ ...manual, temperature: NaN })).toThrow();
    const stale = setup(model,
      vi.fn(async () => Response.json({ current: { time: t / 1000 - 7200, weather_code: 0 } })),
    );
    stale.request();
    stale.grant("weather");
    expect((await stale.a.read()).data).toEqual({});
  });
  it("no preapproval when no source exists and no simulated device fallthrough", async () => {
    const { config, a, get, request, grant } = setup({ ...manual, mode: "off" });
    request();
    expect(() => grant("weather")).toThrow();
    expect((await a.read()).data).toEqual({});
    expect(get).not.toHaveBeenCalled();
    config.mode = "manual";
    grant("weather");
    const frame = await a.read();
    expect(frame.data.weather?.source).toBe("manual");
    expect(get).not.toHaveBeenCalled();
  });
  it("isolates owner actions and binds the port to the actual registered instance", async () => {
    const service = new WorldAccess();
    const b = new RealityBroker({ config: settings(manual) });
    const provider = service.mount("real"),
      world = new RealWorld(b);
    const stop = world.start({ access: provider.port } as never);
    let alive = true;
    const reader = service.mount("window", { alive: () => alive }).port;
    expect(Object.keys(reader)).not.toContain("decide");
    reader.request("real", ["time"], "钟表");
    expect(b).not.toHaveProperty("requests");
    const rule = service.list()[0];
    expect(rule.world).toBe("window");
    expect(b).not.toHaveProperty("decide");
    service.decide(rule.id, "allow");
    expect((await reader.read("real")).data.time).toBeDefined();
    alive = false;
    expect((await reader.read("real")).connected).toBe(false);
    stop.dispose();
    service.dispose();
  });
  it("uses only Penguin settings; manual weather is private until granted", async () => {
    expect(plugin.modules).toContain(EmaRealWorldPlugin);
    const p = new EmaRealWorldPlugin();
    const get = vi.fn(() => ({ ...model, mode: "manual" }));
    Object.assign(p, { pluginConfig: { get } });
    const source = p.world()!;
    expect(get).toHaveBeenCalledWith("ema-world-real");
    expect(source.moduleUrl).toMatch(/^file:/);
    expect(source.options).toEqual(manual);
    const world = createWorld(source);
    const access = new WorldAccess();
    const stop = world.start({ access: access.mount("real").port } as never);
    const reader = access.mount("window").port;
    reader.request("real", ["weather"], "窗外");
    expect((await reader.read("real")).data).toEqual({});
    access.decide(access.list()[0].id, "allow");
    expect((await reader.read("real")).data).toEqual({ weather: { source: "manual", condition: "snow" } });
    stop.dispose();
    access.dispose();
  });
  it("explicit city lookup, fixed endpoints, normalised WMO codes and date rollover", async () => {
    const get = vi.fn(async () =>
      Response.json({ results: [{ name: "Test", latitude: 42.1111, longitude: 12.2222 }] }),
    );
    const app = ownerRoutes(get);
    const headers = { "x-ema-reality": "owner", "content-type": "application/json" };
    const body = JSON.stringify({ city: "Test" });
    expect((await app.request("/search", { method: "POST", body })).status).toBe(403);
    expect((await app.request("/search", {
      method: "POST", body, headers: { ...headers, "sec-fetch-site": "cross-site" },
    })).status).toBe(403);
    expect(get).not.toHaveBeenCalled();
    const result = await app.request("/search", { method: "POST", headers, body });
    expect(await result.json()).toEqual({ cities: [{ label: "Test", lat: 42.11, lon: 12.22 }] });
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
