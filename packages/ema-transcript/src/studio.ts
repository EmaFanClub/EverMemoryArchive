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

// Teacher proposes a target; only global edits can omit one.
export function acceptsStudioProposal(action: unknown, persona?: string): action is StudioEditAction {
  const key = studioEditActions.find(id => id === action);
  if (!key) return false;
  return key === "create" || key === "import" || key === "voice"
    ? persona === undefined : !!persona && persona === persona.trim();
}

// A successful creation may assign an id to a card that had none.
export function matchesStudioReceipt(pin: StudioPin, row: StudioReceipt | undefined) {
  return row?.turn === pin.turn && row.target === pin.target && row.editAction === pin.editAction &&
    (row.id === pin.id || (!pin.id && row.result?.state === "saved"));
}

export function studioResult({ result, name }: StudioReceipt): StudioResult | undefined {
  return result && { ...result, name };
}
