import { hash, randomBytes } from "node:crypto";
import { TurnActions, type PostTarget, type TurnOptions, type World, type WorldPost, type Worlds } from "@prism-shadow/ema-action";
import { priorWords } from "@prism-shadow/ema-cognition/evidence.js";
import type { ActorSession, ActorStoreChat, ActorStoreMessage, ActorStoreMeta } from "@prism-shadow/ema-transcript/reader.js";
import type { ActorStore } from "@prism-shadow/ema-transcript/store.js";
import { postWorldMessages } from "@prism-shadow/ema-world/world-post.js";
import type { ActorMcp } from "./mcp.js";
import type { SessionInput } from "./session.js";

export type ActionAccess = Pick<TurnOptions, "worlds" | "recall"> & {
  media?: Worlds;
  mcp: Pick<ActorMcp, "open">;
  now: number;
  validate(): void;
};

/** These are live operations, not instructions to interpret a model's last message. */
export function actionsFor(access: ActionAccess, start: ActorStoreChat, store: Pick<ActorStore, "head">,
  { privateTurn, targets, route, scene }: SessionInput) {
  const { worlds, recall, mcp, now, validate } = access;
  const actions = new TurnActions({
    // A route cannot override installed contact or media grants. A live scene owns its own controls.
    worlds: { ...route, ...worlds, ...access.media, ...scene },
    targets,
    recall: recall && (query => store.head()?.resetId === start.resetId ? recall(query) : "没有找到相关经历。"),
  }, () => randomBytes(12).toString("base64url"));

  return {
    references: actions.references,
    open(id: string, resumed: ActorSession | undefined, sent: readonly string[], cold: () => readonly string[]) {
      // A reused handle also heard earlier turns directly, even without a memory provider.
      let words: readonly (readonly string[])[] | undefined;
      const privateWords = privateTurn ? undefined : () => words ??= resumed
        ? [sent, cold(), priorWords(start, start.personaId, now, resumed)] : [sent];
      return mcp.open(id, {
        validate,
        turn: {
          here: actions.here,
          // Resolving a reference never skips live tool authorization.
          resolve: (tool, input) => actions.resolve(tool, input, privateWords),
        },
      });
    },
  };
}

/** A device and a reply share one receipt identity. Legacy IDs did not include the World. */
export function recordWorldPost(store: Pick<ActorStore, "append">, seed: ActorStoreMeta,
  post: WorldPost & { channel: string; sentAtMs: number }, batch?: readonly ActorStoreMessage[] | {postStart: number},
  anchor?: ActorSession) {
  const { world, channel, messageId, text, sentAtMs } = post;
  if (!messageId?.trim() || !text?.trim()) return;
  const id = "msg_c_post_" + hash("sha256", JSON.stringify([world, channel, messageId]));
  const legacy = "msg_c_life_" + hash("sha256", JSON.stringify([channel, messageId]));
  return store.append(seed, { id, role: "companion", speaker: seed.personaId, world, channel, text,
    at: new Date(sentAtMs).toISOString() }, legacy, batch, anchor);
}

export type InboundRoute = {
  world: string;
  channel: string;
  request?: Parameters<typeof postWorldMessages>[0];
  incoming: readonly ActorStoreMessage[];
  store: Pick<ActorStore, "append">;
  seed: ActorStoreChat;
  confirmed: string[];
  inboundStage?(stage: "submitted" | "returned" | "handoff" | "refused" | "posted" | "uncertain" | "phone"): void;
};

/** One inbound claim covers actions and replies. Only confirmed posts enter the transcript. */
export class InboundClaim implements PostTarget {
  readonly label = "回复当前交谈对象：";
  readonly positions: number[] = [];
  readonly confirmed: string[];
  anchor?: ActorSession;
  readonly #route: InboundRoute;
  #outcome?: "action" | "posted" | "uncertain";
  #error?: unknown;

  constructor(route: InboundRoute) {
    this.#route = route;
    this.confirmed = route.confirmed;
  }

  action(run: World): World {
    return async (action, args, check) => {
      if (action === undefined || this.#outcome) return run(action, args, check);
      // The installed World checks its live binding before reaching this boundary.
      const receipt = await run(action, args, () => {
        check();
        if (this.#outcome) return;
        this.#route.inboundStage?.("handoff");
        this.#outcome = "action";
      });
      // Only an explicit rejection before provider.start may restore replay.
      if (this.#outcome === "action" && receipt && typeof receipt === "object" &&
        "stage" in receipt && receipt.stage === "rejected") {
        this.#route.inboundStage?.("refused");
        this.#outcome = undefined;
      }
      return receipt;
    };
  }

  #mark(stage: "handoff" | "posted" | "refused" | "uncertain") {
    try { this.#route.inboundStage?.(stage); }
    catch (error) { this.#error = error || new Error("Inbox marker failed"); }
  }

  async post(messages: string[], check: () => void) {
    const { world, channel, request, incoming, store, seed } = this.#route;
    if (!request) return { stage: "rejected", reason: "unavailable" };
    let handedOff: boolean | undefined;
    let continuation: { postStart: number } | undefined;
    const { pendingInbound, remainingMessages, ...receipt } = await postWorldMessages((path, init) => {
      check();
      if (this.#error) return Promise.resolve({ ok: false, blocked: true });
      // World sends first and checks for interruptions only after an ACK.
      if (!this.#outcome) this.#mark("handoff");
      if (this.#error) throw this.#error;
      handedOff = false;
      const response = request(path, init);
      handedOff = true;
      return response;
    }, { world, channel, messages }, post => {
      const sentAtMs = Date.now();
      const first = this.#outcome !== "posted";
      this.#outcome = "posted";
      if (first) this.#mark("posted");
      try {
        const saved = recordWorldPost(store, seed, { ...post, sentAtMs },
          continuation ?? (first ? incoming : []), this.anchor);
        if (!saved) return;
        continuation ??= { postStart: saved.start };
        this.positions.push(...saved.positions);
        if (!saved.fresh) return;
      } catch (error) { this.#error ??= error || new Error("Post archive failed"); }
      this.confirmed.push(post.text);
    });
    if (handedOff && !receipt.blocked && (!this.#outcome || this.#outcome === "action")) {
      this.#outcome = "uncertain";
      this.#mark("uncertain");
    } else if (handedOff !== undefined && !this.#outcome) this.#mark("refused");
    return receipt;
  }

  remaining(): readonly ActorStoreMessage[] {
    // A local write failure never turns a real ACK into a retryable tool call.
    this.#route.inboundStage?.("returned");
    if (this.#error) throw this.#error;
    return this.#outcome === "posted" ? [] : this.#route.incoming;
  }
}
