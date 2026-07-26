export type ActivityOutcome =
  | "completed"
  | "partial"
  | "rescheduled"
  | "not_achieved";
export type DegradedScenario =
  | "none"
  | "no_activity"
  | "unknown"
  | "timeout"
  | "budget";
export type SupportMode =
  | "listen"
  | "comfort"
  | "encourage"
  | "celebrate"
  | "lightness";
export type LoopState =
  | "none"
  | "open"
  | "answered"
  | "skipped"
  | "corrected"
  | "expired"
  | "ended";
export type TruthKind = "fact" | "feeling" | "belief" | "unknown";

export interface SandboxMessage {
  id: string;
  role: "actor" | "user" | "system";
  text: string;
  truth?: TruthKind;
  questionCount: 0 | 1;
  reference?: { day: number; sourceId: string; label: string };
}

export interface SandboxState {
  allowlisted: boolean;
  outcome: ActivityOutcome;
  scenario: DegradedScenario;
  day: number;
  messages: SandboxMessage[];
  loop: {
    state: LoopState;
    topic: "presentation" | "other" | null;
    sourceId?: string;
    originalText?: string;
    correctionSourceId?: string;
    correctionText?: string;
    expiresOnDay?: number;
  };
  supportMode: SupportMode;
  draft: string;
  providerAttempts: 0;
  selectedCandidateCount: 0 | 1;
  reviewedActivityCount: 4;
}

export type SandboxAction =
  | { type: "set-allowlisted"; value: boolean }
  | { type: "set-outcome"; outcome: ActivityOutcome }
  | { type: "set-scenario"; scenario: DegradedScenario }
  | { type: "set-support"; mode: SupportMode }
  | { type: "set-draft"; value: string }
  | { type: "answer"; text?: string }
  | { type: "skip" }
  | { type: "correct"; text: string }
  | { type: "change-topic" }
  | { type: "end" }
  | { type: "advance-day" };

export const OUTCOME_COPY: Record<
  ActivityOutcome,
  {
    label: string;
    fact: string;
    thought: string;
    thoughtKind: "feeling" | "belief";
  }
> = {
  completed: {
    label: "已完成",
    fact: "今天下午，我把窗边那篇短篇读完了。",
    thought: "读到结尾时，我觉得那种克制很动人。",
    thoughtKind: "feeling",
  },
  partial: {
    label: "部分完成",
    fact: "今天下午，那篇短篇我读到了一半，有了一些进展，但还没有读完。",
    thought: "我觉得慢一点读，也许更能留住前面的细节。",
    thoughtKind: "belief",
  },
  rescheduled: {
    label: "已改期",
    fact: "今天原本想读那篇短篇，不过已经改到明天下午；今天没有完成。",
    thought: "我想等安静一点的时候再读。",
    thoughtKind: "belief",
  },
  not_achieved: {
    label: "未达成",
    fact: "今天没能读完那篇短篇，这次没有达成原本的计划。",
    thought: "有点遗憾，不过我不想把一次没做到说成失败的全部。",
    thoughtKind: "feeling",
  },
};

const SUPPORT_COPY: Record<SupportMode, string> = {
  listen: "我在听。你可以照自己的顺序说，不需要现在得出结论。",
  comfort: "听起来这让你有些难受。先不用急着解决，我可以陪你停一会儿。",
  encourage: "你已经把重要的一步说清楚了。愿你按自己的节奏继续，我不会催你。",
  celebrate: "这确实值得高兴一下。能走到这里，是你做成的事。",
  lightness:
    "那我们先把沉重的话题放在门边，聊点轻松的。今天的云很像一团没睡醒的棉花。",
};

function disclosure(outcome: ActivityOutcome): SandboxMessage[] {
  const copy = OUTCOME_COPY[outcome];
  return [
    {
      id: `activity-${outcome}`,
      role: "actor",
      text: copy.fact,
      truth: "fact",
      questionCount: 0,
      reference: {
        day: 1,
        sourceId: `event-${outcome}`,
        label: "committed event",
      },
    },
    {
      id: `thought-${outcome}`,
      role: "actor",
      text: copy.thought,
      truth: copy.thoughtKind,
      questionCount: 0,
      reference: {
        day: 1,
        sourceId: `knowledge-${outcome}`,
        label: "SubjectiveExperience",
      },
    },
    {
      id: "question-presentation",
      role: "actor",
      text: "如果你愿意说，周五那场演示准备得怎么样了？",
      questionCount: 1,
    },
  ];
}

export function createSandboxState(allowlisted = false): SandboxState {
  return {
    allowlisted,
    outcome: "completed",
    scenario: "none",
    day: 1,
    messages: allowlisted ? disclosure("completed") : [],
    loop: { state: "none", topic: null },
    supportMode: "listen",
    draft: "",
    providerAttempts: 0,
    selectedCandidateCount: allowlisted ? 1 : 0,
    reviewedActivityCount: 4,
  };
}

function withDisclosure(state: SandboxState): SandboxState {
  const eligible = state.allowlisted && state.scenario === "none";
  return {
    ...state,
    messages: eligible ? disclosure(state.outcome) : [],
    loop: { state: "none", topic: null },
    selectedCandidateCount: eligible ? 1 : 0,
    providerAttempts: 0,
  };
}

function nextId(state: SandboxState, prefix: string): string {
  return `${prefix}-d${state.day}-${state.messages.length + 1}`;
}

export function sandboxReducer(
  state: SandboxState,
  action: SandboxAction,
): SandboxState {
  switch (action.type) {
    case "set-allowlisted":
      return withDisclosure({ ...state, allowlisted: action.value });
    case "set-outcome":
      return withDisclosure({ ...state, outcome: action.outcome });
    case "set-scenario":
      return withDisclosure({ ...state, scenario: action.scenario });
    case "set-support":
      return { ...state, supportMode: action.mode };
    case "set-draft":
      return { ...state, draft: action.value };
    case "answer": {
      const text = action.text?.trim() || state.draft.trim();
      if (!text) return state;
      const sourceId = nextId(state, "user");
      return {
        ...state,
        draft: "",
        messages: [
          ...state.messages,
          { id: sourceId, role: "user", text, questionCount: 0 },
          {
            id: nextId(state, "support"),
            role: "actor",
            text: SUPPORT_COPY[state.supportMode],
            questionCount: 0,
          },
        ],
        loop: {
          state: "open",
          topic: "presentation",
          sourceId,
          originalText: text,
          expiresOnDay: state.day + 4,
        },
      };
    }
    case "skip":
      return {
        ...state,
        messages: [
          ...state.messages,
          {
            id: nextId(state, "skip-user"),
            role: "user",
            text: "这个问题先跳过。",
            questionCount: 0,
          },
          {
            id: nextId(state, "skip-actor"),
            role: "actor",
            text: "好，我们不继续问这件事。你不需要解释。",
            questionCount: 0,
          },
        ],
        loop: {
          state: "skipped",
          topic: "presentation",
          sourceId: "question-presentation",
        },
      };
    case "correct": {
      const text = action.text.trim();
      if (!text) return state;
      const correctionSourceId = nextId(state, "correction");
      return {
        ...state,
        messages: [
          ...state.messages,
          {
            id: correctionSourceId,
            role: "user",
            text: `纠正：${text}`,
            questionCount: 0,
          },
          {
            id: nextId(state, "correction-actor"),
            role: "actor",
            text: "收到。之后只按这条纠正回指，不再沿用旧说法。",
            questionCount: 0,
          },
        ],
        loop: {
          ...state.loop,
          state: "corrected",
          topic: "presentation",
          correctionSourceId,
          correctionText: text,
        },
      };
    }
    case "change-topic":
      return {
        ...state,
        messages: [
          ...state.messages,
          {
            id: nextId(state, "topic-user"),
            role: "user",
            text: "我们换个话题吧。",
            questionCount: 0,
          },
          {
            id: nextId(state, "topic-actor"),
            role: "actor",
            text: "当然。那件事先留在这里，不换种说法追问。",
            questionCount: 0,
          },
        ],
        loop: { ...state.loop, state: "skipped", topic: "other" },
      };
    case "end":
      return {
        ...state,
        messages: [
          ...state.messages,
          {
            id: nextId(state, "end"),
            role: "actor",
            text: "好，这个话题到这里。",
            questionCount: 0,
          },
        ],
        loop: { ...state.loop, state: "ended" },
      };
    case "advance-day": {
      const day = state.day + 1;
      const expired =
        state.loop.expiresOnDay !== undefined && day >= state.loop.expiresOnDay;
      const canReference =
        !expired && !["none", "skipped", "ended"].includes(state.loop.state);
      const correction =
        state.loop.correctionText && state.loop.correctionSourceId;
      const followUp: SandboxMessage = canReference
        ? {
            id: `reference-d${day}`,
            role: "actor",
            questionCount: 0,
            text: correction
              ? `前几天你纠正说“${state.loop.correctionText}”。我记得以这条为准；今天不一定要继续聊。`
              : `前几天你说“${state.loop.originalText}”。我记得这件事；今天不一定要继续聊。`,
            truth: "fact",
            reference: {
              day: correction ? state.day : 1,
              sourceId: correction
                ? state.loop.correctionSourceId!
                : state.loop.sourceId!,
              label: correction ? "correction provenance" : "user open loop",
            },
          }
        : {
            id: `no-reference-d${day}`,
            role: "system",
            text: expired
              ? "开放环已过期：不再回指或提问。"
              : "该话题已跳过或结束：不生成回指。",
            questionCount: 0,
          };
      return {
        ...state,
        day,
        messages: [...state.messages, followUp],
        loop: { ...state.loop, state: expired ? "expired" : state.loop.state },
        providerAttempts: 0,
      };
    }
  }
}

export function visibleQuestionCount(state: SandboxState): number {
  return state.messages.at(-1)?.questionCount ?? 0;
}

export const SCENARIO_COPY: Record<
  Exclude<DegradedScenario, "none">,
  { title: string; body: string }
> = {
  no_activity: {
    title: "今天没有可分享的活动",
    body: "四项 fixture 经过审阅，但没有活动入选；不会为每项活动自动生成 diary/share。",
  },
  unknown: {
    title: "活动结果未知",
    body: "没有足够的已提交事实。未知不会被改写成已完成，也不会生成分享。",
  },
  timeout: {
    title: "确定性生成超时",
    body: "这次分享安全降级为空；不重试、不外发，你仍可直接开始聊天。",
  },
  budget: {
    title: "任务生命周期预算已耗尽",
    body: "候选已抑制。不会通过新任务补充预算；provider attempt 保持 0。",
  },
};
