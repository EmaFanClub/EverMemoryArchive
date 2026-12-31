// One local, user-selected conversation. The desktop retains exclusive ownership.
// Never resume/fork, never send at launch, never start or interrupt a turn.
import { spawn } from "node:child_process";
import { basename, isAbsolute } from "node:path";
import { createInterface } from "node:readline";
import { existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
export function loadBinding(local) {
  if (!local) return null;
  try {
    const x = JSON.parse(readFileSync(local, "utf8"));
    return /^[a-z0-9_-]{15,96}$/i.test(x.thread) &&
      isAbsolute(x.cli) &&
      basename(x.cli).toLowerCase() === "codex.exe" &&
      existsSync(x.cli)
      ? { thread: x.thread, cli: x.cli }
      : null;
  } catch {
    return null;
  }
}
export const cues = ["stay", "listen", "nod", "wave", "offer", "inviteHug", "lookWindow", "smile"];
const digest = (s) => createHash("sha256").update(s).digest("hex");
const gesture = (s) =>
  /点(了点|点)?头|点一点头/.test(s)
    ? "nod"
    : /挥(了挥|挥)?手/.test(s)
      ? "wave"
      : /笑/.test(s)
        ? "smile"
        : "listen";
function reject(s) {
  throw Error(s);
}
export class Session {
  constructor(binding, launch = spawn) {
    this.binding = binding;
    this.launch = launch;
    this.serial = 0;
    this.jobs = new Map();
    this.online = false;
    this.pending = new Map();
  }
  send(x) {
    if (!this.p?.stdin.writable) reject("本地连接已结束");
    this.p.stdin.write(JSON.stringify(x) + "\n");
  }
  rpc(method, params, ms = 12000) {
    return new Promise((ok, no) => {
      const id = ++this.serial;
      const timer = setTimeout(() => {
        this.jobs.delete(id);
        no(Error("连接超时，未重试"));
      }, ms);
      this.jobs.set(id, (error, result) => {
        clearTimeout(timer);
        if (!error) {
          ok(result);
          return;
        }
        const phase =
          {
            initialize: "启动本机 Codex",
            "thread/read": "检查对话",
            "thread/turns/list": "读取状态",
            "thread/queue/add": "提交消息",
          }[method] || "查询回执";
        no(
          Error(
            phase + "失败" + (Number.isInteger(error?.code) ? " (" + error.code + ")" : "") + "。",
          ),
        );
      });
      try {
        this.send({ method, id, params });
      } catch (e) {
        this.jobs.delete(id);
        clearTimeout(timer);
        no(e);
      }
    });
  }
  line(s) {
    let m;
    try {
      m = JSON.parse(s);
    } catch {
      return;
    }
    if (m.id != null) {
      if (m.method) {
        this.send({
          id: m.id,
          error: { code: -32601, message: "No tools or approvals via the room" },
        });
        return;
      }
      const resolve = this.jobs.get(m.id);
      this.jobs.delete(m.id);
      resolve?.(m.error, m.result);
      return;
    }
  }
  async open() {
    if (this.p) reject("连接已存在");
    this.p = this.launch(
      this.binding.cli,
      [
        "-c",
        'sandbox_mode="read-only"',
        "-c",
        'approval_policy="on-request"',
        "app-server",
        "--listen",
        "stdio://",
      ],
      { cwd: process.cwd(), windowsHide: true, stdio: ["pipe", "pipe", "ignore"], shell: false },
    );
    const child = this.p;
    child.once("exit", () => {
      if (this.p === child) this.close();
    });
    child.on("error", () => {
      if (this.p === child) this.close();
    });
    child.stdin.on("error", () => {});
    this.lines = createInterface({ input: child.stdout });
    this.lines.on("line", (s) => {
      if (this.p === child) this.line(s);
    });
    try {
      await this.rpc("initialize", {
        clientInfo: { name: "ema_hd0", title: "EMA | Snow Live", version: "0.2" },
        capabilities: { experimentalApi: true },
      });
      this.send({ method: "initialized" });
      const check = await this.rpc("thread/read", {
        threadId: this.binding.thread,
        includeTurns: false,
      });
      if (check?.thread?.id !== this.binding.thread) reject("绑定的对话不一致，未发送。");
      this.online = true;
      return { connected: true };
    } catch (e) {
      this.close();
      throw e;
    }
  }
  async recent(limit = 1) {
    const x = await this.rpc("thread/turns/list", {
      threadId: this.binding.thread,
      limit,
      sortDirection: "desc",
      itemsView: "notLoaded",
    });
    if (!Array.isArray(x?.data)) reject("取不到对话状态。");
    return x.data;
  }
  async ask(words, id) {
    if (!this.online) reject("尚未连接。");
    if (!/^[a-f0-9-]{36}$/i.test(id) || this.pending.has(id)) reject("这条消息已提交，没有重发。");
    if (this.pending.size >= 10) reject("等待回复的消息过多，请先查看原 Chat。");
    const entry = { id, hash: digest(words), stamp: Date.now(), phase: "sending" };
    this.pending.set(id, entry);
    try {
      const before = await this.recent(1);
      entry.anchor = before[0]?.id;
      const result = await this.rpc(
        "thread/queue/add",
        {
          threadId: this.binding.thread,
          clientUserMessageId: id,
          input: [{ type: "text", text: words, text_elements: [] }],
        },
        20000,
      );
      const q = result?.queuedSubmission;
      if (!q?.id || q.clientUserMessageId !== id)
        reject("没有收到匹配的入队回执，请先核对原 Chat。");
      entry.phase = "queued";
      return { id, queued: true };
    } catch (e) {
      this.pending.delete(id);
      throw e;
    }
  }
  // Ask for metadata only. Never hydrate history. Ignore every turn before the
  // send boundary. Show output only for the exact submitted client ID (or its
  // exact text digest if a client doesn't persist IDs), never a neighbour.
  async replies() {
    if (!this.online) reject("连接已断开。");
    const waiting = [...this.pending.values()].filter((x) => x.phase === "queued");
    if (!waiting.length) return [];
    const heads = await this.recent(12),
      messages = [];
    const threadId = this.binding.thread;
    for (const job of waiting) {
      if (Date.now() - job.stamp > 300000) {
        messages.push({ id: job.id, phase: "expired" });
        this.pending.delete(job.id);
        continue;
      }
      for (const tr of heads) {
        if (tr.id === job.anchor) break;
        if (job.turn && tr.id !== job.turn) continue;
        if (tr.startedAt && tr.startedAt * 1000 < job.stamp - 2000) break;
        if (!job.turn) {
          const first = await this.rpc("thread/items/list", {
            threadId,
            turnId: tr.id,
            limit: 1,
            sortDirection: "asc",
          });
          const row = first.data?.[0],
            x = row?.item;
          if (row?.turnId !== tr.id || x?.type !== "userMessage") continue;
          if (
            x.clientId
              ? x.clientId !== job.id
              : digest(
                  x.content
                    ?.filter((c) => c.type === "text")
                    .map((c) => c.text)
                    .join("") || "",
                ) !== job.hash
          )
            continue;
          job.turn = tr.id;
        }
        // A different reader can see the desktop writer's in-flight turn as
        // interrupted with no completion time. A snapshot is NOT an end event.
        // Prefer the persisted final for this matching turn, including when a
        // completion flag and the last item are published on different polls.
        const tail = await this.rpc("thread/items/list", {
          threadId,
          turnId: tr.id,
          limit: 8,
          sortDirection: "desc",
        });
        const item = tail.data?.find(
          (r) =>
            r.turnId === tr.id &&
            r.item?.type === "agentMessage" &&
            r.item.phase === "final_answer",
        )?.item;
        if (!item?.text?.trim()) {
          const terminal =
            ["failed", "interrupted"].includes(tr.status) &&
            Number.isFinite(tr.completedAt) &&
            tr.completedAt > 0;
          if (terminal && job.endedAt === tr.completedAt) {
            messages.push({ id: job.id, phase: "incomplete" });
            this.pending.delete(job.id);
            break;
          }
          job.endedAt = terminal ? tr.completedAt : null;
          messages.push({ id: job.id, phase: "working" });
          break;
        }
        const say = item.text.trim().slice(0, 1500);
        messages.push({ id: job.id, phase: "done", say, gesture: gesture(say) });
        this.pending.delete(job.id);
        break;
      }
    }
    return messages;
  }
  close() {
    const p = this.p;
    this.p = null;
    this.online = false;
    for (const resolve of this.jobs.values()) resolve(true);
    this.jobs.clear();
    this.pending.clear();
    this.lines?.close();
    if (p) {
      p.stdin.end();
      setTimeout(() => {
        if (p.exitCode == null) p.kill();
      }, 1800).unref();
    }
  }
}
