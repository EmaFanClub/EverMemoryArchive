import type { Socket } from "node:net";
import type { ActorPort, RoomSession } from "./managed.mjs";

export const encounterGreeting: string;
export const FRAME_BYTES: number;
export function roomFrame(value: unknown): string;
export function projectionFrame(value: unknown, monitor: boolean): string;
export function roomEvent(session: RoomSession, frame: object, fail: () => void): void;
export function serveEncounter(socket: Socket, open: ActorPort["open"]): Promise<void>;
export function pipe(home: string): string;
export function line(socket: Socket, limit: number, timeout: number): Promise<Buffer>;
