import type { Socket } from "node:net";
import type { RoomPort } from "../../ema/runtime/actor/managed.mjs";

export const encounterGreeting: string;
export const FRAME_BYTES: number;
export function roomFrame(value: unknown): string;
export function projectionFrame(value: unknown, monitor: boolean): string;
export { roomEvent } from "../../ema/runtime/actor/room-event.js";
export function serveEncounter(socket: Socket, open: RoomPort["open"]): Promise<void>;
export function pipe(home: string): string;
export function line(socket: Socket, limit: number, timeout: number): Promise<Buffer>;
