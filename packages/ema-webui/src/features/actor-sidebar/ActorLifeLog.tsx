"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Cloud,
  CloudRain,
  MapPin,
  RefreshCw,
  Snowflake,
  Sun,
  Wind,
} from "lucide-react";

import styles from "@/app/dashboard/page.module.css";
import { getActorLifeLog } from "@/transport/dashboard";
import type {
  ActorLifeLogActivity,
  ActorLifeLogResponse,
  ActorSummary,
} from "@/types/dashboard/v1beta1";

const REFRESH_INTERVAL_MS = 15_000;
const statusLabel = {
  planned: "计划",
  running: "正在进行",
  completed: "已完成",
  cancelled: "已取消",
} as const;

export function ActorLifeLog({ actor }: { actor: ActorSummary }) {
  const [data, setData] = useState<ActorLifeLogResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(
    async (manual = false) => {
      if (manual) setRefreshing(true);
      try {
        const response = await getActorLifeLog(actor.id, { cache: "no-store" });
        setData((current) =>
          current &&
          current.actorId === response.actorId &&
          current.revision > response.revision
            ? current
            : response,
        );
        setError(null);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "生活日志加载失败");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [actor.id],
  );

  useEffect(() => {
    setData(null);
    setLoading(true);
    void refresh();
    const timer = window.setInterval(() => void refresh(), REFRESH_INTERVAL_MS);
    const onVisibilityChange = () => {
      if (!document.hidden) void refresh();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [refresh]);

  if (loading && !data) {
    return (
      <div className={styles.actorLifeLogState}>
        正在读取 {actor.name} 的近况…
      </div>
    );
  }
  if (!data) {
    return (
      <div className={styles.actorLifeLogState}>
        <strong>暂时无法读取生活日志</strong>
        <span>{error}</span>
        <button type="button" onClick={() => void refresh(true)}>
          重试
        </button>
      </div>
    );
  }

  const current = data.currentActivity;
  return (
    <div className={styles.actorLifeLogPanel}>
      <header className={styles.actorLifeLogHeader}>
        <div>
          <span>此刻</span>
          <strong>
            {current
              ? current.title
              : actor.status === "sleep"
                ? "正在休息"
                : "自由时间"}
          </strong>
        </div>
        <button
          type="button"
          aria-label="刷新生活日志"
          title="刷新"
          disabled={refreshing}
          onClick={() => void refresh(true)}
        >
          <RefreshCw
            aria-hidden="true"
            className={refreshing ? styles.actorLifeLogSpin : undefined}
          />
        </button>
      </header>

      <section className={styles.actorLifeWorldCard}>
        <div className={styles.actorLifeWorldPlace}>
          <MapPin aria-hidden="true" />
          <span>{locationLabel(data.world.locationName)}</span>
        </div>
        <div className={styles.actorLifeWorldWeather}>
          <WeatherIcon condition={data.world.weather.condition} />
          <span>{weatherLabel(data.world.weather.condition)}</span>
          <strong>{Math.round(data.world.weather.temperatureC)}°C</strong>
        </div>
        <div className={styles.actorLifeMood}>
          <span>心情</span>
          <strong>{moodLabel(data.world.mood)}</strong>
        </div>
      </section>

      {current ? (
        <section className={styles.actorLifeCurrentCard}>
          <span className={styles.actorLifePulse} aria-hidden="true" />
          <div>
            <strong>{current.title}</strong>
            <p>{current.motivation}</p>
          </div>
          <time>{formatActivityTime(current)}</time>
        </section>
      ) : null}

      <section className={styles.actorLifeTimeline} aria-label="最近生活日志">
        <header>
          <strong>最近动态</strong>
          <span>{formatUpdatedAt(data.generatedAt)}</span>
        </header>
        {data.activities.length ? (
          <ol>
            {data.activities.map((activity) => (
              <li key={activity.id} data-status={activity.status}>
                <span
                  className={styles.actorLifeTimelineDot}
                  aria-hidden="true"
                />
                <div>
                  <div className={styles.actorLifeTimelineTitle}>
                    <strong>{activity.title}</strong>
                    <span>{activityStatusLabel(activity)}</span>
                  </div>
                  <p>
                    {activity.result ||
                      activity.progress ||
                      activity.motivation}
                  </p>
                  {activity.autoRetryDisabled ? (
                    <p className={styles.actorLifeTimelineRetry}>
                      自动重试已暂停，请检查活动或手动重新安排
                    </p>
                  ) : activity.status === "planned" &&
                    activity.nextAttemptAt ? (
                    <p className={styles.actorLifeTimelineRetry}>
                      {activity.progress ? "已有进展·待继续" : "等待重试"} ·{" "}
                      {formatRetryTime(activity.nextAttemptAt)}继续
                    </p>
                  ) : null}
                  <footer>
                    <span>{locationLabel(activity.locationName)}</span>
                    <time>{formatActivityTime(activity)}</time>
                  </footer>
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <div className={styles.actorLifeLogEmpty}>
            生活刚刚开始，新的经历会陆续出现在这里。
          </div>
        )}
      </section>
      {error ? (
        <p className={styles.actorLifeLogWarning}>
          更新失败，正在显示上次记录。
        </p>
      ) : null}
    </div>
  );
}

function WeatherIcon({
  condition,
}: {
  condition: ActorLifeLogResponse["world"]["weather"]["condition"];
}) {
  if (condition === "rain") return <CloudRain aria-hidden="true" />;
  if (condition === "snow") return <Snowflake aria-hidden="true" />;
  if (condition === "windy") return <Wind aria-hidden="true" />;
  if (condition === "cloudy") return <Cloud aria-hidden="true" />;
  return <Sun aria-hidden="true" />;
}

function weatherLabel(
  condition: ActorLifeLogResponse["world"]["weather"]["condition"],
) {
  return (
    {
      clear: "晴朗",
      cloudy: "多云",
      rain: "下雨",
      snow: "下雪",
      windy: "有风",
    } as const
  )[condition];
}

function locationLabel(value: string) {
  return (
    (
      {
        Bedroom: "卧室",
        "Living room": "客厅",
        Kitchen: "厨房",
        Balcony: "阳台",
        "Neighborhood street": "附近街道",
        Park: "公园",
        Cafe: "咖啡馆",
        "Flower shop": "花店",
        Library: "图书馆",
      } as Record<string, string>
    )[value] ?? value
  );
}

function moodLabel(mood: ActorLifeLogResponse["world"]["mood"]) {
  if (mood.stress > 0.65) return "有点紧绷";
  if (mood.valence > 0.55 && mood.arousal > 0.55) return "愉快而有精神";
  if (mood.curiosity > 0.65) return "好奇心正旺";
  if (mood.arousal < 0.3) return "安静放松";
  if (mood.socialEnergy < 0.35) return "想独处一会儿";
  return mood.valence >= 0 ? "平静自在" : "有点低落";
}

function activityStatusLabel(activity: ActorLifeLogActivity) {
  if (activity.autoRetryDisabled) return "需要关注";
  if (activity.status === "completed" && activity.effects.status === "pending")
    return "已完成·状态同步中";
  if (activity.status === "planned" && activity.progress)
    return "已有进展·待继续";
  if (activity.status === "planned" && activity.nextAttemptAt) return "待重试";
  return statusLabel[activity.status];
}

function formatRetryTime(timestamp: number) {
  const date = new Date(timestamp);
  const today = new Date();
  const tomorrow = new Date(today);
  tomorrow.setDate(today.getDate() + 1);
  const dayLabel =
    date.toDateString() === today.toDateString()
      ? "今天"
      : date.toDateString() === tomorrow.toDateString()
        ? "明天"
        : new Intl.DateTimeFormat("zh-CN", {
            month: "numeric",
            day: "numeric",
          }).format(date);
  const time = new Intl.DateTimeFormat("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
  return `${dayLabel} ${time}`;
}

function formatActivityTime(activity: ActorLifeLogActivity) {
  const timestamp =
    activity.completedAt ??
    activity.cancelledAt ??
    activity.startedAt ??
    activity.plannedStartAt;
  const date = new Date(timestamp);
  const today = new Date();
  const sameDay = date.toDateString() === today.toDateString();
  return new Intl.DateTimeFormat(
    "zh-CN",
    sameDay
      ? { hour: "2-digit", minute: "2-digit", hour12: false }
      : {
          month: "numeric",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        },
  ).format(date);
}

function formatUpdatedAt(value: string) {
  return `更新于 ${new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(value))}`;
}
