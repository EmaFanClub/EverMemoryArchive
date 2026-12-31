export const CNY: number, CAP: number, HOLD: number;
export function day(t: number): string;
export function midnight(t: number): number;
type Usage = { cache_write: number; cache_read: number; output: number };
export function price(usage: Usage): number;
export class Energy {
  constructor(home: string, options?: {existing?: boolean});
  readonly ceiling: number;
  cap: number;
  hold(now: number): number | bigint | null;
  settle(id: number | bigint, usage: Usage): void;
  meter(now: number): {day:string; cap:number; left:number; spent:number; held:number; hunger:number;
    calls:number; uncached:number; cached:number; output:number; renew:number};
  close(): void;
}
