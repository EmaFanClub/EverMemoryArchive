export interface RevisionedActivity {
  id: number | string;
  revision: number;
}
export function mergeRevisionSafeActivities<T extends RevisionedActivity>(
  current: readonly T[],
  incoming: readonly T[],
): T[] {
  const previous = new Map(current.map((row) => [row.id, row]));
  return incoming.map((row) =>
    (previous.get(row.id)?.revision ?? -1) > row.revision
      ? previous.get(row.id)!
      : row,
  );
}
export function activityStateLabel(activity: {
  business: { status: string; progress?: string };
  execution: { retryState: string };
  projection: { status: string };
  effects: { status: string };
}) {
  if (activity.business.status === "planned" && activity.business.progress)
    return "已有进展·待继续";
  if (
    activity.business.status === "completed" &&
    activity.effects.status === "pending"
  )
    return "已完成·状态同步中";
  return `${activity.business.status} · execution ${activity.execution.retryState} · projection ${activity.projection.status} · effects ${activity.effects.status}`;
}
export function inboxStateLabel(value: string) {
  return (
    (
      {
        received: "已接收（未持久化）",
        persisted: "已持久化·未读",
        deferred_until_wake: "睡眠中延后·未读",
        processing: "处理中",
        responded: "已响应",
        intentionally_silent: "有意静默",
        failed: "处理失败",
        needs_attention: "需要关注",
      } as Record<string, string>
    )[value] ?? value
  );
}
export function outboxStateLabel(row: {
  state: string;
  delivery: { bridgeAccepted: boolean; delivered: boolean; unknown: boolean };
}) {
  if (row.delivery.delivered) return "已送达";
  if (row.delivery.unknown) return "投递结果未知";
  if (row.delivery.bridgeAccepted) return "Bridge 已接受·未确认送达";
  return (
    (
      {
        pending: "待投递",
        attempting: "投递中",
        failed_retryable: "投递失败·待重试",
        needs_attention: "投递失败·需要关注",
        cancelled: "已取消",
      } as Record<string, string>
    )[row.state] ?? row.state
  );
}
export function connectorStateLabel(status: string, detail?: string) {
  return (
    (
      {
        configured: "已配置·未证明在线",
        online: "在线",
        degraded:
          detail === "configured_without_liveness_probe"
            ? "降级·无存活探针"
            : "降级",
        offline: "离线",
        auth_failed: "鉴权失败",
        needs_attention: "需要关注",
      } as Record<string, string>
    )[status] ?? status
  );
}
