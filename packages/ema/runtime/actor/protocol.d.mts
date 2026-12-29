import type { Socket } from "node:net";

export const greeting: string;
export const attentionGreeting: string;
export const ROOM_BYTES: number;
export const ROOM_REPLY_BYTES: number;
export const ROOM_PENDING: number;
export function serveAttention(socket: Socket, dispatch: (packet: object) => unknown): Promise<void>;
export function pipe(home: string): string;
export function bounded(data: Buffer): object;
export function roomKind(packet: object): "attention" | "move" | undefined;
export function line(socket: Socket, limit: number, timeout: number): Promise<Buffer>;
