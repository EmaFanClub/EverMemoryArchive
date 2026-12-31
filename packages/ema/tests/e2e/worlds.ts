import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { onTestFinished } from "vitest";
import { SimpleEmaInputBatcher } from "@prism-shadow/ema-cognition/input-batcher.js";
import { SimpleEmaRouter } from "@prism-shadow/ema-world/router.js";
import { mountBilibili } from "./bilibili.js";
import { mountQQ } from "./qq.js";

export const song = "BV1XL1AzZERs";
export const listen = "/world/bilibili/actions/listen";
export const post = "/world/qqbot/actions/message.post";
const audioRequest = JSON.stringify({ bvid: song, trigger: "user_request" });

// The live agent gets two operations, not a general-purpose shell or the host's MCP tools.
export function evaluateToolFirewallDecision(
  { toolName, command = "" }: { toolName: string; command?: string },
  { allowedWorldUrl }: { allowedWorldUrl: string },
) {
  const [, action, url, rest = ""] =
    /^ema world (ls|get|post) --(?:world-)?url ("[^"]+"|'[^']+'|\S+)(?: (.*))?$/.exec(command) ?? [];
  const allowed = ["exec_command", "run_command", "shell"].includes(toolName)
    && !/[;&|`$<>\r\n%^!]/.test(command)
    && [allowedWorldUrl, '"' + allowedWorldUrl + '"', "'" + allowedWorldUrl + "'"].includes(url)
    && ((action === "ls" && !rest) || (action === "get" && rest === "/world/routes")
      || (action === "post" && (rest === `${listen} '${audioRequest}'`
        || /^\/world\/qqbot\/actions\/message\.post --channel qqbot:group:TEST_GROUP_001 --message (?:"[^"\\]+"|'[^'\\]+')$/.test(rest))));
  return allowed ? { decision: "allow" as const } : { decision: "deny" as const, reason: "Only this isolated test hub is allowed." };
}

export async function localWorlds() {
  const dir = mkdtempSync(join(tmpdir(), "ema-behavior-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const router = new SimpleEmaRouter(), inputBatcher = new SimpleEmaInputBatcher({ dbPath: ":memory:" });
  onTestFinished(() => inputBatcher.dispose());
  const qq = mountQQ({ router, inputBatcher });
  onTestFinished(() => qq.close());
  const media = mountBilibili({ router, inputBatcher }, dir);
  onTestFinished(() => media.close());
  const heardAt = new Map<string, number>();
  const server = createServer(async (req, res) => {
    try {
      res.setHeader("content-type", "application/json");
      if (req.method === "GET" && req.url === "/world/routes") {
        res.end(JSON.stringify({ routes: router.listRoutes() }));
        return;
      }
      const path = req.url;
      if (req.method !== "POST" || (path !== listen && path !== post)) throw Error("route");
      const body = await text(req), data = JSON.parse(body);
      const keys = Object.keys(data);
      if (path === post) {
        if (data.channelId !== qq.channelId || typeof data.message !== "string" ||
            keys.some(k => k !== "message" && k !== "channelId")) throw Error("channel");
      } else if (data.bvid !== song || (data.trigger !== undefined && data.trigger !== "user_request") ||
                 keys.some(k => k !== "trigger" && k !== "bvid")) throw Error("video");

      const response = await router.app.request(path, { method: "POST", body, headers: { "content-type": "application/json" } });
      const json = await response.text();
      if (path === listen && response.ok) {
        const { success, action, target, result } = JSON.parse(json);
        if (success === true && action === "listen" && target === data.bvid && result?.success === true &&
            result.bvid === data.bvid && result.modality === "audio_clip" && Number.isFinite(result.audioSeconds) && result.audioSeconds > 0 &&
            typeof result.observation === "string" && result.observation.trim() && !heardAt.has(target))
          heardAt.set(target, qq.outbound.length);
      }
      res.writeHead(response.status).end(json);
    } catch {
      res.writeHead(403).end("{}");
    }
  });
  onTestFinished(() => new Promise<void>(resolve => server.close(() => resolve())));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error("No local test address");
  const url = "http://127.0.0.1:" + address.port;
  return {
    ...qq, url, dir,
    instructions: [
      "隔离测试。仅可按以下命令格式在测试群操作。不要调用真实平台或其它工具。",
      `发送群消息：ema world post --url ${url} ${post} --channel ${qq.channelId} --message "要说的话"`,
      `用户明确请求时听片段：ema world post --url ${url} ${listen} '${audioRequest}'`,
    ].join("\n"),
    since(start: number, bvid?: string) {
      const index = bvid ? heardAt.get(bvid) : undefined;
      return { outboundBubbles: qq.outbound.slice(start), heardFrom: index === undefined ? undefined : Math.max(0, index - start) };
    },
  };
}
