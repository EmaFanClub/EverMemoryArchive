import type { AccessState, AccessOperation, WorldAccessPort } from "@prism-shadow/ema-world/world-access.js";
import {
  OutdoorSource,
  clock,
  type Environment,
  type Scope,
  type Settings,
} from "./sources.js";

export interface Frame {
  connected: boolean;
  permissions: Partial<Record<Scope, AccessState>>;
  data: Environment;
}
export const operations: readonly AccessOperation[] = [
  { scope: "time", label: "日期与时间", kind: "read", persistent: true },
  { scope: "weather", label: "天气状况", kind: "read", persistent: true },
  { scope: "outdoor", label: "室外温湿度", kind: "read" },
];
interface Dependencies {
  now?: () => number;
  get?: typeof fetch;
  config: Settings;
}
export class RealityBroker {
  #now: () => number;
  #source: OutdoorSource;
  #config: Settings;
  #closed = false;
  #registration?: { dispose(): void };

  constructor({ now = Date.now, get = fetch, config }: Dependencies) {
    this.#now = now;
    this.#config = config;
    this.#source = new OutdoorSource(get, now);
  }
  // The plugin offers data only. Its consumer identities and decisions are
  // bound by the enclosing host. No enumeration of registry peers.
  attach(port: WorldAccessPort) {
    if (this.#closed || this.#registration) throw Error("provider already attached");
    const registration = port.provide(operations, {
      source: (scope) => {
        const p = this.#config;
        if (scope === "time") return p.zone;
        return p.mode === "off"
          ? null
          : JSON.stringify([p.mode, p.city?.lat, p.city?.lon, p.city?.label]);
      },
      read: async (fields) => {
        const p = this.#config;
        const values = await this.#source.read(
          p,
          fields.includes("weather"),
          fields.includes("outdoor"),
        );
        if (this.#closed) return {};
        return {
          ...values,
          ...(fields.includes("time") ? { time: clock(this.#now(), p.zone) } : {}),
        };
      },
    });
    this.#registration = registration;
    return {
      dispose: () => {
        registration.dispose();
        if (this.#registration === registration) this.#registration = undefined;
      },
    };
  }

  dispose() {
    this.#closed = true;
    this.#registration?.dispose();
  }
}
