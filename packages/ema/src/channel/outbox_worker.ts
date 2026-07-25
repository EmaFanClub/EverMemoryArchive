import type { DeliveryAttemptResult, OutboxService } from "./outbox_service";
import type { OutboxEntity } from "../db";

export interface OutboxWorkerOptions {
  pollIntervalMs?: number;
  batchSize?: number;
  leaseMs?: number;
  retryDelayMs?: number;
}

/** Bounded, no-model lifecycle worker for durable outbound responsibilities. */
export class OutboxWorker {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running: Promise<number> | null = null;
  private stopping = false;
  private started = false;
  private readonly pollIntervalMs: number;
  private readonly batchSize: number;
  private readonly leaseMs: number;
  private readonly retryDelayMs: number;

  constructor(
    private readonly service: OutboxService,
    private readonly send: (
      entity: OutboxEntity,
      signal: AbortSignal,
    ) => Promise<DeliveryAttemptResult>,
    options: OutboxWorkerOptions = {},
  ) {
    this.pollIntervalMs = Math.max(10, options.pollIntervalMs ?? 1_000);
    this.batchSize = Math.min(Math.max(options.batchSize ?? 20, 1), 100);
    this.leaseMs = Math.max(30, options.leaseMs ?? 60_000);
    this.retryDelayMs = Math.max(0, options.retryDelayMs ?? 30_000);
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    this.stopping = false;
    // An expired send may already have reached the platform. Recovery therefore
    // terminalizes it as delivery_unknown; it is never blindly resent.
    await this.service.recover(this.batchSize);
    // Startup only performs bounded persistence repair. Actual bridge I/O runs
    // from the owned loop so Server readiness is not held by a slow platform.
    this.schedule(0);
  }

  kick(): void {
    if (!this.started || this.stopping || this.running) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    void this.tick().finally(() => this.schedule());
  }

  async tick(): Promise<number> {
    if (this.stopping) return 0;
    if (this.running) return await this.running;
    const task = this.drainBounded().finally(() => {
      if (this.running === task) this.running = null;
    });
    this.running = task;
    return await task;
  }

  async stop(): Promise<void> {
    this.stopping = true;
    this.started = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    await this.running;
  }

  private async drainBounded(): Promise<number> {
    // Recovery runs during normal polling as well as startup. It consumes the
    // same per-tick budget as sends, keeping the loop bounded while ensuring an
    // attempt that expires after startup reaches delivery_unknown.
    let processed = await this.service.recover(this.batchSize);
    for (; processed < this.batchSize && !this.stopping; processed += 1) {
      const row = await this.service.processOne(this.send, {
        leaseMs: this.leaseMs,
        retryDelayMs: this.retryDelayMs,
      });
      if (!row) break;
    }
    return processed;
  }

  private schedule(delayMs = this.pollIntervalMs): void {
    if (!this.started || this.stopping || this.timer || this.running) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.tick().finally(() => this.schedule());
    }, delayMs);
  }
}
