import type { Disposable } from "@prism-shadow/ema-world/interfaces.js";
import { channelWorld, type SimpleEmaInputBatcher } from "./input-batcher.js";

type Pending = ReturnType<SimpleEmaInputBatcher["peekPending"]>;
type Peek = (channelId: string, world?: string) => Pending;

export interface ChannelDeferEntry {
  readonly world: string;
  readonly channelId: string;
  readonly seconds: number;
  readonly reason?: string;
  readonly personaId?: string;
  readonly scheduledAt: number;
  readonly firesAt: number;
}

export interface ChannelDeferScheduleResult {
  readonly ok: true;
  readonly scheduled: boolean;
  readonly cancelledByInbound?: boolean;
  readonly world: string;
  readonly channelId: string;
  readonly seconds: number;
  readonly firesAt?: number;
  readonly reason?: string;
  readonly pendingInbound?: Pending;
}

/**
 * Non-blocking, interruptible per-channel patience timer driven by the Agent's own prompt judgment.
 *
 * Unlike brittle code heuristics or blocking `sleep`, when the Agent believes the user is still
 * typing (e.g. just sent a bare screenshot or opening emoji), it calls `ema world defer --seconds N`
 * and ends the foreground turn immediately:
 *  - If any real inbound message arrives on that channel within N seconds -> timer is cancelled
 *    silently and the new message wakes the Agent normally with prior context intact.
 *  - If the channel remains quiet for N seconds -> `onExpire` fires once so the Agent can respond
 *    naturally or stay silent.
 */
export class EmaChannelDeferManager implements Disposable {
  private readonly timers = new Map<
    string,
    { timer: ReturnType<typeof setTimeout>; entry: ChannelDeferEntry }
  >();
  private readonly minSeconds: number;
  private readonly maxSeconds: number;
  private readonly peekPendingFn?: Peek;
  private readonly onExpire: (entry: ChannelDeferEntry) => void | Promise<void>;

  constructor(options: {
    onExpire: (entry: ChannelDeferEntry) => void | Promise<void>;
    peekPending?: Peek;
    minSeconds?: number;
    maxSeconds?: number;
  }) {
    this.onExpire = options.onExpire;
    this.peekPendingFn = options.peekPending;
    this.minSeconds = options.minSeconds ?? 1;
    this.maxSeconds = options.maxSeconds ?? 120;
  }

  private keyFor(channelId: string, world?: string): string {
    const ch = channelId.trim();
    return JSON.stringify([channelWorld(ch, world), ch]);
  }

  schedule(params: {
    channelId: string;
    world?: string;
    seconds?: number;
    reason?: string;
    personaId?: string;
  }): ChannelDeferScheduleResult {
    const channelId = params.channelId.trim();
    if (!channelId) {
      throw new Error("channelId is required for defer.");
    }
    const world = channelWorld(channelId, params.world);
    const rawSeconds = Number.isFinite(params.seconds) ? Number(params.seconds) : 6;
    const seconds = Math.max(this.minSeconds, Math.min(this.maxSeconds, rawSeconds));
    const reason = params.reason?.trim() || undefined;

    // Cancel any previous defer on this exact (world, channelId) tuple first.
    this.cancel(channelId, world);

    // Factual check: if unread inbound messages are already queued on this exact (world, channel), do not arm a stale timer.
    const pending = this.peekPendingFn?.(channelId, world) ?? [];
    if (pending.length > 0) {
      return {
        ok: true,
        scheduled: false,
        cancelledByInbound: true,
        world,
        channelId,
        seconds,
        reason,
        pendingInbound: pending,
      };
    }

    const scheduledAt = Date.now();
    const firesAt = scheduledAt + Math.round(seconds * 1000);
    const entry: ChannelDeferEntry = {
      world,
      channelId,
      seconds,
      reason,
      personaId: params.personaId?.trim() || undefined,
      scheduledAt,
      firesAt,
    };

    const key = this.keyFor(channelId, world);
    const timer = setTimeout(async () => {
      this.timers.delete(key);
      // Final check: if a real message arrived right before firing on this exact (world, channel), stay quiet.
      const latestPending = this.peekPendingFn?.(channelId, world) ?? [];
      if (latestPending.length > 0) return;
      try { await this.onExpire(entry); }
      catch (err) { console.error("[EmaChannelDeferManager] Error in onExpire callback:", err); }
    }, Math.round(seconds * 1000));

    this.timers.set(key, { timer, entry });
    return {
      ok: true,
      scheduled: true,
      world,
      channelId,
      seconds,
      firesAt,
      reason,
    };
  }

  cancel(channelId: string, world?: string): boolean {
    const key = this.keyFor(channelId, world);
    const existing = this.timers.get(key);
    if (!existing) return false;
    clearTimeout(existing.timer);
    return this.timers.delete(key);
  }

  list(): ChannelDeferEntry[] {
    return [...this.timers.values()].map((item) => item.entry);
  }

  dispose(): void {
    for (const { timer } of this.timers.values()) {
      clearTimeout(timer);
    }
    this.timers.clear();
  }
}
