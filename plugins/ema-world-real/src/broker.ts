import { randomUUID } from "node:crypto";
import { readFileSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  type AccessState,
  type WorldAccessPort,
  type AccessOperation,
} from "@prism-shadow/EverMemoryArchive/world-sdk";
import {
  OutdoorSource,
  defaults,
  clock,
  settings,
  cities,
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
  file?: string;
}
export class RealityBroker {
  #now: () => number;
  #get: typeof fetch;
  #source: OutdoorSource;
  #config: Settings = defaults();
  #file?: string;
  #closed = false;
  #registration?: { changed(): void; dispose(): void };

  constructor({ now = Date.now, get = fetch, file }: Dependencies = {}) {
    this.#now = now;
    this.#get = get;
    this.#file = file;
    this.#source = new OutdoorSource(get, now);
    if (file)
      try {
        this.#config = settings(JSON.parse(readFileSync(file, "utf8")));
      } catch {
        /* invalid or missing: offline */
      }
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
        if (p !== this.#config || this.#closed) return {};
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

  owner() {
    return { config: structuredClone(this.#config) };
  }
  configure(input: unknown) {
    if (this.#closed) throw Error("closed");
    const p = settings(input);
    if (this.#file) {
      mkdirSync(dirname(this.#file), { recursive: true, mode: 0o700 });
      const tmp = this.#file + "." + randomUUID() + ".tmp";
      writeFileSync(tmp, JSON.stringify(p), { mode: 0o600, flag: "wx" });
      renameSync(tmp, this.#file);
    }
    this.#config = p;
    this.#source = new OutdoorSource(this.#get, this.#now);
    this.#registration?.changed();
    return this.owner();
  }
  search(name: unknown) {
    return cities(name, this.#get);
  }
  dispose() {
    this.#closed = true;
    this.#registration?.dispose();
  }
}
