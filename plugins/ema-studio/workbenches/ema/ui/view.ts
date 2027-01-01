import type { StudioEditAction, StudioResult } from "@prism-shadow/ema-transcript/studio.js";

export type Companion = { id: string; name: string; label: string; current: boolean; avatar?: string };
export type RosterEntry = Companion & { source?: { machineId: string; label: string } };

export type StudioAction = StudioEditAction | "example"
  | "spending" | "archive" | "trajectory" | "routine" | "worldStatus" | "training" | "showOs";

export type StudioActions = {
  context(): { people: readonly Companion[]; current?: string; showOs: boolean; example: boolean };
  open(action: StudioAction, id?: string): void;
};

export type TeacherRow = {
  kind: "user" | "assistant" | "tool" | "status";
  text: string;
  final?: true;
  turn?: string;
  tool?: "等待执行" | "执行中" | "已完成" | "已中断" | "失败" | "结果未确认";
};
export type StudioTarget = { page: "create" } | { page: "budget" | "persona"; id: string };
export type StudioFields = Readonly<Record<string, string | number | boolean>>;
export type StudioEdit = { action: string; persona?: string; fields: StudioFields };
export type StudioSettled = (result?: StudioResult, error?: string) => void;
export type StudioProposal = {
  key: string;
  label: string;
  result?: StudioResult;
  disabled?: boolean;
  auto?: boolean;
  attach?(slot: HTMLElement, settled: StudioSettled): (() => void) | undefined;
};
export type StudioLink = (href: string) => { label: string; open(): void } | undefined;
export type StudioPropose = (turn: string, edit: StudioEdit) => StudioProposal | undefined;

export type Pending = {
  tool_call: { tool_call_id: string; name: string; arguments: string };
  origin?: string[];
};

export type StudioView = {
  renderRoster(people: readonly RosterEntry[], choose: (person: RosterEntry) => void, openAll: () => void,
    status?: { text: string; retry?(): void; machines?(): void }): void;
  renderReceipt(result?: StudioResult, previous?: boolean): void;
  renderThread(rows: readonly TeacherRow[], link?: StudioLink, propose?: StudioPropose, waiting?: boolean): void;
  renderCompanionThread(
    rows: readonly CompanionRow[], actor: Pick<Companion, "id" | "name" | "avatar">, toggleOs: (id: string) => void, waiting?: boolean,
  ): void;
  renderApprovals(
    approvals: readonly Pending[],
    decide: (id: string, decision: "allow" | "deny") => Promise<void>,
  ): void;
};

export type CompanionRow = { kind: "incoming"; author: string; source: string; text: string } | {
  kind: "user" | "companion";
  id: string;
  text: string;
  destination?: string;
  receipt?: string;
  hasOs?: boolean;
  os?: string;
  voice?: boolean;
};
