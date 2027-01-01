/** Browser-safe World mechanics: no host, database or runtime initialization. */
export * from "./world-actions.js";
export * from "./action-plan.js";
export * from "./world-media.js";
export * from "./worlds/object-lifecycle.js";
export * from "./cognition/conversation-sight.js";
export * from "./cognition/turn-perception.js";
export * from "./cognition/joint-session.js";
export * from "./cognition/lingering.js";
export * from "./cognition/vision.js";
export * from "./cognition/photo-memory.js";
export * from "./turn-delivery.js";

/** One interactive room connection; watching the public projection is independent. */
export type RoomPeer = {
  client: string;
  send(frame: object): boolean | void;
  close(reason?: string): void;
};
export type RoomSession = {
  onEvent(frame: object): void | Promise<void>;
  close(reason?: string): void;
};
export type RoomPort = {
  open(peer: RoomPeer): RoomSession;
  watch(listener: (frame: object | null) => void, monitor?: boolean): () => void;
};

export function canVisit(port: Partial<RoomPort> | undefined): port is RoomPort {
  return typeof port?.open === "function" && typeof port.watch === "function";
}

export type OpenScene = (
  home: string, saved: object | undefined, onFrame: (frame: object) => void, offline: () => void,
) => Promise<{
  frame: object;
  send(input: object): Promise<{ value?: unknown; frame?: object }>;
  close(): Promise<void>;
}>;
