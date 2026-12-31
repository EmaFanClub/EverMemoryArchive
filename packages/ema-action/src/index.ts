export * from "./receipts.js";

export type PostInput = { to: string; messages: string[] };
export type ActInput = { here: string; world?: string; action?: string; args?: Record<string, unknown> };
export type World = (action: string | undefined, args: Record<string, unknown>, check: () => void) => unknown;
export type Worlds = Record<string, World | undefined>;
export type Speak = (messages: string[], check: () => void) => unknown;
export type PostTarget = { label: string; post: Speak };

function current(worlds: Worlds, name: string): World | undefined {
  const entry = Object.getOwnPropertyDescriptor(worlds, name);
  return entry?.enumerable && typeof entry.value === "function" ? entry.value : undefined;
}

export function worldNames(worlds: Worlds) {
  return Object.keys(worlds).filter(name => current(worlds, name));
}

/** A turn offers destinations and Worlds, never a default utterance.
 * The host supplies opaque references and authorizes each resolved call.
 * A target's receipt is returned as-is: queued does not mean delivered. */
export class TurnActions {
  readonly here?: string;
  readonly targets: readonly { label: string; to: string }[];
  readonly #worlds: Worlds;
  readonly #posts = new Map<string, Speak>();

  constructor({ worlds = {}, targets = [] }: {
    worlds?: Worlds;
    targets?: readonly PostTarget[];
  }, ref: () => string) {
    this.#worlds = worlds;
    const next = () => {
      const id = ref();
      if (!id.trim() || id === this.here || this.#posts.has(id)) throw Error("Invalid action reference");
      return id;
    };
    if (this.names.length) this.here = next();
    this.targets = targets.map(target => {
      const to = next();
      this.#posts.set(to, target.post.bind(target));
      return { label: target.label, to };
    });
  }

  get names() { return worldNames(this.#worlds); }

  /** Selection is inert. A queued invocation must still address the same live World. */
  resolve(tool: "post" | "act", input: PostInput | ActInput): ((check: () => void) => unknown) | undefined {
    if (tool === "post" && "to" in input) {
      const send = this.#posts.get(input.to);
      const { messages } = input;
      if (!send || !Array.isArray(messages) || !messages.length || messages.some(text => typeof text !== "string" || !text.trim())) return;
      return check => send(messages, check);
    }
    if (tool !== "act" || !("here" in input) || !this.here || input.here !== this.here) return;
    const { world, action, args } = input;
    if (world === undefined) return () => ({ worlds: this.names });
    const run = current(this.#worlds, world);
    if (!run) return;
    return async check => {
      if (current(this.#worlds, world) !== run) throw Error("Expired EMA world");
      return (await run(action, args ?? {}, check)) ?? { stage: "rejected", reason: "unavailable" };
    };
  }
}
