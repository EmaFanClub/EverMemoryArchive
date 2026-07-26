"use client";

import { useState, type KeyboardEvent } from "react";
import {
  ArrowRight,
  CheckCircle2,
  FlaskConical,
  Home,
  Map,
  MessageCircle,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import {
  createInvalidation,
  projectionFor,
  type SnapshotState,
  type Surface,
  type SurfaceProjection,
} from "./model";
import styles from "./s2-light-world.module.css";

export function shouldSubmitComposer(event: {
  key: string;
  shiftKey: boolean;
  isComposing: boolean;
  keyCode: number;
}): boolean {
  return (
    event.key === "Enter" &&
    !event.shiftKey &&
    !event.isComposing &&
    event.keyCode !== 229
  );
}

const tabs: Array<{ id: Surface; label: string; icon: typeof Home }> = [
  { id: "home", label: "首页", icon: Home },
  { id: "map", label: "轻地图", icon: Map },
  { id: "room", label: "房间", icon: CheckCircle2 },
  { id: "chat", label: "聊天依据", icon: MessageCircle },
];

export default function S2LightWorld({
  initialExperimental,
}: {
  initialExperimental: boolean;
}) {
  const [experimental, setExperimental] = useState(initialExperimental);
  const [surface, setSurface] = useState<Surface>("home");
  const [snapshotState, setSnapshotState] = useState<SnapshotState>("fresh");
  const [invalidation, setInvalidation] = useState<ReturnType<
    typeof createInvalidation
  > | null>(null);
  const [draft, setDraft] = useState("");
  const [question, setQuestion] = useState<string | null>(null);
  const projection = projectionFor(snapshotState);
  const presence = projection.presence;

  const invalidate = () => {
    setInvalidation(createInvalidation());
    setSnapshotState("stale");
  };
  const reacquire = () => {
    setInvalidation(null);
    setSnapshotState("fresh");
  };
  const send = () => {
    const value = draft.trim();
    if (!value) return;
    setQuestion(value);
    setDraft("");
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      shouldSubmitComposer({
        key: event.key,
        shiftKey: event.shiftKey,
        isComposing: event.nativeEvent.isComposing,
        keyCode: event.keyCode,
      })
    ) {
      event.preventDefault();
      send();
    }
  };

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div className={styles.brand}>
          <span aria-hidden="true">栞</span>
          <div>
            <b>S2 Light World</b>
            <small>session-only synthetic engineering</small>
          </div>
        </div>
        <span className={styles.boundary}>
          <ShieldCheck size={14} /> 0 PROVIDER · 0 WRITE
        </span>
      </header>

      <div className={styles.shell}>
        <section className={styles.intro} aria-labelledby="s2-title">
          <span className={styles.eyebrow}>
            <FlaskConical size={14} /> EXPERIMENTAL · NON-PRODUCTION
          </span>
          <h1 id="s2-title">用一份可信快照，看见角色的此刻</h1>
          <p>
            这是隔离的合成工程界面，不是发布候选或生产功能。只在当前页面会话中运行；
            不读取真实角色，不建立网络或流式连接，不调用
            provider/channel，也不写入 storage 与世界 authority。
          </p>
        </section>

        <section className={styles.gate} aria-labelledby="s2-gate-title">
          <div>
            <h2 id="s2-gate-title">实验披露默认关闭</h2>
            <p>未明确开启时，合成地点、近况与聊天依据均不展示。</p>
          </div>
          <label className={styles.toggle}>
            <input
              type="checkbox"
              checked={experimental}
              onChange={(event) => setExperimental(event.target.checked)}
            />
            <span aria-hidden="true" />
            <b>{experimental ? "本会话已开启" : "关闭 · 内容隐藏"}</b>
          </label>
        </section>

        {!experimental ? (
          <section className={styles.locked} aria-live="polite">
            <ShieldCheck size={30} />
            <h2>实验内容未披露</h2>
            <p>
              使用页面开关或 <code>?experimental=1</code>{" "}
              明确进入；刷新后不会保存选择。
            </p>
          </section>
        ) : (
          <div className={styles.workspace}>
            <aside className={styles.sidebar} aria-label="世界视图">
              <nav>
                {tabs.map((tab) => {
                  const Icon = tab.icon;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      aria-current={surface === tab.id ? "page" : undefined}
                      onClick={() => setSurface(tab.id)}
                    >
                      <Icon size={17} /> {tab.label}
                    </button>
                  );
                })}
              </nav>
              <div className={styles.scenario}>
                <label htmlFor="snapshot-state">中性降级演示</label>
                <select
                  id="snapshot-state"
                  value={snapshotState}
                  onChange={(event) => {
                    setSnapshotState(event.target.value as SnapshotState);
                    setInvalidation(null);
                  }}
                >
                  <option value="fresh">fresh · 已证明</option>
                  <option value="stale">stale · 需重取</option>
                  <option value="unknown">unknown · 不推断</option>
                </select>
              </div>
            </aside>

            <section className={styles.content} aria-live="polite">
              <div className={styles.snapshotBar} role="status">
                <span
                  className={
                    snapshotState === "fresh"
                      ? styles.dotFresh
                      : styles.dotNeutral
                  }
                />
                <span>
                  {snapshotState === "fresh"
                    ? "可信合成快照"
                    : "不展示未经证明的状态"}
                </span>
                <code>
                  {projection.generation?.factSnapshotToken ?? "无可绑定快照"}
                </code>
                {projection.generation && (
                  <span>epoch {projection.generation.authorityEpoch}</span>
                )}
              </div>

              {invalidation && (
                <section
                  className={styles.invalidation}
                  aria-label="失效通知演示"
                >
                  <div>
                    <b>仅收到失效信号</b>
                    <p>
                      信号不含地点、活动、标签或私密
                      DTO。客户端丢弃增量状态，必须重新授权并完整 refetch。
                    </p>
                  </div>
                  <button type="button" onClick={reacquire}>
                    <RefreshCw size={15} /> 模拟重新取得完整快照
                  </button>
                </section>
              )}

              {surface === "home" && (
                <HomeSurface
                  title={presence.title}
                  detail={presence.detail}
                  state={snapshotState}
                  onOpenMap={() => setSurface("map")}
                  onInvalidate={invalidate}
                />
              )}
              {surface === "map" && (
                <MapSurface
                  projection={projection}
                  onOpenRoom={() => setSurface("room")}
                />
              )}
              {surface === "room" && (
                <RoomSurface
                  projection={projection}
                  onChat={() => setSurface("chat")}
                />
              )}
              {surface === "chat" && (
                <ChatSurface
                  projection={projection}
                  question={question}
                  draft={draft}
                  onDraft={setDraft}
                  onKeyDown={onKeyDown}
                  onSend={send}
                />
              )}
            </section>
          </div>
        )}
      </div>
    </main>
  );
}

function HomeSurface({
  title,
  detail,
  state,
  onOpenMap,
  onInvalidate,
}: {
  title: string;
  detail: string;
  state: SnapshotState;
  onOpenMap: () => void;
  onInvalidate: () => void;
}) {
  return (
    <div className={styles.surface}>
      <div className={styles.surfaceHeading}>
        <div>
          <span className={styles.kicker}>HOME SNAPSHOT</span>
          <h2>今天的一个可信近况</h2>
        </div>
        {state === "fresh" && (
          <span className={styles.time}>截至合成快照 16:00</span>
        )}
      </div>
      <article className={styles.statusCard}>
        <PixelActor
          pose={state === "fresh" ? "resting" : "idle"}
          muted={state !== "fresh"}
        />
        <div>
          <span className={styles.factBadge}>
            {state === "fresh" ? "已提交事实" : "中性降级"}
          </span>
          <h3>{title}</h3>
          <p>{detail}</p>
        </div>
      </article>
      <div className={styles.actions}>
        <button className={styles.primary} type="button" onClick={onOpenMap}>
          查看粗粒度世界 <ArrowRight size={15} />
        </button>
        <button type="button" onClick={onInvalidate}>
          演示 invalidation
        </button>
      </div>
    </div>
  );
}

export function MapSurface({
  projection,
  onOpenRoom,
}: {
  projection: SurfaceProjection;
  onOpenRoom: () => void;
}) {
  return (
    <div className={styles.surface}>
      <div className={styles.surfaceHeading}>
        <div>
          <span className={styles.kicker}>MAP SCENE</span>
          <h2>粗粒度生活快照</h2>
        </div>
      </div>
      <p className={styles.notice}>
        这不是实时定位或监控：不显示轨迹、停留时长、精确坐标或私密空间拓扑。
      </p>
      <div
        className={styles.map}
        aria-label={
          projection.state === "fresh"
            ? "六个稳定合成公共地点的轻地图"
            : "没有可证明拓扑的空地图"
        }
      >
        {projection.state === "fresh" && (
          <svg viewBox="0 0 100 100" aria-hidden="true">
            <path d="M20 32 L48 22 L78 30 M20 32 L34 68 L64 62 L84 78 M48 22 L64 62 M78 30 L64 62" />
          </svg>
        )}
        {projection.publicPlaces.map((place) => (
          <button
            key={place.id}
            type="button"
            className={styles.place}
            style={{ left: `${place.x}%`, top: `${place.y}%` }}
            title={place.hint}
          >
            <span>{place.label}</span>
            {projection.state === "fresh" && place.id === "living-room" && (
              <i aria-label="栞的粗粒度位置">栞</i>
            )}
          </button>
        ))}
      </div>
      <p className={styles.privacy}>
        私密地点在授权查询前即被排除；本界面不确认其是否存在，也不显示数量。
      </p>
      {projection.state !== "fresh" && (
        <div className={styles.neutral} role="status">
          地图已清空：拓扑、地点与角色位置
          {projection.state === "stale" ? "需要同代完整快照" : "均未知"}。
        </div>
      )}
      <div className={styles.actions}>
        <button
          className={styles.primary}
          type="button"
          onClick={onOpenRoom}
          disabled={projection.state !== "fresh"}
        >
          查看已授权房间
        </button>
      </div>
    </div>
  );
}

export function RoomSurface({
  projection,
  onChat,
}: {
  projection: SurfaceProjection;
  onChat: () => void;
}) {
  if (projection.state !== "fresh" || !projection.room) {
    return (
      <div className={styles.surface}>
        <span className={styles.kicker}>ACTOR ROOM</span>
        <h2>房间暂不呈现</h2>
        <div className={styles.roomClosed}>
          <PixelActor pose="idle" muted />
          <p>
            {projection.state === "stale"
              ? "快照已失效；重新授权前不猜测房间、物品或动作。"
              : "没有可证明的授权房间状态。未知不确认任何私密地点。"}
          </p>
        </div>
      </div>
    );
  }
  return (
    <div className={styles.surface}>
      <div className={styles.surfaceHeading}>
        <div>
          <span className={styles.kicker}>ACTOR ROOM</span>
          <h2>{projection.room.title}</h2>
        </div>
        <span className={styles.factBadge}>{projection.room.poseLabel}</span>
      </div>
      <div
        className={styles.roomScene}
        role="img"
        aria-label={projection.room.accessibleDescription}
      >
        <div className={styles.window} />
        <div className={styles.plant}>♧</div>
        <PixelActor pose="resting" />
        <div className={styles.books}>▰ ▰</div>
        <div className={styles.cup}>◡</div>
      </div>
      <ul className={styles.objects} aria-label="已提交可见物品">
        {projection.room.objects.map((object) => (
          <li key={object}>{object}</li>
        ))}
      </ul>
      <p className={styles.environment}>{projection.room.environment}</p>
      <div className={styles.actions}>
        <button className={styles.primary} type="button" onClick={onChat}>
          带着这个依据去聊天 <MessageCircle size={15} />
        </button>
      </div>
    </div>
  );
}

export function ChatSurface({
  projection,
  question,
  draft,
  onDraft,
  onKeyDown,
  onSend,
}: {
  projection: SurfaceProjection;
  question: string | null;
  draft: string;
  onDraft: (value: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  onSend: () => void;
}) {
  return (
    <div className={styles.surface}>
      <div className={styles.surfaceHeading}>
        <div>
          <span className={styles.kicker}>CHAT GROUNDING</span>
          <h2>快照一致性聊天语境</h2>
        </div>
        <span className={styles.factBadge}>{projection.chat.claimClass}</span>
      </div>
      <div className={styles.chat}>
        {question && <div className={styles.userMessage}>{question}</div>}
        <div className={styles.actorMessage}>
          <PixelActor
            pose={projection.state === "fresh" ? "observing" : "idle"}
            small
            muted={projection.state !== "fresh"}
          />
          <div>
            <b>栞</b>
            <p>{projection.chat.text}</p>
          </div>
        </div>
      </div>
      <aside className={styles.grounding}>
        <b>可信绑定</b>
        <dl>
          <div>
            <dt>语义类别</dt>
            <dd>
              {projection.state === "fresh"
                ? "fact · committed"
                : "unknown · neutral"}
            </dd>
          </div>
          <div>
            <dt>快照</dt>
            <dd>
              <code>{projection.generation?.factSnapshotToken ?? "none"}</code>
            </dd>
          </div>
        </dl>
      </aside>
      <div className={styles.composer}>
        <label htmlFor="s2-message">询问这条近况</label>
        <textarea
          id="s2-message"
          value={draft}
          onChange={(event) => onDraft(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder="例如：你在读什么？"
          rows={2}
        />
        <button
          className={styles.primary}
          type="button"
          onClick={onSend}
          disabled={!draft.trim()}
        >
          发送到本页会话
        </button>
      </div>
      <p className={styles.sessionNote}>
        仅更新 React 会话状态；不调用模型，不发送网络请求，不持久化。
      </p>
    </div>
  );
}

function PixelActor({
  pose,
  muted = false,
  small = false,
}: {
  pose: "resting" | "observing" | "idle";
  muted?: boolean;
  small?: boolean;
}) {
  return (
    <div
      className={`${styles.actor} ${styles[pose]} ${muted ? styles.muted : ""} ${small ? styles.small : ""}`}
      role="img"
      aria-label={`栞的低动作像素姿态：${pose === "resting" ? "坐着阅读" : pose === "observing" ? "抬头注视" : "中性静止"}`}
    >
      <span className={styles.hair} />
      <span className={styles.face} />
      <span className={styles.body} />
      <span className={styles.book} />
    </div>
  );
}
