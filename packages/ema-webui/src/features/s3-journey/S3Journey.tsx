"use client";
import { useReducer, useState, type KeyboardEvent } from "react";
import {
  BookOpen,
  CalendarClock,
  FlaskConical,
  MessageCircle,
  Moon,
  ShieldCheck,
} from "lucide-react";
import {
  createJourneyState,
  journeyReducer,
  projectEpisode,
  type Outcome,
  type Surface,
} from "./model";
import styles from "./s3-journey.module.css";

export function shouldSubmit(event: {
  key: string;
  shiftKey: boolean;
  isComposing: boolean;
  keyCode: number;
}) {
  return (
    event.key === "Enter" &&
    !event.shiftKey &&
    !event.isComposing &&
    event.keyCode !== 229
  );
}
export default function S3Journey({
  initialExperimental,
}: {
  initialExperimental: boolean;
}) {
  const [state, dispatch] = useReducer(
    journeyReducer,
    initialExperimental,
    createJourneyState,
  );
  const [draft, setDraft] = useState("");
  const [time, setTime] = useState("明晚 20:30");
  const projection = projectEpisode(state);
  const submit = () => {
    if (draft.trim()) {
      dispatch({ type: "answer-loop", text: draft });
      setDraft("");
    }
  };
  const keyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      shouldSubmit({
        key: e.key,
        shiftKey: e.shiftKey,
        isComposing: e.nativeEvent.isComposing,
        keyCode: e.keyCode,
      })
    ) {
      e.preventDefault();
      submit();
    }
  };
  if (!state.experimental)
    return (
      <main className={styles.gate} aria-labelledby="s3-title">
        <FlaskConical size={28} />
        <h1 id="s3-title">S3 跨日共同经历</h1>
        <p>
          Session-only synthetic · authenticated · experimental default-deny
        </p>
        <p>此页面未启用，不读取角色、世界或生产 API。</p>
        <button
          onClick={() => dispatch({ type: "set-experimental", value: true })}
        >
          仅为本次页面会话启用
        </button>
      </main>
    );
  return (
    <main className={styles.page} aria-labelledby="s3-title">
      <header>
        <div>
          <span className={styles.eyebrow}>
            <FlaskConical size={14} /> SYNTHETIC S3
          </span>
          <h1 id="s3-title">跨日共同经历</h1>
          <p>
            栞的目标归栞；你的开放环归你。只有 committed outcome 能成为事实。
          </p>
        </div>
        <span className={styles.boundary}>
          <ShieldCheck size={14} /> SESSION ONLY · 0 PROVIDER · 0 OUTBOUND
        </span>
      </header>
      <div className={styles.grid}>
        <section className={styles.card}>
          <div className={styles.cardTitle}>
            <BookOpen size={18} />
            <h2>Goal · 角色内在目标</h2>
          </div>
          <p className={styles.goal}>{state.goal.title}</p>
          <p>动机：我想看看不同结尾怎样留下余韵。这不是围绕 Owner 的目标。</p>
          <div className={styles.progress}>
            <span
              style={{ width: `${(state.goal.progressUnits / 3) * 100}%` }}
            />
          </div>
          <small>
            {state.goal.progressUnits} / 3 · committed evidence{" "}
            {state.goal.committedEvidenceEventIds.length}
          </small>
        </section>
        <section className={styles.card}>
          <div className={styles.cardTitle}>
            <CalendarClock size={18} />
            <h2>Proposal · 尚非事实</h2>
          </div>
          <p>{state.proposal.summary}</p>
          <div className={styles.tags}>
            <span>{state.proposal.status}</span>
            <span>{state.actorDecision}</span>
            <span>{state.proposal.scheduledFor ?? "未定时间"}</span>
          </div>
          <label htmlFor="s3-time">建议时间</label>
          <div className={styles.row}>
            <input
              id="s3-time"
              value={time}
              onChange={(e) => setTime(e.target.value)}
            />
            <button
              className={styles.secondary}
              onClick={() => dispatch({ type: "suggest-time", value: time })}
            >
              提出建议
            </button>
          </div>
          <div className={styles.actions}>
            <button onClick={() => dispatch({ type: "actor-accept" })}>
              栞接受
            </button>
            <button
              className={styles.secondary}
              onClick={() => dispatch({ type: "actor-decline" })}
            >
              栞拒绝
            </button>
            <button
              className={styles.secondary}
              onClick={() =>
                dispatch({ type: "actor-reschedule", value: "后天 19:30" })
              }
            >
              栞改期
            </button>
          </div>
        </section>
        <section className={styles.card}>
          <div className={styles.cardTitle}>
            <MessageCircle size={18} />
            <h2>用户 open loop · 非 Goal 证据</h2>
          </div>
          <p>你今晚有自己的十分钟小目标吗？</p>
          <label htmlFor="s3-answer">你的回答（可选）</label>
          <textarea
            id="s3-answer"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={keyDown}
            placeholder="输入回答；Enter 提交，Shift+Enter 换行"
          />
          <div className={styles.actions}>
            <button onClick={submit} disabled={!draft.trim()}>
              回答
            </button>
            <button
              className={styles.secondary}
              onClick={() => dispatch({ type: "skip-loop" })}
            >
              跳过
            </button>
            <button
              className={styles.secondary}
              onClick={() => dispatch({ type: "not-participating" })}
            >
              不参与
            </button>
          </div>
          <small>状态：{state.userLoop.state} · 沉默不会接受 Proposal</small>
        </section>
        <section className={styles.card}>
          <div className={styles.cardTitle}>
            <Moon size={18} />
            <h2>Outcome · committed 才回指</h2>
          </div>
          <div className={styles.actions}>
            {(
              [
                "completed",
                "partial",
                "rescheduled",
                "not_achieved",
              ] as Outcome[]
            ).map((x) => (
              <button
                className={styles.secondary}
                key={x}
                onClick={() => dispatch({ type: "settle", outcome: x })}
              >
                {x}
              </button>
            ))}
          </div>
          <div className={styles.actions}>
            <button onClick={() => dispatch({ type: "continue" })}>
              同 aggregate 继续
            </button>
            <button
              className={styles.secondary}
              onClick={() => dispatch({ type: "actor-rest" })}
            >
              rest
            </button>
            <button
              className={styles.secondary}
              onClick={() => dispatch({ type: "actor-no-action" })}
            >
              no_action
            </button>
            <button
              className={styles.danger}
              onClick={() => dispatch({ type: "kernel-veto" })}
            >
              模拟 Kernel veto
            </button>
          </div>
          <small>
            Activity：
            {state.activity
              ? `${state.activity.aggregateId} · r${state.activity.revision} · ${state.activity.status}`
              : "无"}
          </small>
        </section>
      </div>
      <section className={styles.episode}>
        <div className={styles.episodeHead}>
          <div>
            <span className={styles.eyebrow}>SHARED EPISODE PROJECTION</span>
            <h2>同一事实，三个表面，只计一次</h2>
          </div>
          <div className={styles.actions}>
            <button
              className={styles.secondary}
              onClick={() => dispatch({ type: "set-snapshot", value: "fresh" })}
            >
              fresh
            </button>
            <button
              className={styles.secondary}
              onClick={() => dispatch({ type: "set-snapshot", value: "stale" })}
            >
              stale
            </button>
            <button
              className={styles.secondary}
              onClick={() =>
                dispatch({ type: "set-snapshot", value: "unknown" })
              }
            >
              unknown
            </button>
          </div>
        </div>
        <nav aria-label="经历投影表面">
          {(["chat", "scene", "life_moment"] as Surface[]).map((s) => (
            <button
              key={s}
              aria-current={state.selectedSurface === s ? "page" : undefined}
              onClick={() => dispatch({ type: "select-surface", surface: s })}
            >
              {s === "life_moment"
                ? "Life Moment"
                : s[0]!.toUpperCase() + s.slice(1)}
            </button>
          ))}
        </nav>
        <div className={styles.projection} aria-live="polite">
          <strong>{projection.claim}</strong>
          {projection.episode && (
            <>
              <p>
                surface：{state.selectedSurface} · outcome：
                {projection.episode.outcome}
              </p>
              <code>{projection.episode.factSnapshotToken}</code>
              <p>
                episode responsibility：counted once · total{" "}
                {projection.countedTotal}
              </p>
            </>
          )}
        </div>
      </section>
      <div className={styles.status} role="status" aria-live="polite">
        {state.notice}
      </div>
      <footer>
        未伪造 Item · replacement {state.counters.replacementActivities} ·
        provider {state.counters.providerAttempts} · channel{" "}
        {state.counters.channelAttempts} · tool {state.counters.toolAttempts}
      </footer>
    </main>
  );
}
