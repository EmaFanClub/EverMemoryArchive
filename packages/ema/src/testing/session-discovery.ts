/**
 * @prism-shadow/ema - Local Penguin Connection & Router Session Discovery for Behavioral Tests
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface BilibiliTestFixtureVideo {
  bvid: string;
  title: string;
  author: string;
  desc?: string;
  tname?: string;
  durationSec?: number;
  tags?: string[];
  topComments?: Array<{ author: string; content: string; likes?: number }>;
  watchObservation?: string;
  listenObservation?: string;
  listenCostUsd?: number;
  watchCostUsd?: number;
}

export interface LocalPenguinConnection {
  baseUrl: string;
  token: string;
  dataRoot: string;
}

/**
 * Discovers the running local Penguin Server (`server.lock` + `api-token`) without printing secrets.
 * Returns `null` if Penguin Server is not running locally.
 */
export function discoverLocalPenguinConnection(dataRoot?: string): LocalPenguinConnection | null {
  const root = path.resolve(
    dataRoot || process.env.PENGUIN_HOME || path.join(os.homedir(), ".penguin", "data"),
  );
  const envUrl = process.env.PENGUIN_API_URL?.trim();
  const envToken = process.env.PENGUIN_API_TOKEN?.trim();
  if (envUrl) {
    return { baseUrl: envUrl.replace(/\/+$/, ""), token: envToken || "", dataRoot: root };
  }
  const lockPath = path.join(root, "server.lock");
  if (!fs.existsSync(lockPath)) return null;
  try {
    const lock = JSON.parse(fs.readFileSync(lockPath, "utf8")) as {
      host?: string;
      port?: number;
      url?: string;
    };
    const host = lock.host?.trim() || "localhost";
    const baseUrl = (
      lock.url?.trim() || (lock.port ? `http://${host}:${lock.port}` : "")
    ).replace(/\/+$/, "");
    if (!baseUrl) return null;
    const tokenPath = path.join(root, "api-token");
    const token = fs.existsSync(tokenPath) ? fs.readFileSync(tokenPath, "utf8").trim() : "";
    return { baseUrl, token, dataRoot: root };
  } catch {
    return null;
  }
}

export interface DiscoveredAgentRouteSession {
  personaId: string;
  agentId: string;
  sessionId: string;
  source: "env" | "chat_session" | "latest_trace";
}

/**
 * Discovers the latest forkable router session for a persona/agent in priority order:
 * 1. Explicit `EMA_FORK_SESSION_ID` environment variable
 * 2. Active Actor transport in `chat-session.json` (including legacy logs)
 * 3. Latest persisted Penguin trace shard under `agents/<agentId>/traces/**`
 */
export function discoverLatestAgentRouteSession(options: {
  personaId: string;
  agentId: string;
  projectId?: string;
  dataRoot?: string;
}): DiscoveredAgentRouteSession | null {
  const envSid = process.env.EMA_FORK_SESSION_ID?.trim();
  if (envSid) {
    return {
      personaId: options.personaId,
      agentId: options.agentId,
      sessionId: envSid,
      source: "env",
    };
  }

  const root = path.resolve(
    options.dataRoot || process.env.PENGUIN_HOME || path.join(os.homedir(), ".penguin", "data"),
  );
  const projectId = options.projectId || "default_project";

  const chatPath = path.join(
    root,
    "projects",
    projectId,
    "agents",
    "system_agent",
    "app",
    "data",
    "ema",
    "personas",
    options.personaId,
    "chat-session.json",
  );
  if (fs.existsSync(chatPath)) {
    try {
      const raw = JSON.parse(fs.readFileSync(chatPath, "utf8"));
      // Only explicit test replays use transport handles, including old archives.
      const session = raw.actorSession;
      if (session && (session.transport !== "penguin" || !session.handle)) return null;
      const sid = session ? session.handle : raw.worldRouteSessionId?.trim();
      if (sid) {
        return {
          personaId: options.personaId,
          agentId: options.agentId,
          sessionId: sid,
          source: "chat_session",
        };
      }
    } catch {
      // Fall through to trace scan
    }
  }

  const tracesRoot = path.join(root, "projects", projectId, "agents", options.agentId, "traces");
  if (!fs.existsSync(tracesRoot)) return null;
  let latestMtime = -1;
  let latestSessionId: string | null = null;
  try {
    for (const dateDir of fs.readdirSync(tracesRoot).sort()) {
      const subDir = path.join(tracesRoot, dateDir);
      if (!fs.statSync(subDir).isDirectory()) continue;
      for (const file of fs.readdirSync(subDir)) {
        if (!file.endsWith(".jsonl")) continue;
        const m = file.match(/(session-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}-[a-zA-Z0-9]+)/);
        if (!m) continue;
        const full = path.join(subDir, file);
        const st = fs.statSync(full);
        if (st.size > 0 && st.mtimeMs > latestMtime) {
          latestMtime = st.mtimeMs;
          latestSessionId = m[1];
        }
      }
    }
  } catch {
    return null;
  }

  if (!latestSessionId) return null;
  return {
    personaId: options.personaId,
    agentId: options.agentId,
    sessionId: latestSessionId,
    source: "latest_trace",
  };
}

export const DEFAULT_BILIBILI_FIXTURES: BilibiliTestFixtureVideo[] = [
  {
    bvid: "BV1XL1AzZERs",
    title: "鸟之诗（温柔钢琴电音翻唱）",
    author: "星海音乐屋",
    desc: "经典神曲《鸟之诗》温柔改编版，前奏清澈钢琴切入灵动电子鼓点与空灵女声。",
    tname: "音乐翻唱",
    durationSec: 214,
    tags: ["鸟之诗", "翻唱", "钢琴", "治愈"],
    topComments: [
      { author: "路人甲", content: "22秒那个高音切鼓点直接起鸡皮疙瘩", likes: 412 },
      { author: "夜猫子", content: "深夜单曲循环好温柔", likes: 185 },
    ],
    watchObservation:
      "画面以深夜蓝紫色星空与海面微光插画为主，中段出现动态歌词字幕与柔和光粒飘动，整体偏静谧治愈风格。",
    listenObservation:
      "0-20秒为清澈抒情的独奏钢琴前奏；约22秒主歌高音落点切入轻快电子鼓点与合成器琶音，编曲由安静转为通透开阔；人声为清亮空灵的偏柔女声，尾音带轻微混响。",
    listenCostUsd: 0.0037,
    watchCostUsd: 0.0021,
  },
  {
    bvid: "BV1TestSong002",
    title: "深夜爵士 lo-fi 咖啡馆合集",
    author: "慢摇电台",
    desc: "适合写代码与发呆的轻柔萨克斯与雨声白噪音。",
    tname: "纯音乐",
    durationSec: 320,
    tags: ["lo-fi", "爵士", "纯音乐", "学习"],
    topComments: [{ author: "码农乙", content: "雨声配萨克斯太解压了", likes: 96 }],
    watchObservation: "暖黄色窗边雨滴动画循环，色调温暖复古。",
    listenObservation:
      "全程无歌词，以柔和雨声铺底，中速松弛的爵士鼓刷搭配温暖低沉的萨克斯主旋律与电钢琴和弦。",
    listenCostUsd: 0.0032,
    watchCostUsd: 0.0019,
  },
];
