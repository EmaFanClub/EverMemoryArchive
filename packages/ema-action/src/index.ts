import { echoesPrivate } from "./private-quote.js";
export * from "./receipts.js";

export type PostInput = { to: string; messages: string[] };
export type ActInput = { here: string; world?: string; action?: string; args?: Record<string, unknown> };
export type ActionInputs = { post: PostInput; act: ActInput; recall: { from: string; query: string } };
export type World = (action: string | undefined, args: Record<string, unknown>, check: () => void) => unknown;
export type Worlds = Record<string, World | undefined>;
export type Speak = (messages: string[], check: () => void) => unknown;
export type PostTarget = { label: string; post: Speak };
export type TurnOptions = {
  worlds?: Worlds;
  targets?: readonly PostTarget[];
  recall?(query: string): string;
};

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
  readonly references: string[] = [];
  readonly #worlds: Worlds;
  readonly #posts = new Map<string, Speak>();
  readonly #memory?: { from: string; recall(query: string): string };
  readonly #recalled: string[] = [];

  constructor({ worlds = {}, targets = [], recall }: TurnOptions, ref: () => string) {
    this.#worlds = worlds;
    const next = () => {
      const id = ref();
      if (!id.trim() || id === this.#memory?.from || id === this.here || this.#posts.has(id)) throw Error("Invalid action reference");
      return id;
    };
    if (recall) {
      this.#memory = { from: next(), recall };
      this.references.push("from: " + this.#memory.from);
    }
    const names = worldNames(worlds);
    if (names.length) {
      this.here = next();
      this.references.push(`here: ${this.here} (${names.join(", ")})`);
    }
    for (const target of targets) {
      const to = next();
      this.#posts.set(to, target.post.bind(target));
      this.references.push(target.label, "to: " + to);
    }
  }

  /** Selection is inert. A queued invocation must still address the same live World. */
  resolve(tool: keyof ActionInputs, input: ActionInputs[keyof ActionInputs],
    privateWords?: () => readonly (readonly string[])[]): ((check: () => void) => unknown) | undefined {
    if (tool === "recall" && "from" in input) {
      const memory = this.#memory;
      if (!memory || memory.from !== input.from) return;
      return () => {
        const text = memory.recall(input.query);
        this.#recalled.push(text);
        return text;
      };
    }
    if (tool === "post" && "to" in input) {
      const send = this.#posts.get(input.to);
      const { messages } = input;
      if (!send || !Array.isArray(messages) || !messages.length || messages.some(text => typeof text !== "string" || !text.trim())) return;
      return check => {
        // A preceding recall can finish while the post is queued.
        if (privateWords) {
          const words = privateWords();
          const blocked = (text: string) => echoesPrivate(text, this.#recalled, ...words);
          if (messages.some(blocked) || messages.length > 1 && blocked(messages.join("")))
            return { stage: "rejected", reason: "message" };
        }
        return send(messages, check);
      };
    }
    if (tool !== "act" || !("here" in input) || !this.here || input.here !== this.here) return;
    const { world, action, args } = input;
    if (world === undefined) return () => ({ worlds: worldNames(this.#worlds) });
    const run = current(this.#worlds, world);
    if (!run) return;
    return async check => {
      if (current(this.#worlds, world) !== run) throw Error("Expired EMA world");
      return (await run(action, args ?? {}, check)) ?? { stage: "rejected", reason: "unavailable" };
    };
  }
}
