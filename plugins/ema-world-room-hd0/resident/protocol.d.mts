import type { Socket } from "node:net";
import type { RoomPort } from "@prism-shadow/ema-world/scene";

export const encounterGreeting: string;
export const FRAME_BYTES: number;
export function roomFrame(value: unknown): string;
export function projectionFrame(value: unknown, monitor: boolean): string;
export function serveEncounter(socket: Socket, open: RoomPort["open"]): Promise<void>;
export function pipe(home: string): string;
export function line(socket: Socket, limit: number, timeout: number): Promise<Buffer>;
