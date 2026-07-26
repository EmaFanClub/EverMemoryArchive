"use client";

import { useReducer, useState, type KeyboardEvent } from "react";
import {
  ArrowRight,
  CalendarDays,
  Check,
  CircleAlert,
  FlaskConical,
  MessageCircle,
  ShieldCheck,
} from "lucide-react";
import {
  createSandboxState,
  OUTCOME_COPY,
  sandboxReducer,
  SCENARIO_COPY,
  type ActivityOutcome,
  type DegradedScenario,
  type SupportMode,
  type TruthKind,
} from "./model";
import styles from "./s1-grounded-conversation.module.css";

const truthLabel: Record<TruthKind, string> = {
  fact: "已提交事实",
  feeling: "角色感受 · 主观",
  belief: "角色想法 · 主观",
  unknown: "未知 · 不推断",
};
const supports: Array<{ mode: SupportMode; label: string }> = [
  { mode: "listen", label: "倾听" },
  { mode: "comfort", label: "安慰" },
  { mode: "encourage", label: "鼓励" },
  { mode: "celebrate", label: "庆祝" },
  { mode: "lightness", label: "轻松一下" },
];

export default function S1GroundedConversation({
  initialAllowlisted,
}: {
  initialAllowlisted: boolean;
}) {
  const [state, dispatch] = useReducer(
    sandboxReducer,
    initialAllowlisted,
    createSandboxState,
  );
  const [correction, setCorrection] = useState("演示改到周一，不是周五");
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing &&
      event.keyCode !== 229
    ) {
      event.preventDefault();
      dispatch({ type: "answer" });
    }
  };
  const scenarioCopy =
    state.scenario === "none" ? null : SCENARIO_COPY[state.scenario];

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div className={styles.brand}>
          <span>栞</span>
          <div>
            <b>S1 Grounded Conversation</b>
            <small>单 synthetic actor · isolated deterministic sandbox</small>
          </div>
        </div>
        <div className={styles.boundary}>
          <ShieldCheck size={15} />
          NON-OUTBOUND · 0 PROVIDER
        </div>
      </header>
      <div className={styles.shell}>
        <section className={styles.intro} aria-labelledby="page-title">
          <span className={styles.eyebrow}>
            <FlaskConical size={14} />
            ALLOWLISTED SANDBOX
          </span>
          <h1 id="page-title">隔离的对话工程证据</h1>
          <p>
            本工件仅用于内置 synthetic fixture 与页面 session reducer
            的隔离工程验证，不是用户功能或发布候选，不提供 acceptance credit，
            也不替代 Full G2、G3 或 G4。不读取正式角色，不调用
            API/provider/channel，不写 storage 或世界 authority。
          </p>
        </section>

        <section className={styles.gate} aria-labelledby="gate-title">
          <div>
            <h2 id="gate-title">显式 allowlist 门禁</h2>
            <p>
              默认不展示 candidate。可用 <code>?allowlisted=1</code>{" "}
              明确进入，或在此页手动开启。
            </p>
          </div>
          <label className={styles.toggle}>
            <input
              type="checkbox"
              checked={state.allowlisted}
              onChange={(e) =>
                dispatch({ type: "set-allowlisted", value: e.target.checked })
              }
            />
            <span aria-hidden="true" />
            <b>
              {state.allowlisted ? "本会话已允许" : "未允许 · Candidate 隐藏"}
            </b>
          </label>
        </section>

        <div className={styles.metrics} aria-label="沙盒执行边界">
          <span>
            审阅活动 <b>{state.reviewedActivityCount}</b>
          </span>
          <span>
            选中分享 <b>{state.selectedCandidateCount}</b>
          </span>
          <span>
            Provider attempts <b>{state.providerAttempts}</b>
          </span>
          <span>
            持久写入 <b>0</b>
          </span>
        </div>

        {!state.allowlisted ? (
          <section className={styles.locked} aria-live="polite">
            <ShieldCheck />
            <h2>Candidate 默认不可见</h2>
            <p>
              门禁未显式开启。这里不会预览活动内容，也不会自动生成 diary/share。
            </p>
          </section>
        ) : (
          <div className={styles.workspace}>
            <aside className={styles.controls} aria-label="确定性场景控制">
              <section>
                <h2>1 · 活动结果</h2>
                <p>同一 fixture 的四种 committed outcome。</p>
                <div className={styles.optionGrid}>
                  {(Object.keys(OUTCOME_COPY) as ActivityOutcome[]).map(
                    (outcome) => (
                      <button
                        key={outcome}
                        aria-pressed={state.outcome === outcome}
                        onClick={() =>
                          dispatch({ type: "set-outcome", outcome })
                        }
                      >
                        {state.outcome === outcome && <Check size={14} />}{" "}
                        {OUTCOME_COPY[outcome].label}
                      </button>
                    ),
                  )}
                </div>
              </section>
              <section>
                <h2>2 · 降级路径</h2>
                <select
                  aria-label="降级情境"
                  value={state.scenario}
                  onChange={(e) =>
                    dispatch({
                      type: "set-scenario",
                      scenario: e.target.value as DegradedScenario,
                    })
                  }
                >
                  <option value="none">正常候选</option>
                  <option value="no_activity">无活动候选</option>
                  <option value="unknown">Unknown truth</option>
                  <option value="timeout">Timeout</option>
                  <option value="budget">Budget exhausted</option>
                  <option value="invalid_bytes">Invalid model bytes</option>
                  <option value="outside_set">Act outside allowed set</option>
                  <option value="unsafe">Unsafe natural language</option>
                  <option value="expired_context">
                    Expired trusted context
                  </option>
                </select>
              </section>
              <section>
                <h2>3 · 支持方式</h2>
                <div className={styles.supports}>
                  {supports.map(({ mode, label }) => (
                    <button
                      key={mode}
                      aria-pressed={state.supportMode === mode}
                      onClick={() => dispatch({ type: "set-support", mode })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </section>
              <section className={styles.source}>
                <h2>真实性边界</h2>
                <dl>
                  <div>
                    <dt>事实来源</dt>
                    <dd>
                      committed event + fact token + actor Knowledge fixture
                    </dd>
                  </div>
                  <div>
                    <dt>想法来源</dt>
                    <dd>SubjectiveExperience（belief / feeling）</dd>
                  </div>
                  <div>
                    <dt>记忆</dt>
                    <dd>无写入；本页不自动创建 diary</dd>
                  </div>
                </dl>
              </section>
            </aside>

            <section className={styles.chat} aria-labelledby="chat-title">
              <header>
                <div>
                  <small>第 {state.day} 天 · 一对一</small>
                  <h2 id="chat-title">
                    <MessageCircle size={18} />
                    和栞聊聊
                  </h2>
                </div>
                <span className={styles.live}>
                  <i />
                  仅页面会话
                </span>
              </header>
              {scenarioCopy && (
                <div className={styles.degraded} role="status">
                  <CircleAlert />
                  <div>
                    <b>{scenarioCopy.title}</b>
                    <p>{scenarioCopy.body}</p>
                  </div>
                </div>
              )}
              {(!scenarioCopy ||
                state.displayDto ||
                state.messages.length > 0) && (
                <div className={styles.messages} aria-live="polite">
                  {state.messages.length === 0 ? (
                    <div className={styles.empty}>
                      <p>没有合格 candidate。</p>
                      <small>0 provider attempt · 你仍可直接回复</small>
                    </div>
                  ) : (
                    state.messages.map((message) => (
                      <article
                        key={message.id}
                        className={`${styles.message} ${styles[message.role]}`}
                      >
                        {message.truth && (
                          <span
                            className={`${styles.truth} ${styles[message.truth]}`}
                          >
                            {truthLabel[message.truth]}
                          </span>
                        )}
                        <p>{message.text}</p>
                        {message.reference && (
                          <small>
                            依据：Day {message.reference.day} ·{" "}
                            <code>{message.reference.sourceId}</code> ·{" "}
                            {message.reference.label}
                          </small>
                        )}
                        {message.questionCount === 1 && (
                          <span className={styles.question}>
                            本轮主要生活问题 1 / 1 · 可跳过
                          </span>
                        )}
                      </article>
                    ))
                  )}
                </div>
              )}
              <section className={styles.contract} aria-label="v2 可信展示合约">
                <div>
                  <b>AllowedConversationActSet v2</b>
                  <small>
                    {state.allowedActSet.allowedActs.join(" · ")} · 最大问题数{" "}
                    {state.allowedActSet.maximumQuestionCount}
                  </small>
                </div>
                <dl>
                  <div>
                    <dt>DTO</dt>
                    <dd>{state.displayDto?.status ?? "未构造"}</dd>
                  </div>
                  <div>
                    <dt>原因</dt>
                    <dd>{state.displayDto?.reason ?? "no_candidate"}</dd>
                  </div>
                  <div>
                    <dt>Act</dt>
                    <dd>{state.displayDto?.act ?? "—"}</dd>
                  </div>
                  <div>
                    <dt>问题</dt>
                    <dd>
                      {state.displayDto?.questionCount ?? 0} /{" "}
                      {state.allowedActSet.maximumQuestionCount}
                    </dd>
                  </div>
                  <div>
                    <dt>Authority Δ</dt>
                    <dd>{state.displayDto?.authorityDelta ?? 0}</dd>
                  </div>
                  <div>
                    <dt>Domain writes</dt>
                    <dd>{state.displayDto?.domainWrites ?? 0}</dd>
                  </div>
                  <div>
                    <dt>Tool executions</dt>
                    <dd>{state.displayDto?.toolExecutions ?? 0}</dd>
                  </div>
                  <div>
                    <dt>Outbound attempts</dt>
                    <dd>{state.displayDto?.outboundAttempts ?? 0}</dd>
                  </div>
                </dl>
                <small>
                  可信来源：{state.displayDto?.sourceEventId ?? "—"} ·{" "}
                  {state.displayDto?.factTokenId ?? "—"} ·{" "}
                  {state.displayDto?.contextManifestId ?? "—"}
                </small>
                <small>模型格式成功率：{state.modelFormatSuccessRate}</small>
              </section>
              <div className={styles.actions} aria-label="对话选择">
                <button onClick={() => dispatch({ type: "skip" })}>跳过</button>
                <button onClick={() => dispatch({ type: "change-topic" })}>
                  换话题
                </button>
                <button onClick={() => dispatch({ type: "end" })}>
                  结束话题
                </button>
                <button onClick={() => dispatch({ type: "advance-day" })}>
                  <CalendarDays size={14} />
                  到下一天
                </button>
              </div>
              <form
                className={styles.correction}
                onSubmit={(e) => {
                  e.preventDefault();
                  dispatch({ type: "correct", text: correction });
                }}
              >
                <label htmlFor="correction">纠正角色会怎样记住</label>
                <div>
                  <input
                    id="correction"
                    value={correction}
                    onChange={(e) => setCorrection(e.target.value)}
                  />
                  <button>确认纠正</button>
                </div>
              </form>
              <div className={styles.composer}>
                <textarea
                  aria-label="回答内容"
                  value={state.draft}
                  onChange={(e) =>
                    dispatch({ type: "set-draft", value: e.target.value })
                  }
                  onKeyDown={onKeyDown}
                  placeholder="回答她，或直接说你想说的……"
                />
                <footer>
                  <small>Enter 发送 · Shift+Enter 换行 · 支持 IME</small>
                  <button
                    aria-label="回复并发送"
                    onClick={() => dispatch({ type: "answer" })}
                  >
                    回复 / 发送 <ArrowRight size={15} />
                  </button>
                </footer>
              </div>
            </section>
          </div>
        )}
        <footer className={styles.disclaimer}>
          合约 <code>s1.grounded-mutual-conversation.v2</code> · synthetic
          deterministic evidence，不代表真实用户留存、信任或情绪价值提升。
        </footer>
      </div>
    </main>
  );
}
