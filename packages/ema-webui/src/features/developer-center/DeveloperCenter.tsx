"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  ArrowLeft,
  Clock3,
  RefreshCw,
  ShieldCheck,
  TriangleAlert,
} from "lucide-react";
import styles from "@/app/developer/page.module.css";
import {
  activityStateLabel,
  connectorStateLabel,
  inboxStateLabel,
  mergeRevisionSafeActivities,
  outboxStateLabel,
} from "./presentation";

type Envelope<T> = { schemaVersion: 1; requestId: string; ok: true; data: T };
type Capabilities = {
  realm: "default" | "sandbox";
  isolation: { proven: boolean; testRunId?: string };
  access: { productionDomain: "read_only"; writeTests: boolean };
  sandbox: {
    virtualClock: string;
    modelMode: string;
    realChannels: false;
    proactiveOutbound: false;
  };
  fixedTestTypes: string[];
};
type Diagnostics = {
  generatedAt: string;
  summary: { actors: number; backlog: number; needsAttention: number };
  health: { status: "healthy" | "degraded" };
  messages: {
    inbox: Array<{
      id: string;
      state: string;
      timing: { updatedAt: number };
      attention: { required: boolean };
    }>;
    outbox: Array<{
      id: string;
      connector: string;
      state: string;
      delivery: {
        bridgeAccepted: boolean;
        delivered: boolean;
        unknown: boolean;
      };
      attention: { required: boolean };
    }>;
  };
  connectors: Array<{
    actorId: number;
    connector: string;
    status: string;
    detail?: string;
  }>;
  reconciliation: {
    readOnly: true;
    inbox: { total: number; byState: Record<string, number> };
    outbox: { total: number; byState: Record<string, number> };
    activities: {
      total: number;
      projectionMismatches: number;
      legacyProjectionUnknown: number;
      pendingCompletionEffects: number;
    };
    repairPlan: {
      mode: "dry-run";
      executable: false;
      actions: Array<{ kind: string; candidates: number; writesPerformed: 0 }>;
    };
  };
  activities: Array<{
    id: number;
    revision: number;
    title: string;
    business: { status: string; progress?: string };
    execution: { retryState: string };
    projection: { status: string };
    effects: { status: string };
  }>;
};
type TestRun = {
  id: string;
  type: string;
  status: string;
  updatedAt: string;
  result?: { summary: string };
};

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init });
  const body = await response.json();
  if (!response.ok || !body.ok)
    throw new Error(body.error?.message ?? "请求失败");
  return (body as Envelope<T>).data;
}

export function DeveloperCenter() {
  const [capabilities, setCapabilities] = useState<Capabilities | null>(null);
  const [diagnostics, setDiagnostics] = useState<Diagnostics | null>(null);
  const [runs, setRuns] = useState<TestRun[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => {
    setBusy(true);
    try {
      const cap = await getJson<Capabilities>(
        "/api/v1beta1/developer/capabilities",
      );
      setCapabilities(cap);
      const diagnostic = await getJson<Diagnostics>(
        "/api/v1beta1/developer/diagnostics",
      );
      setDiagnostics((current) =>
        current
          ? {
              ...diagnostic,
              activities: mergeRevisionSafeActivities(
                current.activities,
                diagnostic.activities,
              ),
            }
          : diagnostic,
      );
      if (cap.access.writeTests)
        setRuns(
          (
            await getJson<{ runs: TestRun[] }>(
              "/api/v1beta1/developer/test-runs",
            )
          ).runs,
        );
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "运行中心加载失败");
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  async function runFixedTest(type: string) {
    setBusy(true);
    try {
      await getJson<TestRun>("/api/v1beta1/developer/test-runs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ type }),
      });
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "测试运行失败");
      setBusy(false);
    }
  }
  async function tick() {
    setBusy(true);
    try {
      const clock = await getJson<{ domainNow: number }>(
        "/api/v1beta1/developer/domain-clock",
      );
      await getJson("/api/v1beta1/developer/domain-clock/ticks", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ target: clock.domainNow + 60_000, budget: 20 }),
      });
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "领域时钟推进失败");
      setBusy(false);
    }
  }
  return (
    <main className={styles.shell}>
      <header className={styles.header}>
        <a href="/dashboard">
          <ArrowLeft aria-hidden="true" />
          返回
        </a>
        <div>
          <span>Developer Mode</span>
          <h1>Developer Center</h1>
          <p>只读诊断与隔离测试控制面；不会暴露脚本、Job 或数据库入口。</p>
        </div>
        <button onClick={() => void refresh()} disabled={busy}>
          <RefreshCw aria-hidden="true" />
          刷新
        </button>
      </header>
      {error ? (
        <div className={styles.error} role="alert">
          <TriangleAlert aria-hidden="true" />
          {error}
        </div>
      ) : null}
      {capabilities ? (
        <section
          className={styles.capability}
          data-proven={capabilities.isolation.proven}
        >
          <ShieldCheck aria-hidden="true" />
          <div>
            <strong>
              {capabilities.isolation.proven
                ? `Sandbox 隔离已证明 · ${capabilities.isolation.testRunId}`
                : "当前为正式域 · 只读诊断"}
            </strong>
            <p>
              {capabilities.access.writeTests
                ? `领域时钟可控；模型 ${capabilities.sandbox.modelMode}；真实渠道与主动外发关闭。`
                : "服务端无法证明物理隔离，写测试与时钟控制已禁用。"}
            </p>
          </div>
        </section>
      ) : null}
      {diagnostics ? (
        <>
          <section className={styles.metrics}>
            <Metric
              label="Health"
              value={diagnostics.health.status === "healthy" ? "正常" : "降级"}
            />
            <Metric
              label="Backlog"
              value={String(diagnostics.summary.backlog)}
            />
            <Metric
              label="Needs attention"
              value={String(diagnostics.summary.needsAttention)}
            />
            <Metric label="Actors" value={String(diagnostics.summary.actors)} />
          </section>
          <div className={styles.grid}>
            <Panel title="消息处理">
              <p className={styles.note}>
                HTTP 200 只代表消息已持久化，不表示已读、已处理或已送达。
              </p>
              {diagnostics.messages.inbox.slice(0, 8).map((row) => (
                <Row
                  key={row.id}
                  title={`Inbox · ${row.id.slice(0, 8)}`}
                  value={inboxStateLabel(row.state)}
                  attention={row.attention.required}
                />
              ))}
              {diagnostics.messages.outbox.slice(0, 8).map((row) => (
                <Row
                  key={row.id}
                  title={`Outbox · ${row.connector}`}
                  value={outboxStateLabel(row)}
                  attention={row.attention.required || row.delivery.unknown}
                />
              ))}
            </Panel>
            <Panel title="Connector 状态">
              {diagnostics.connectors.map((row) => (
                <Row
                  key={`${row.actorId}-${row.connector}`}
                  title={`${row.connector.toUpperCase()} · Actor ${row.actorId}`}
                  value={connectorStateLabel(row.status, row.detail)}
                  attention={[
                    "degraded",
                    "auth_failed",
                    "needs_attention",
                  ].includes(row.status)}
                />
              ))}
            </Panel>
            <Panel title="Life Activity">
              {diagnostics.activities.slice(0, 10).map((row) => (
                <Row
                  key={row.id}
                  title={row.title}
                  value={activityStateLabel(row)}
                  attention={row.execution.retryState === "needs_attention"}
                />
              ))}
            </Panel>
            <Panel title="只读对账 / Repair plan">
              <p className={styles.note}>
                对账只读；repair plan 固定 dry-run、不可执行，本页写入数为 0。
              </p>
              <Row
                title="Inbox 总数"
                value={String(diagnostics.reconciliation.inbox.total)}
              />
              <Row
                title="Outbox 总数"
                value={String(diagnostics.reconciliation.outbox.total)}
              />
              <Row
                title="Activity / projection 不一致"
                value={String(
                  diagnostics.reconciliation.activities.projectionMismatches,
                )}
                attention={
                  diagnostics.reconciliation.activities.projectionMismatches > 0
                }
              />
              <Row
                title="Legacy projection 未知（P2）"
                value={String(
                  diagnostics.reconciliation.activities.legacyProjectionUnknown,
                )}
              />
              <Row
                title="Completion effects 待对账"
                value={String(
                  diagnostics.reconciliation.activities
                    .pendingCompletionEffects,
                )}
                attention={
                  diagnostics.reconciliation.activities
                    .pendingCompletionEffects > 0
                }
              />
              <Row title="Repair mode" value="dry-run · writes 0" />
            </Panel>
            <Panel title="隔离测试">
              {capabilities?.access.writeTests ? (
                <>
                  <div className={styles.actions}>
                    {capabilities.fixedTestTypes.map((type) => (
                      <button
                        key={type}
                        disabled={busy}
                        onClick={() => void runFixedTest(type)}
                      >
                        {testLabel(type)}
                      </button>
                    ))}
                    <button disabled={busy} onClick={() => void tick()}>
                      <Clock3 aria-hidden="true" />
                      领域时间 +1 分钟
                    </button>
                  </div>
                  {runs.map((run) => (
                    <Row
                      key={run.id}
                      title={testLabel(run.type)}
                      value={run.status}
                    />
                  ))}
                </>
              ) : (
                <p className={styles.note}>
                  仅在服务端证明 sandbox scope、Mongo/Agenda/data root
                  隔离后启用。
                </p>
              )}
            </Panel>
          </div>
        </>
      ) : (
        <div className={styles.loading}>
          <Activity aria-hidden="true" />
          读取运行状态…
        </div>
      )}
    </main>
  );
}
function testLabel(type: string) {
  return (
    (
      {
        diagnostic_snapshot: "诊断快照",
        message_state_snapshot: "消息状态快照",
        life_read_model_snapshot: "生活读模型快照",
      } as Record<string, string>
    )[type] ?? type
  );
}
function Metric({ label, value }: { label: string; value: string }) {
  return (
    <article>
      <span>{label}</span>
      <strong>{value}</strong>
    </article>
  );
}
function Panel({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className={styles.panel}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}
function Row({
  title,
  value,
  attention = false,
}: {
  title: string;
  value: string;
  attention?: boolean;
}) {
  return (
    <div className={styles.row} data-attention={attention}>
      <span>{title}</span>
      <strong>{value}</strong>
    </div>
  );
}
