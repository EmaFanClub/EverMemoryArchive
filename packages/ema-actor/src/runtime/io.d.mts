export function record(x: unknown): x is Record<string, unknown>;
export function exact(x: unknown, keys: readonly string[]): x is Record<string, unknown>;
export function digest(x: string | Uint8Array): string;
export function key(x: unknown): x is string;
export function reject(reason: string): { ok: false; reason: string };
export function owned(path: string, directory?: boolean, maxBytes?: number | null): boolean;
export function read(path: string, fallback?: unknown): unknown;
export function save(path: string, data: unknown): void;
