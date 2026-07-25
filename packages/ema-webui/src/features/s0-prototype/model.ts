export type Scenario = "default" | "empty" | "stale" | "unknown" | "failed";
export type PrototypeView = "home" | "chat" | "world" | "room" | "moments" | "settings";
export type TruthKind = "fact" | "thought" | "proposal" | "unknown" | "stale" | "failed";
export type LoopStatus = "open" | "snoozed" | "corrected" | "forgotten" | "closed";
export type Frequency = "quiet" | "moderate";
export type ConsentChoice = "unselected" | "explicit_opt_in" | "explicit_opt_out";

export interface ProactiveCategory {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  consent: ConsentChoice;
  frequency: Frequency;
}

export interface PrototypeState {
  scenario: Scenario;
  view: PrototypeView;
  loopStatus: LoopStatus;
  loopNote?: string;
  categories: ProactiveCategory[];
  quietStart: string;
  quietEnd: string;
  snooze: "none" | "day" | "week" | "until_return";
  allPaused: boolean;
  onboardingComplete: boolean;
  chatMessages: Array<{ id: string; role: "actor" | "user"; text: string }>;
  draft: string;
}

export type PrototypeAction =
  | { type: "navigate"; view: PrototypeView }
  | { type: "loop"; status: LoopStatus; note?: string }
  | { type: "toggle-category"; id: string }
  | { type: "frequency"; id: string; frequency: Frequency }
  | { type: "quiet-hours"; start: string; end: string }
  | { type: "snooze"; value: PrototypeState["snooze"] }
  | { type: "pause-all" }
  | { type: "finish-onboarding" }
  | { type: "draft"; value: string }
  | { type: "send"; text?: string };

export const scenarioValues: Scenario[] = ["default", "empty", "stale", "unknown", "failed"];
export const viewValues: PrototypeView[] = ["home", "chat", "world", "room", "moments", "settings"];

export function parseScenario(value: string | null | undefined): Scenario {
  return scenarioValues.includes(value as Scenario) ? (value as Scenario) : "default";
}

export function parseView(value: string | null | undefined): PrototypeView {
  return viewValues.includes(value as PrototypeView) ? (value as PrototypeView) : "home";
}

const initialCategories: ProactiveCategory[] = [
  { id: "commitment", name: "承诺与计划变更", description: "只在双方确认过的事情有结果或变化时提醒", enabled: false, consent: "unselected", frequency: "quiet" },
  { id: "life", name: "角色生活分享", description: "分享有真实来源、值得说起的小事", enabled: false, consent: "unselected", frequency: "quiet" },
  { id: "thought", name: "角色想法分享", description: "基于经历或兴趣的一点想法", enabled: false, consent: "unselected", frequency: "quiet" },
  { id: "followup", name: "关心与回访", description: "仅跟进你允许记住的话题，最多追问一次", enabled: false, consent: "unselected", frequency: "quiet" },
  { id: "greeting", name: "轻松问候", description: "没有任务目的的低频问候", enabled: false, consent: "unselected", frequency: "quiet" },
];

export function createPrototypeState(scenario: Scenario, view: PrototypeView): PrototypeState {
  return {
    scenario,
    view,
    loopStatus: "open",
    categories: initialCategories.map((item) => ({ ...item })),
    quietStart: "22:00",
    quietEnd: "08:00",
    snooze: "none",
    allPaused: false,
    onboardingComplete: false,
    chatMessages: [
      { id: "actor-1", role: "actor", text: "下午整理书架时，我找到了上次提到的那本短篇集。窗边光线刚好，我读完了第一篇。" },
      { id: "actor-2", role: "actor", text: "你前几天说汇报让你有点累。现在更想让我听你说说，还是一起聊点轻松的？不想回答也没关系。" },
    ],
    draft: "",
  };
}

export function prototypeReducer(state: PrototypeState, action: PrototypeAction): PrototypeState {
  switch (action.type) {
    case "navigate":
      return { ...state, view: action.view };
    case "loop":
      return { ...state, loopStatus: action.status, loopNote: action.note };
    case "toggle-category":
      return { ...state, categories: state.categories.map((item) => item.id === action.id ? { ...item, enabled: !item.enabled, consent: item.enabled ? "explicit_opt_out" : "explicit_opt_in" } : item) };
    case "frequency":
      return { ...state, categories: state.categories.map((item) => item.id === action.id ? { ...item, frequency: action.frequency } : item) };
    case "quiet-hours":
      return { ...state, quietStart: action.start, quietEnd: action.end };
    case "snooze":
      return { ...state, snooze: action.value, allPaused: action.value !== "none" };
    case "pause-all":
      return { ...state, allPaused: true, categories: state.categories.map((item) => ({ ...item, enabled: false })) };
    case "finish-onboarding":
      return { ...state, onboardingComplete: true };
    case "draft":
      return { ...state, draft: action.value };
    case "send": { // Session-local only: never leaves this reducer.
      const text = (action.text ?? state.draft).trim();
      if (!text) return state;
      return { ...state, draft: "", chatMessages: [...state.chatMessages, { id: `local-${state.chatMessages.length}`, role: "user", text }] };
    }
  }
}

export function proactivePreview(state: PrototypeState): {
  consentCount: number;
  enabledCount: number;
  candidateCount: number;
  notificationCount: number;
} {
  const consentCount = state.categories.filter((item) => item.consent === "explicit_opt_in").length;
  const enabledCount = state.allPaused ? 0 : state.categories.filter((item) => item.enabled && item.consent === "explicit_opt_in").length;
  const candidateCount = state.scenario === "empty" || state.scenario === "failed" || enabledCount === 0 ? 0 : 1;

  return { consentCount, enabledCount, candidateCount, notificationCount: 0 };
}
