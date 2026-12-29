import type { Socket } from "node:net";

export const greeting: string;
export function pipe(home: string): string;
export function bounded(data: Buffer): object;
export function roomKind(packet: object): "attention" | "move" | undefined;
export function line(socket: Socket, limit: number, timeout: number): Promise<Buffer>;
export function bookRequest(path: string, packet: object, limit: number, timeout: number): Promise<unknown>;
