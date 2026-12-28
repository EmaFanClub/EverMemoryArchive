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

export type TeacherRow = { kind: "user" | "assistant" | "tool" | "status"; text: string; final?: true };
export type StudioTarget = { page: "create" | "voice" } | { page: "budget" | "persona"; id: string };
export type StudioLink = (href: string) => { label: string; open(): void } | undefined;

export type Pending = {
  tool_call: { tool_call_id: string; name: string; arguments: string };
  origin?: string[];
};

export type StudioView = {
  renderRoster(people: readonly Companion[], choose: (id: string) => void, openAll: () => void): void;
  renderThread(rows: readonly TeacherRow[], link?: StudioLink): void;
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
