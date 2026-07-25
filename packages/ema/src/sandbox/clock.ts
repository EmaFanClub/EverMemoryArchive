/** Domain time only. Infrastructure leases, admission, TTL, audit and timeouts must use wall/database time. */
export interface DomainClock {
  now(): number;
}
export class WallDomainClock implements DomainClock {
  now(): number {
    return Date.now();
  }
}
export class SandboxDomainClock implements DomainClock {
  constructor(private current: number) {
    if (!Number.isFinite(current))
      throw new Error("Sandbox clock requires a finite timestamp.");
  }
  now(): number {
    return this.current;
  }
  set(timestamp: number): number {
    if (!Number.isFinite(timestamp))
      throw new Error("Sandbox clock requires a finite timestamp.");
    if (timestamp < this.current)
      throw new Error("Sandbox domain clock cannot move backwards.");
    this.current = timestamp;
    return this.current;
  }
  advanceBy(milliseconds: number): number {
    if (!Number.isFinite(milliseconds) || milliseconds < 0)
      throw new Error("Sandbox clock advance must be finite and non-negative.");
    return this.set(this.current + milliseconds);
  }
}

export interface BoundedTickResult {
  from: number;
  to: number;
  projected: number;
  remaining: boolean;
}
/** Advances domain time and runs at most budget no-provider projections; caller supplies a no-model projector. */
export async function boundedSandboxTick(
  clock: SandboxDomainClock,
  target: number,
  projector: (
    domainNow: number,
    budget: number,
  ) => Promise<{ projected: number; remaining: boolean }>,
  budget = 20,
): Promise<BoundedTickResult> {
  if (!Number.isInteger(budget) || budget < 0 || budget > 100)
    throw new Error("Sandbox tick budget must be an integer from 0 to 100.");
  const from = clock.now();
  const to = clock.set(target);
  const result = await projector(to, budget);
  if (
    !Number.isInteger(result.projected) ||
    result.projected < 0 ||
    result.projected > budget
  )
    throw new Error("Sandbox projector exceeded tick budget.");
  return { from, to, ...result };
}
