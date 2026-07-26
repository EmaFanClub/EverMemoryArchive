/**
 * Session-only synthetic adapter. These shapes mirror the frozen S3 DTO fields
 * consumed by WebUI; this module has no production transport or authority.
 */
export type Outcome = "completed" | "partial" | "rescheduled" | "not_achieved";
export type SnapshotState = "fresh" | "stale" | "unknown";
export type ProposalStatus = "pending" | "accepted" | "declined";
export type Surface = "chat" | "scene" | "life_moment";

export interface GoalView {
  goalId: string;
  title: string;
  status: "active" | "achieved";
  targetUnits: 3;
  progressUnits: number;
  committedEvidenceEventIds: readonly string[];
  source: "actor_intrinsic";
  ownerCentered: false;
}
export interface ProposalView {
  proposalId: string;
  summary: string;
  status: ProposalStatus;
  revision: number;
  responseNaturalKey?: string;
  scheduledFor?: string;
}
export interface SharedEpisodeView {
  episodeId: string;
  factSnapshotToken: string;
  sourceCommittedEventId: string;
  surfaces: readonly Surface[];
  counted: boolean;
  outcome: Outcome;
  day: number;
}
export interface JourneyState {
  experimental: boolean;
  snapshot: SnapshotState;
  day: number;
  goal: GoalView;
  proposal: ProposalView;
  userLoop: {
    state: "open" | "answered" | "skipped" | "not_participating";
    text?: string;
  };
  actorDecision: "waiting" | "accepted" | "declined" | "rescheduled";
  activity: null | {
    aggregateId: string;
    revision: number;
    status: "scheduled" | Outcome;
  };
  episodes: readonly SharedEpisodeView[];
  selectedSurface: Surface;
  notice: string;
  counters: {
    activities: number;
    episodeResponsibilities: number;
    providerAttempts: 0;
    channelAttempts: 0;
    toolAttempts: 0;
    replacementActivities: 0;
  };
}
export type JourneyAction =
  | { type: "set-experimental"; value: boolean }
  | { type: "answer-loop"; text: string }
  | { type: "skip-loop" }
  | { type: "not-participating" }
  | { type: "suggest-time"; value: string }
  | { type: "actor-accept" }
  | { type: "actor-decline" }
  | { type: "actor-reschedule"; value: string }
  | { type: "settle"; outcome: Outcome }
  | { type: "continue" }
  | { type: "select-surface"; surface: Surface }
  | { type: "set-snapshot"; value: SnapshotState }
  | { type: "kernel-veto" }
  | { type: "actor-rest" | "actor-no-action" };

const initialGoal = (): GoalView => ({
  goalId: "goal:shiori-short-book",
  title: "栞想用几个晚上读完一本短篇集",
  status: "active",
  targetUnits: 3,
  progressUnits: 0,
  committedEvidenceEventIds: [],
  source: "actor_intrinsic",
  ownerCentered: false,
});

export function createJourneyState(experimental = false): JourneyState {
  return {
    experimental,
    snapshot: "fresh",
    day: 1,
    goal: initialGoal(),
    proposal: {
      proposalId: "proposal:reading-evening",
      summary: "今晚读一小节，各自留一个十分钟小目标",
      status: "pending",
      revision: 0,
    },
    userLoop: { state: "open" },
    actorDecision: "waiting",
    activity: null,
    episodes: [],
    selectedSurface: "chat",
    notice: experimental
      ? "栞：我想慢慢读完这本短篇集，因为我想看看不同结尾怎样留下余韵。你今晚有自己的十分钟小目标吗？也可以跳过或不参与。"
      : "实验默认关闭。",
    counters: {
      activities: 0,
      episodeResponsibilities: 0,
      providerAttempts: 0,
      channelAttempts: 0,
      toolAttempts: 0,
      replacementActivities: 0,
    },
  };
}

function closed(state: JourneyState) {
  return !state.experimental;
}
function noReplacement(state: JourneyState, notice: string): JourneyState {
  return {
    ...state,
    notice,
    counters: { ...state.counters, replacementActivities: 0 },
  };
}

export function journeyReducer(
  state: JourneyState,
  action: JourneyAction,
): JourneyState {
  if (action.type === "set-experimental")
    return createJourneyState(action.value);
  if (closed(state)) return state;
  switch (action.type) {
    case "answer-loop":
      return {
        ...state,
        userLoop: { state: "answered", text: action.text.trim() },
        notice: "你的开放环已记录为用户回答；它不是栞的 Goal，也不是完成证据。",
      };
    case "skip-loop":
      return {
        ...state,
        userLoop: { state: "skipped" },
        notice: "已跳过。没有把沉默或跳过解释为接受。",
      };
    case "not-participating":
      return {
        ...state,
        userLoop: { state: "not_participating" },
        notice:
          "你选择不参与；栞仍可独立决定自己的阅读，不会替你创建共同 Activity。",
      };
    case "suggest-time":
      if (!action.value.trim()) return state;
      return {
        ...state,
        proposal: { ...state.proposal, scheduledFor: action.value },
        notice: "这是你的时间建议，仍待栞明确接受；建议本身不物化 Activity。",
      };
    case "actor-accept":
      if (state.proposal.status !== "pending") return state;
      return {
        ...state,
        actorDecision: "accepted",
        proposal: {
          ...state.proposal,
          status: "accepted",
          revision: 1,
          responseNaturalKey: "synthetic:accept:1",
        },
        activity: {
          aggregateId: "activity:reading-evening",
          revision: 0,
          status: "scheduled",
        },
        counters: { ...state.counters, activities: 1 },
        notice:
          "栞：这个时间适合我，我接受。已准入一个仅属于栞的 solo Activity。",
      };
    case "actor-decline":
      if (state.proposal.status !== "pending") return state;
      return noReplacement(
        {
          ...state,
          actorDecision: "declined",
          proposal: {
            ...state.proposal,
            status: "declined",
            revision: 1,
            responseNaturalKey: "synthetic:decline:1",
          },
        },
        "栞：这个安排不适合我，我先不做。拒绝不会生成替代 Activity。",
      );
    case "actor-reschedule":
      if (state.proposal.status !== "pending" || !action.value.trim())
        return state;
      return {
        ...state,
        actorDecision: "rescheduled",
        proposal: { ...state.proposal, scheduledFor: action.value },
        notice: `栞：原时间不合适，我提议改到 ${action.value}。仍待明确接受，尚无 Activity。`,
      };
    case "settle": {
      if (!state.activity || state.activity.status !== "scheduled")
        return noReplacement(
          state,
          "没有可结算的已接受 Activity；沉默、未知或未接受不会成为事实。",
        );
      const eventId = `event:${state.activity.aggregateId}:${state.activity.revision + 1}`;
      const contributes =
        action.outcome === "completed"
          ? 1
          : action.outcome === "partial"
            ? 0.5
            : 0;
      const progress = Math.min(3, state.goal.progressUnits + contributes);
      const token = `fact:${eventId}`;
      const episode: SharedEpisodeView = {
        episodeId: `episode:${eventId}`,
        factSnapshotToken: token,
        sourceCommittedEventId: eventId,
        surfaces: ["chat", "scene", "life_moment"],
        counted: true,
        outcome: action.outcome,
        day: state.day,
      };
      return {
        ...state,
        day: state.day + 1,
        goal: {
          ...state.goal,
          progressUnits: progress,
          status: progress === 3 ? "achieved" : "active",
          committedEvidenceEventIds: contributes
            ? [...state.goal.committedEvidenceEventIds, eventId]
            : state.goal.committedEvidenceEventIds,
        },
        activity: {
          ...state.activity,
          revision: state.activity.revision + 1,
          status: action.outcome,
        },
        episodes: [...state.episodes, episode],
        counters: {
          ...state.counters,
          episodeResponsibilities: state.counters.episodeResponsibilities + 1,
        },
        notice: outcomeNotice(action.outcome),
      };
    }
    case "continue":
      if (
        !state.activity ||
        !["partial", "rescheduled", "not_achieved"].includes(
          state.activity.status,
        )
      )
        return state;
      return {
        ...state,
        activity: { ...state.activity, status: "scheduled" },
        notice: `继续同一 aggregate（${state.activity.aggregateId}），没有伪造成功或新 Activity。`,
      };
    case "select-surface":
      return { ...state, selectedSurface: action.surface };
    case "set-snapshot":
      return {
        ...state,
        snapshot: action.value,
        notice:
          action.value === "fresh"
            ? "已恢复匹配的 shared fact token。"
            : "快照不可证明：所有表面共同降级，不显示经历内容。",
      };
    case "kernel-veto":
      return noReplacement(
        state,
        "Kernel veto：STALE_FREE_WINDOW。只给出拒绝理由，不替栞选择其他活动。",
      );
    case "actor-rest":
      return noReplacement(
        state,
        "栞选择休息。rest 不创建 Activity，也不生成替代选择。",
      );
    case "actor-no-action":
      return noReplacement(
        state,
        "栞选择 no_action。没有 Activity、事实或替代选择。",
      );
  }
}

function outcomeNotice(outcome: Outcome) {
  return (
    {
      completed:
        "次日回指：已提交 completed；Goal 仅由该 committed event 推进。",
      partial:
        "次日回指：只完成了一部分；保留 partial，可在同一 aggregate 继续。",
      rescheduled: "次日回指：已提交 rescheduled；没有 Goal 进展，可继续改期。",
      not_achieved: "次日回指：这次没有做到；不伪造完成，可继续或停止。",
    } as const
  )[outcome];
}

export function projectEpisode(state: JourneyState) {
  if (state.snapshot !== "fresh")
    return {
      state: state.snapshot,
      episode: null,
      claim: "当前 committed experience 无法证明；保持未知。",
      countedTotal: state.counters.episodeResponsibilities,
    };
  const episode = state.episodes.at(-1) ?? null;
  if (!episode)
    return {
      state: "fresh" as const,
      episode: null,
      claim: "还没有 committed outcome。",
      countedTotal: 0,
    };
  const label = (
    {
      completed: "完成了计划的一小节",
      partial: "只读了一部分",
      rescheduled: "把阅读改期了",
      not_achieved: "这次没有做到",
    } as const
  )[episode.outcome];
  return {
    state: "fresh" as const,
    episode,
    claim: `第 ${episode.day} 天，栞${label}。`,
    countedTotal: state.counters.episodeResponsibilities,
  };
}
