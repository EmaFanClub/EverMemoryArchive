export type Companion = { id: string; name: string; label: string; current: boolean; avatar?: string };

export type StudioAction =
  | "create" | "import" | "voice" | "example"
  | "persona" | "origin" | "memory" | "world" | "budget" | "workspace" | "model" | "reset"
  | "voiceDraft" | "activityDraft"
  | "spending" | "archive" | "trajectory" | "routine" | "worldStatus" | "training" | "showOs";

export type StudioActions = {
  context(): { people: readonly Companion[]; current?: string; showOs: boolean; example: boolean; draft: boolean };
  open(action: StudioAction, id?: string): void;
};

export type TeacherRow = { kind: "user" | "assistant" | "tool" | "status"; text: string; final?: true; turn?: string };
export type StudioTarget = { page: "create" | "voice" } | { page: "budget" | "persona"; id: string };
export type OwnerResult = ({ state: "saved"; before: string; after: string } | { state: "cancelled" }) & { localOnly?: true };
export type OwnerProposal = {
  kind: "owner"; key: string; id: string; name: string; avatar?: string; value: string;
  result?: OwnerResult;
  load(): Promise<string>;
  confirm(before: string, value: string): Promise<OwnerResult>;
  cancel(): OwnerResult;
};
export type StudioLink = (href: string) => { label: string; open(): void } | undefined;
export type StudioPropose = (turn: string, id: string, value: string) => OwnerProposal | undefined;

export type Pending = {
  tool_call: { tool_call_id: string; name: string; arguments: string };
  origin?: string[];
};

export type StudioView = {
  renderRoster(people: readonly Companion[], choose: (id: string) => void, openAll: () => void): void;
  renderReceipt(text?: string): void;
  renderThread(rows: readonly TeacherRow[], link?: StudioLink, propose?: StudioPropose): void;
  renderCompanionThread(
    rows: readonly CompanionRow[], actor: Pick<Companion, "id" | "name" | "avatar">, toggleOs: (id: string) => void,
  ): void;
  renderApprovals(
    approvals: readonly Pending[],
    decide: (id: string, decision: "allow" | "deny") => Promise<void>,
  ): void;
};

export type CompanionRow = {
  kind: "user" | "companion";
  id: string;
  text: string;
  receipt?: string;
  hasOs?: boolean;
  os?: string;
  voice?: boolean;
};
