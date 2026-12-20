import { randomUUID } from "node:crypto";
import {
  AccessStore,
  fingerprint,
  type AccessPartition,
  type StoredGrant,
} from "./access-store.js";

export type AccessState = "pending" | "granted" | "revoked" | "expired" | "denied";
export type AccessDuration = 900 | 3600 | 0 | "always";
export type AccessDecision = "allow" | "deny" | "revoke" | "reset";
export interface AccessOperation {
  scope: string;
  label: string;
  kind: "read" | "write" | "send" | "control";
  /** Only an explicitly low-risk read may offer durable consent. */
  persistent?: boolean;
}
export interface AccessFrame {
  connected: boolean;
  permissions: Record<string, AccessState>;
  data: Record<string, unknown>;
}
export interface AccessRequest {
  id: string;
  world: string;
  provider: string;
  scope: string;
  purpose: string;
  label: string;
  kind: AccessOperation["kind"];
  state: AccessState;
  canPersist: boolean;
  persistent: boolean;
  available: boolean;
  until?: number;
}
export interface AccessProvider {
  /** Stable source revision, or null when no such source is configured. Never returned to consumers. */
  source(scope: string): string | null;
  read?(fields: readonly string[]): Promise<Record<string, unknown>> | Record<string, unknown>;
  /** Call check immediately before a side effect after any asynchronous preparation. */
  perform?(operation: string, input: unknown, check: () => void): Promise<unknown> | unknown;
}
export interface WorldAccessPort {
  provide(
    operations: readonly AccessOperation[],
    impl: AccessProvider,
  ): { changed(): void; dispose(): void };
  request(provider: string, scopes: readonly string[], purpose: string): AccessFrame;
  status(provider: string): AccessFrame;
  read(provider: string, scopes?: readonly string[]): Promise<AccessFrame>;
  perform(provider: string, scope: string, input?: unknown): Promise<unknown>;
}
export interface AccessMount {
  /** Host-supplied installation key. Missing key restricts both sides to this run. */
  installation?: string;
  alive?: () => boolean;
  declarations?: readonly AccessOperation[];
}
interface Rule extends AccessRequest {
  binding: string;
  stored: boolean;
}
interface Offer {
  ops: Map<string, AccessOperation>;
  impl: AccessProvider;
}
interface Participant {
  id: string;
  installation?: string;
  alive: () => boolean;
  offer?: Offer;
  declarations?: readonly AccessOperation[];
}
const blank = (): AccessFrame => ({ connected: false, data: {}, permissions: {} });
const valid = (s: string) =>
  typeof s === "string" && /^[a-zA-Z0-9_.-]{1,80}$/.test(s) && !Object.hasOwn(Object.prototype, s);
const key = (a: string, b: string, s: string) => JSON.stringify([a, b, s]);

/** One host-owned policy engine per hub. Only frozen ports go to Worlds. */
export class WorldAccess {
  #members = new Map<string, Participant>();
  #rules = new Map<string, Rule>();
  #store?: AccessStore;
  #now: () => number;
  #closed = false;
  #partitionId?: string;
  matchesPartition(p?: { owner: string; project: string }) {
    return this.#partitionId === (p ? fingerprint(p.owner, p.project) : undefined);
  }
  constructor(options: { partition?: AccessPartition; now?: () => number } = {}) {
    this.#now = options.now ?? Date.now;
    if (options.partition) {
      this.#store = new AccessStore(options.partition);
      this.#partitionId = fingerprint(options.partition.owner, options.partition.project);
    }
  }
  #active(m: Participant | undefined): m is Participant {
    return !!m && !this.#closed && this.#members.get(m.id) === m && m.alive();
  }
  #binding(a: Participant, b: Participant, o: AccessOperation, source: string | null) {
    return fingerprint(
      "world-access-v1",
      a.installation,
      b.installation,
      a.id,
      b.id,
      o.scope,
      o.kind,
      o.label,
      !!o.persistent,
      source,
    );
  }
  #trusted(a: Participant, b: Participant) {
    return Boolean(this.#store && a.installation && b.installation);
  }
  #audit(r: Rule, action: string) {
    this.#store?.audit(r, action, this.#now());
  }
  #save(r: Rule, state: StoredGrant["state"]) {
    this.#store!.set(
      { id: r.id, world: r.world, provider: r.provider, scope: r.scope, binding: r.binding, state },
      r.stored ? r.id : undefined,
    );
    r.stored = true;
  }
  #refresh() {
    if (this.#closed) return;
    // Never restore purpose text, provider data or credentials from disk.
    const saved = new Map(
      (this.#store?.list() ?? []).map((r) => [key(r.world, r.provider, r.scope), r]),
    );
    for (const [k, r] of this.#rules) {
      const a = this.#members.get(r.world),
        b = this.#members.get(r.provider);
      if (
        !this.#active(a) ||
        !this.#active(b) ||
        (b.offer && !b.offer.ops.has(r.scope)) ||
        (r.stored && !saved.has(k))
      )
        this.#rules.delete(k);
    }
    for (const [k, s] of saved) {
      const a = this.#members.get(s.world),
        b = this.#members.get(s.provider);
      if (!this.#active(a) || !this.#active(b) || !b.offer || !this.#trusted(a, b)) continue;
      const op = b.offer.ops.get(s.scope);
      if (!op) continue;
      const prior = this.#rules.get(k);
      if (prior?.id === s.id && prior.state === s.state) continue;
      const active = s.state === "granted";
      this.#rules.set(k, {
        ...s,
        purpose: prior?.id === s.id ? prior.purpose : "已保存的访问决定",
        label: op.label,
        kind: op.kind,
        available: false,
        persistent: active,
        canPersist: false,
        stored: true,
      });
    }
    for (const r of this.#rules.values()) {
      const a = this.#members.get(r.world)!,
        b = this.#members.get(r.provider)!;
      if (!b.offer) continue;
      const o = b.offer.ops.get(r.scope)!;
      const src = b.offer!.impl.source(r.scope);
      const signature = this.#binding(a, b, o, src);
      r.available = typeof src === "string" && src.length > 0;
      r.canPersist = this.#trusted(a, b) && o.kind === "read" && o.persistent === true;
      if (r.state === "pending") {
        // An unconfigured request can be fulfilled after configuration. Issue a
        // fresh id on any source change so an old approval dialog cannot sign it.
        if (r.binding !== signature) {
          r.id = randomUUID();
          r.binding = signature;
        }
      } else if (r.state === "granted") {
        if (!r.available || signature !== r.binding || (r.persistent && !r.canPersist)) {
          this.#revoke(r);
        } else if (r.until !== undefined && r.until <= this.#now()) {
          r.state = "expired";
          this.#audit(r, "expired");
        }
      }
    }
  }
  #revoke(r: Rule) {
    if (r.stored) this.#save(r, "revoked");
    r.state = "revoked";
    r.persistent = false;
    delete r.until;
    this.#audit(r, "revoked");
  }
  list(): AccessRequest[] {
    this.#refresh();
    const rows = [...this.#rules.values()].map(({ binding: _b, stored: _s, ...r }) => r);
    // Even a removed provider's durable grant must be revocable.
    if (!this.#closed)
      for (const s of this.#store?.list() ?? []) {
        if (s.state !== "granted" || rows.some((r) => r.id === s.id)) continue;
        rows.push({
          id: s.id,
          world: s.world,
          provider: s.provider,
          scope: s.scope,
          state: s.state,
          purpose: "未连接的世界",
          label: s.scope,
          kind: "read",
          available: false,
          persistent: true,
          canPersist: false,
        });
      }
    return rows;
  }
  decide(id: string, action: AccessDecision, duration: AccessDuration = 900) {
    if (this.#closed || ![0, 900, 3600, "always"].includes(duration))
      throw Error("invalid duration");
    this.#refresh();
    const r = [...this.#rules.values()].find((v) => v.id === id);
    if (!r) {
      const row = this.#store?.list().find((s) => s.id === id && s.state === "granted");
      if (!row || action !== "revoke") throw Error("unknown request");
      this.#store!.set({ ...row, state: "revoked" }, row.id);
      this.#store!.audit(row, "revoked", this.#now());
      return;
    }
    if (action === "reset" && ["denied", "revoked", "expired"].includes(r.state)) {
      if (r.stored) this.#store!.set({ ...r, state: "revoked" }, r.id, true);
      this.#rules.delete(key(r.world, r.provider, r.scope));
      this.#audit(r, action);
      return;
    }
    if (action === "revoke" && r.state === "granted") {
      this.#revoke(r);
      return;
    }
    if (
      r.state === "granted" &&
      action === "allow" &&
      duration === "always" &&
      r.canPersist &&
      !r.persistent &&
      r.available
    ) {
      this.#save(r, "granted");
      r.persistent = true;
      delete r.until;
      this.#audit(r, "always");
      return;
    }
    if (r.state !== "pending") throw Error("stale request");
    if (action === "deny") {
      if (r.canPersist) this.#save(r, "denied");
      r.state = "denied";
    } else if (action === "allow" && r.available) {
      if (duration === "always") {
        if (!r.canPersist) throw Error("not eligible for durable consent");
        this.#save(r, "granted");
        r.persistent = true;
      } else if (duration) r.until = this.#now() + duration * 1000;
      r.state = "granted";
    } else throw Error("invalid decision");
    this.#audit(r, r.persistent ? "always" : action);
  }
  #report(a: Participant, b: Participant | undefined) {
    const frame = blank();
    if (!this.#active(a) || !this.#active(b) || !b.offer) return frame;
    this.#refresh();
    frame.connected = true;
    for (const r of this.#rules.values())
      if (r.world === a.id && r.provider === b.id) frame.permissions[r.scope] = r.state;
    return frame;
  }
  #request(a: Participant, b: Participant | undefined, fields: readonly string[], purpose: string) {
    if (!this.#active(a) || !this.#active(b)) return blank();
    const ops = b.offer?.ops ?? new Map(b.declarations?.map((o) => [o.scope, o]));
    if (
      !Array.isArray(fields) ||
      !fields.length ||
      fields.length > ops.size ||
      new Set(fields).size !== fields.length ||
      fields.some((f) => !valid(f) || !ops.has(f)) ||
      typeof purpose !== "string" ||
      !purpose.trim() ||
      purpose.length > 120
    )
      throw Error("bad request");
    this.#refresh();
    for (const scope of fields) {
      const k = key(a.id, b.id, scope),
        old = this.#rules.get(k);
      if (old && old.state !== "expired") continue;
      const op = ops.get(scope)!;
      const r: Rule = {
        id: randomUUID(),
        world: a.id,
        provider: b.id,
        scope,
        purpose: purpose.trim(),
        label: op.label,
        kind: op.kind,
        state: "pending",
        available: false,
        persistent: false,
        canPersist: false,
        stored: false,
        binding: this.#binding(a, b, op, b.offer?.impl.source(scope) ?? null),
      };
      this.#rules.set(k, r);
      this.#audit(r, "pending");
    }
    return this.#report(a, b);
  }
  async #read(a: Participant, b: Participant | undefined, only?: readonly string[]) {
    const frame = this.#report(a, b);
    if (!frame.connected || !b?.offer) return frame;
    const offer = b.offer;
    const grants = new Map<string, Rule>();
    for (const op of offer.ops.values()) {
      if (
        op.kind !== "read" ||
        frame.permissions[op.scope] !== "granted" ||
        (only && !only.includes(op.scope))
      )
        continue;
      grants.set(op.scope, this.#rules.get(key(a.id, b.id, op.scope))!);
    }
    if (!grants.size || !offer.impl.read) return frame;
    const data = await offer.impl.read([...grants.keys()]);
    const after = this.#report(a, b);
    if (b.offer === offer && after.connected)
      for (const [field, grant] of grants) {
        if (
          after.permissions[field] === "granted" &&
          this.#rules.get(key(a.id, b.id, field)) === grant &&
          Object.hasOwn(data, field)
        )
          after.data[field] = structuredClone(data[field]);
      }
    return after;
  }
  async #perform(a: Participant, b: Participant | undefined, scope: string, input: unknown) {
    const f = this.#report(a, b);
    if (
      !b?.offer ||
      !b.offer.ops.has(scope) ||
      b.offer.ops.get(scope)?.kind === "read" ||
      !b.offer.impl.perform ||
      f.permissions[scope] !== "granted"
    )
      throw Error("not granted");
    const offer = b.offer,
      k = key(a.id, b.id, scope),
      grant = this.#rules.get(k);
    const check = () => {
      if (
        this.#report(a, b).permissions[scope] !== "granted" ||
        this.#rules.get(k) !== grant ||
        b.offer !== offer
      )
        throw Error("grant lost");
    };
    check();
    const value = await offer.impl.perform!(scope, structuredClone(input), check);
    check();
    return structuredClone(value);
  }
  mount(id: string, options: AccessMount = {}) {
    if (this.#closed || !valid(id) || this.#members.has(id)) throw Error("invalid world");
    const m: Participant = {
      id,
      installation: options.installation?.trim(),
      alive: options.alive ?? (() => true),
      declarations: options.declarations ? structuredClone(options.declarations) : undefined,
    };
    this.#members.set(id, m);
    const detach = () => {
      if (this.#members.get(id) !== m) return;
      this.#members.delete(id);
      for (const [k, r] of this.#rules)
        if (r.provider === id || r.world === id) this.#rules.delete(k);
    };
    const port: WorldAccessPort = {
      provide: (operations, impl) => {
        if (!this.#active(m) || m.offer || !operations.length) throw Error("inactive provider");
        const ops = new Map<string, AccessOperation>();
        for (const o of operations) {
          if (
            !valid(o.scope) ||
            !o.label?.trim() ||
            o.label.length > 80 ||
            ops.has(o.scope) ||
            !["read", "write", "send", "control"].includes(o.kind)
          )
            throw Error("bad operation");
          if (
            m.declarations &&
            !m.declarations.some(
              (d) =>
                d.scope === o.scope &&
                d.kind === o.kind &&
                !!d.persistent === !!o.persistent &&
                d.label === o.label,
            )
          )
            throw Error("undeclared operation");
          ops.set(o.scope, { ...o });
        }
        const offer = { ops, impl };
        m.offer = offer;
        const changed = () => {
          if (this.#active(m) && m.offer === offer) this.#refresh();
        };
        changed();
        return {
          changed,
          dispose: () => {
            if (m.offer !== offer) return;
            delete m.offer;
            for (const [k, r] of this.#rules) if (r.provider === m.id) this.#rules.delete(k);
          },
        };
      },
      request: (target, fields, purpose) =>
        this.#request(m, this.#members.get(target), fields, purpose),
      status: (target) => this.#report(m, this.#members.get(target)),
      read: (target, only) => this.#read(m, this.#members.get(target), only),
      perform: (target, scope, input) => this.#perform(m, this.#members.get(target), scope, input),
    };
    return { port: Object.freeze(port), dispose: detach };
  }
  dispose() {
    if (this.#closed) return;
    this.#closed = true;
    this.#members.clear();
    this.#rules.clear();
    this.#store?.close();
  }
}
