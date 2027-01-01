// What the editor can request and what a completed write can report. No host dependencies.
export const studioEditActions = [
  "create", "import", "voice", "persona", "origin", "memory", "world", "budget",
  "workspace", "model", "activity", "tone", "reset",
] as const;
export type StudioEditAction = typeof studioEditActions[number];
export type StudioResult = { state: "saved" | "cancelled"; text: string; name?: string; oldName?: string; before?: string; after?: string };
type Card = { turn: string; target: string; id: string; editAction: StudioEditAction };
export type StudioPin = Card & { sessionId: string; name?: string };
export type StudioReceipt = Card & { name: string; seq?: number; result?: StudioResult };
