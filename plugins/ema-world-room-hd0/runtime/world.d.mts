import type { EmaWorld } from "@prism-shadow/EverMemoryArchive/world-sdk";

export declare class HD0World implements EmaWorld {
  constructor(publish: (id: number, frame: object | null) => Promise<void>);
  start: EmaWorld["start"];
  interact: EmaWorld["interact"];
  request(id: number, command: object): Promise<{ value?: unknown; frame?: object }>;
  dispose(): void;
}
